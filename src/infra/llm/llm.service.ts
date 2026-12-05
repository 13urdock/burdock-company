import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { JsonValidator, parseJsonLoose } from './json-parse';

/**
 * LLM 래퍼. 지금은 Claude 하나만.
 * 나중에 qwen/kimi 를 붙일 때, 이 서비스에 tier('cheap'|'smart') 분기를 추가해
 * 라우터로 확장하면 됨. 호출하는 쪽(ReflectionOrganizer 등)은 안 바뀜.
 */
@Injectable()
export class LlmService {
  private client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  // 모델은 .env 의 CLAUDE_MODEL 로 바꿀 수 있음.
  private model = process.env.CLAUDE_MODEL ?? 'claude-sonnet-5';

  async complete(
    system: string,
    user: string,
    maxTokens = 2000,
  ): Promise<string> {
    const msg = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    });
    // text 블록만 이어붙여 반환
    return msg.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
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
    maxTokens = 2000,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const raw = await this.complete(system, user, maxTokens);
      try {
        return validate(parseJsonLoose(raw));
      } catch (e) {
        lastError = e;
      }
    }
    throw new Error(
      `LLM JSON 응답 파싱 실패 (${retries + 1}회 시도): ${(lastError as Error)?.message ?? lastError}`,
    );
  }
}
