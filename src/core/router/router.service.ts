import { Injectable, Logger } from '@nestjs/common';
import { AgentRegistry } from '../agent/agent.registry';
import { AgentRunner } from '../agent/agent.runner';
import { Agent, CommandInput } from '../agent/agent.types';
import { agentContext } from '../agent/agent-context';
import type { IncomingMessage } from '../io/io.types';
import { EntriesService } from '../../shared/entries/entries.service';
import { AlertNotifier } from './alert-notifier';
import { CapabilityGapService } from './capability-gap.service';
import { ConversationService } from '../conversation/conversation.service';
import { TurnLike } from '../conversation/conversation.policy';
import type { ChatInput } from '../../agents/chat/chat.agent';
import { IntentClassifier } from './intent-classifier';
import { agentTopic, describeCapabilities } from './route-table';
import { Classification, TopicKey } from './router.types';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

/** 대화 기억을 비우는 명령 (라우터가 직접 처리) */
export const RESET_COMMAND = '!새대화';

/** #메인 대화 기억의 이름표. 모든 화면이 같은 값을 쓴다 → Discord 에서 하던 말을 웹에서 이어 간다 */
const MEMORY_KEY = settings.conversation.sharedKey;

/**
 * 사용자 쪽 사정으로 끝난 실패 — #알림 으로 보내지 않는다 (스팸 필터, 하네스 규약 10).
 * ASK_TIMEOUT: 버튼을 안 누름 / BAD_INPUT: 요청을 해석 못 함 (봇이 이미 사용법을 답함)
 */
const USER_SIDE_ERRORS = new Set(['ASK_TIMEOUT', 'BAD_INPUT']);

/** 이번 메시지 처리 동안 들고 다니는 대화 기억 핸들 */
interface Memory {
  conversationId: number;
  userTurnId: number | null;
  /** 이번 메시지 직전의 최근 턴 (분류기 참고용) */
  history: TurnLike[];
}

const TOPIC_LABEL: Record<TopicKey, string> = {
  main: '메인',
  reflection: '회고',
  dev: '개발',
  research: '리서치',
  alert: '알림',
  study: '학습',
  crypto: '코인',
  notify: '비서',
  blog: '블로그',
};

/**
 * CORE-ROUTER. #메인 = 유일한 대화 입력창.
 * 1) !명령어 → LLM 없이 바로 해당 봇 (결과는 봇의 주제 채널)
 * 2) 그 외 → LLM 의도 분류 → 의도 테이블(등록된 스킬 route + 고정 동작) 대로 처리
 * 결과는 주제 채널에 올리고, #메인 에는 한 줄 포인터 + 링크만 남긴다.
 */
@Injectable()
export class RouterService {
  private readonly logger = new Logger('Router');

  constructor(
    private readonly registry: AgentRegistry,
    private readonly runner: AgentRunner,
    private readonly classifier: IntentClassifier,
    private readonly entries: EntriesService,
    private readonly gap: CapabilityGapService,
    private readonly alerts: AlertNotifier,
    private readonly conversations: ConversationService,
  ) {}

  async handle(message: IncomingMessage): Promise<void> {
    const text = message.text.trim();
    if (!text) return;

    // 0) 대화 기억 리셋은 라우터 자신의 명령 (봇이 아니라 core 기능)
    if (text === RESET_COMMAND) {
      const closed = await this.conversations
        .reset(MEMORY_KEY)
        .catch((e: unknown) => {
          this.logger.warn(`대화 리셋 실패: ${errorMessage(e)}`);
          return null;
        });
      await message.reply.send(
        closed === null
          ? '대화 기억을 비우지 못했어. 로그를 확인해줘.'
          : '대화 기억을 비웠어. 새로 시작하자.',
      );
      return;
    }

    // 대화 기억: 세션을 열고(필요하면 새로) 이번 메시지를 기록한다.
    // 실패해도 라우터는 계속 동작한다 — 기억 없이 단발로 처리할 뿐.
    const mem = await this.openMemory(text);

    // 1) 명령어는 결정적으로 처리 (LLM 비용·오분류 없음)
    const matched = this.registry.matchCommand(text);
    if (matched) {
      await this.tagIntent(mem, `command:${matched.command}`);
      const topic = agentTopic(this.classifier.routes, matched.agent.id);
      return this.runAgent(
        message,
        matched.agent,
        matched.args,
        topic,
        text,
        `main-command:${matched.command}`,
        mem,
      );
    }

    // 없는 명령어를 LLM 에 넘기면 지어낸 답이 나온다 → 등록된 목록으로 답한다
    if (/^!\p{L}/u.test(text)) {
      await this.tagIntent(mem, 'command:unknown');
      const list = [...this.registry.commands(), RESET_COMMAND];
      await this.say(
        message,
        `\`${text.split(/\s+/)[0]}\` 는 없는 명령어야. 지금 쓸 수 있는 것:\n${list.map((c) => `- \`${c}\``).join('\n')}`,
        mem,
      );
      return;
    }

    // 2) LLM 분류. 실패하면 이번 메시지는 건너뛴다 (fallback)
    let c: Classification;
    try {
      c = await this.classifier.classify(text, mem?.history ?? []);
    } catch (e) {
      const msg = errorMessage(e);
      await this.say(
        message,
        '무슨 요청인지 분류를 못 했어. 잠시 후 다시 보내거나 !명령어로 보내줘.',
        mem,
      ).catch(() => {});
      await this.alerts.notify(`라우터 분류 실패: ${msg}`);
      return;
    }
    this.logger.log(
      `분류: ${c.intent} supported=${c.supported} — ${c.summary}`,
    );
    await this.tagIntent(mem, c.intent);

    const route = this.classifier.routes[c.intent];
    switch (route.kind) {
      case 'chat':
        return this.runChat(message, text, mem);
      case 'memo':
        await this.entries.create(text, 'reflection');
        await this.say(message, '회고 메모로 저장했어.', mem);
        return;
      case 'agent': {
        const agent = this.registry.get(route.agentId);
        if (agent && c.supported)
          return this.runAgent(
            message,
            agent,
            '',
            route.topic,
            c.summary,
            `router:${c.intent}`,
            mem,
            text, // 스킬이 원문에서 직접 조건(날짜 등)을 읽을 수 있게
          );
        return this.handleGap(message, c, 'dev', mem); // 봇은 있지만 이 요청은 못 함
      }
      case 'gap':
        return this.handleGap(message, c, route.topic, mem);
    }
  }

  // --- 대화 기억 ---

  /** 세션 열기 + 직전 대화 꺼내기 + 이번 메시지 기록. 실패하면 null (기억 없이 진행) */
  private async openMemory(text: string): Promise<Memory | null> {
    try {
      const conv = await this.conversations.current(MEMORY_KEY);
      const w = await this.conversations.window(conv.id);
      const history = w.turns.slice(-settings.conversation.classifierTurns);
      const turn = await this.conversations.addTurn(conv.id, 'user', text);
      return { conversationId: conv.id, userTurnId: turn?.id ?? null, history };
    } catch (e) {
      this.logger.warn(
        `대화 기억 사용 불가 → 이번 메시지는 단발로 처리: ${errorMessage(e)}`,
      );
      return null;
    }
  }

  private async tagIntent(mem: Memory | null, intent: string) {
    if (!mem?.userTurnId) return;
    await this.conversations.setIntent(mem.userTurnId, intent).catch(() => {});
  }

  /** #메인 에 답하고, 그 답도 기억에 남긴다 (다음 메시지의 맥락이 됨) */
  private async say(
    message: IncomingMessage,
    text: string,
    mem: Memory | null,
  ) {
    await message.reply.send(text);
    if (mem)
      await this.conversations
        .addTurn(mem.conversationId, 'assistant', text)
        .catch((e: unknown) =>
          this.logger.warn(`답변 기록 실패: ${errorMessage(e)}`),
        );
  }

  // --- 처리 방식별 ---

  /** chat 의도 → 대화 봇. 봇이 답장과 답변 기록까지 한다 */
  private async runChat(
    message: IncomingMessage,
    text: string,
    mem: Memory | null,
  ) {
    const agent = this.registry.get('chat');
    if (!agent) {
      await message.reply.send(
        '대화 봇이 등록돼 있지 않아 (AgentsModule 확인).',
      );
      return;
    }
    const input: ChatInput = {
      conversationId: mem?.conversationId ?? null,
      text,
      capabilities: describeCapabilities(this.classifier.routes, (id) =>
        this.registry.commands(id),
      ),
      running: this.runner.running().filter((j) => j.agentId !== agent.id),
    };
    const ctx = agentContext(agent, this.logger, {
      userId: message.userId,
      input,
      channel: message.reply,
    });
    const result = await this.runner.run(agent, ctx, 'router:chat');
    if (!result.ok && result.error) {
      await this.alerts.notify(`대화 봇 실패: ${result.error}`);
    }
  }

  private async runAgent(
    message: IncomingMessage,
    agent: Agent,
    args: string,
    topic: TopicKey,
    summary: string,
    triggerLabel: string,
    mem: Memory | null,
    text?: string,
  ) {
    const target = await message.openTopic(topic);
    let channel = message.reply; // 주제 자리가 없으면 #메인 에서 그대로
    if (target) {
      await target.send(`📥 #메인 요청: ${summary}`);
      await this.say(
        message,
        `${agent.name}은(는) ${target.label} 에서 진행할게 → ${target.firstUrl ?? ''}`,
        mem,
      );
      channel = target;
    }

    const input: CommandInput = { args, text };
    const ctx = agentContext(agent, this.logger, {
      userId: message.userId,
      input,
      channel,
    });
    const result = await this.runner.run(agent, ctx, triggerLabel);
    // 사용자 쪽 사정(타임아웃·해석 불가)은 알림 대상이 아님
    if (!result.ok && result.error && !USER_SIDE_ERRORS.has(result.error)) {
      await this.alerts.notify(
        `${agent.name} 실패: ${result.summary} (${result.error})`,
      );
    }
  }

  private async handleGap(
    message: IncomingMessage,
    c: Classification,
    topic: TopicKey,
    mem: Memory | null,
  ) {
    const target = await message.openTopic(topic);
    if (!target) {
      await this.say(
        message,
        `아직 이 요청을 처리할 코드가 없어: ${c.summary}\n(#${TOPIC_LABEL[topic]} 채널 설정이 없어서 여기 남겨둘게)`,
        mem,
      );
      return;
    }
    const url = await this.gap.handle(
      {
        userId: message.userId,
        text: message.text,
        classification: c,
        sourceUrl: message.url,
      },
      target,
    );
    await this.say(
      message,
      `아직 처리할 코드가 없는 요청이라 ${target.label} 에 접수해뒀어 → ${url}`,
      mem,
    );
  }
}
