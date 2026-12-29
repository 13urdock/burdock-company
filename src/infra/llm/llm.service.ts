import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { JsonValidator, parseJsonLoose } from './json-parse';
import { sendByCli } from './claude-cli';
import { LlmConnectionError, type LlmReply } from './llm.types';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

type Params = Anthropic.Messages.MessageCreateParamsNonStreaming;

export { LlmConnectionError } from './llm.types';

/** 여러 턴 대화용 메시지 한 칸 (Anthropic messages 배열 형식) */
export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * LLM 래퍼. 지금은 Claude 하나만.
 * 나중에 qwen/kimi 를 붙일 때, 이 서비스에 tier('cheap'|'smart') 분기를 추가해
 * 라우터로 확장하면 됨. 호출하는 쪽(ReflectionOrganizer 등)은 안 바뀜.
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger('Llm');
  private client = new Anthropic({ apiKey: settings.llm.apiKey });
  // 모델은 .env 의 CLAUDE_MODEL 로 바꿀 수 있음.
  private model = settings.llm.model;

  /** 지금 호출에 쓰는 모델 id (프롬프트에 자기 모델을 알려줄 때 사용) */
  get modelId(): string {
    return this.model;
  }

  async complete(
    system: string,
    user: string,
    maxTokens = settings.llm.defaultMaxTokens,
  ): Promise<string> {
    return (await this.completeRaw(system, user, maxTokens)).text;
  }

  /** complete 와 같지만 길이 한도에서 잘리면 throw. 끝이 없으면 못 쓰는 결과(HTML 등)에 쓴다 */
  async completeWhole(
    system: string,
    user: string,
    maxTokens: number,
  ): Promise<string> {
    const r = await this.completeRaw(system, user, maxTokens);
    if (r.stopReason === 'max_tokens')
      throw new Error(`응답이 max_tokens(${maxTokens})에서 잘림`);
    return r.text;
  }

  /**
   * 여러 턴 대화. complete() 는 user 메시지 1개만 보내지만,
   * 이건 지금까지의 대화 전체(messages 배열)를 보낸다. 모델은 이 배열만 보고 맥락을 안다.
   * messages 는 user 로 시작하고 user 로 끝나야 한다 (마지막이 이번 질문).
   */
  async chat(
    system: string,
    messages: LlmMessage[],
    maxTokens: number,
  ): Promise<string> {
    const msg = await this.answer({
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages,
    });
    return msg.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
  }

  /**
   * 서버 도구(web_search 등)를 붙인 한 턴. 도구 실행은 Anthropic 서버가 하므로 우리 쪽 루프는 없다.
   * 단, 서버 쪽 반복 한도에 걸리면 stop_reason 'pause_turn' 으로 멈춘다 →
   * 응답을 assistant 메시지로 그대로 붙여 다시 보내면 이어서 한다 (최대 maxResumes 번).
   * 돌려주는 content 는 모든 응답의 블록을 순서대로 이어 붙인 것.
   */
  async withServerTools(
    system: string,
    user: string,
    tools: Anthropic.Messages.ToolUnion[],
    maxTokens: number,
    maxResumes: number,
  ): Promise<{
    content: Anthropic.Messages.ContentBlock[];
    stopReason: string | null;
    usage: { input: number; output: number; searches: number };
  }> {
    const messages: Anthropic.Messages.MessageParam[] = [
      { role: 'user', content: user },
    ];
    const content: Anthropic.Messages.ContentBlock[] = [];
    const usage = { input: 0, output: 0, searches: 0 };
    let stopReason: string | null = null;
    for (let i = 0; i <= maxResumes; i++) {
      const msg = await this.send({
        model: this.model,
        max_tokens: maxTokens,
        system,
        tools,
        messages,
      });
      content.push(...msg.content);
      usage.input += msg.usage.input_tokens;
      usage.output += msg.usage.output_tokens;
      usage.searches += msg.usage.server_tool_use?.web_search_requests ?? 0;
      stopReason = msg.stop_reason;
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
    }
    return { content, stopReason, usage };
  }

  /**
   * 답이 한도(max_tokens)에서 잘리면 한도를 늘려 한 번 더 묻는다.
   * 모델이 생각하는 데 쓰는 토큰도 이 한도에 들어가서, 짧은 답도 잘릴 수 있다.
   */
  private async answer(params: Params): Promise<LlmReply> {
    const msg = await this.send(params);
    if (msg.stop_reason !== 'max_tokens') return msg;
    const more = Math.max(
      params.max_tokens * 4,
      settings.llm.truncatedMaxTokens,
    );
    this.logger.warn(
      `답이 max_tokens(${params.max_tokens})에서 잘림 → ${more} 로 한 번 더`,
    );
    return this.send({ ...params, max_tokens: more });
  }

  /**
   * 요청 하나. 스트림으로 받는다: 오래 걸리는 답을 한 번에 기다리면 중간 장비가 조용한 연결을 끊는다.
   * SDK 는 답이 시작되기 전의 실패(429, 5xx)만 다시 보내므로, 받다가 끊긴 것과 시간 초과는 여기서 다시 보낸다.
   */
  private async send(params: Params): Promise<LlmReply> {
    if (settings.llm.billing === 'subscription') return this.sendByPlan(params);
    const { requestTimeoutMs, connectionRetries } = settings.llm;
    for (let attempt = 1; ; attempt++) {
      const started = Date.now();
      const seconds = () => Math.round((Date.now() - started) / 1000);
      try {
        const msg = await this.client.messages
          .stream(params, { signal: AbortSignal.timeout(requestTimeoutMs) })
          .finalMessage();
        this.logger.log(
          `${seconds()}초, 출력 ${msg.usage.output_tokens}/${params.max_tokens} 토큰, ${msg.stop_reason}`,
        );
        return msg;
      } catch (e) {
        if (!isConnectionLoss(e)) throw e;
        const reason =
          e instanceof Anthropic.APIUserAbortError
            ? `${requestTimeoutMs / 60_000}분 안에 답이 안 끝남`
            : errorMessage(e);
        if (attempt > connectionRetries)
          throw new LlmConnectionError(
            `Claude 와 연결이 끊김 (${attempt}번 시도): ${reason}`,
            { cause: e },
          );
        this.logger.warn(
          `연결 끊김 → 다시 보냄 (${seconds()}초 만에): ${reason}`,
        );
      }
    }
  }

  /** 구독으로 보낸다. 실패해도 API 키로 다시 보내지 않는다 */
  private async sendByPlan(params: Params): Promise<LlmReply> {
    const started = Date.now();
    const reply = await sendByCli(params);
    this.logger.log(
      `구독 ${Math.round((Date.now() - started) / 1000)}초, 출력 ${reply.usage.output_tokens} 토큰, ${reply.stop_reason}`,
    );
    return reply;
  }

  /** 텍스트 + 멈춘 이유. stopReason 이 'max_tokens' 면 응답이 중간에 잘린 것. */
  private async completeRaw(system: string, user: string, maxTokens: number) {
    const msg = await this.answer({
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    });
    // text 블록만 이어붙여 반환
    const text = msg.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    return { text, stopReason: msg.stop_reason };
  }

  /**
   * JSON 응답 전용. 파싱·검증 실패 시 retries 만큼 다시 요청한다.
   * 끝까지 실패하면 마지막 오류를 던진다.
   */
  async completeJson<T>(
    system: string,
    user: string,
    validate: JsonValidator<T>,
    retries = 1,
    maxTokens = settings.llm.defaultMaxTokens,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const { text: raw, stopReason } = await this.completeRaw(
        system,
        user,
        maxTokens,
      );
      // 잘린 JSON 은 파싱해 봐야 실패한다 → 원인을 분명히 남긴다
      if (stopReason === 'max_tokens') {
        lastError = new Error(
          `응답이 max_tokens(${maxTokens})에서 잘림 (${raw.length}자). maxTokens 를 늘려야 함`,
        );
        continue;
      }
      try {
        return validate(parseJsonLoose(raw));
      } catch (e) {
        // 디버깅용: 응답 끝부분만 남긴다 (전체는 길어서)
        lastError = new Error(
          `${(e as Error)?.message ?? e} | 응답 끝: ...${raw.slice(-120)}`,
        );
      }
    }
    throw new Error(
      `LLM JSON 응답 파싱 실패 (${retries + 1}회 시도): ${(lastError as Error)?.message ?? lastError}`,
    );
  }
}

/** 서버가 거절한 것(잘못된 요청, 인증, 과부하)이 아니라 중간에 끊긴 것 */
function isConnectionLoss(e: unknown): boolean {
  return (
    e instanceof Anthropic.APIConnectionError ||
    e instanceof Anthropic.APIUserAbortError ||
    (e instanceof Anthropic.AnthropicError &&
      !(e instanceof Anthropic.APIError))
  );
}
