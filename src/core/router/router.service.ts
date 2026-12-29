import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Message, SendableChannels } from 'discord.js';
import { AgentRegistry } from '../agent/agent.registry';
import { AgentRunner } from '../agent/agent.runner';
import { Agent, AgentContext, CommandInput } from '../agent/agent.types';
import { Channel } from '../channel/channel.types';
import { DiscordInteractiveChannel } from '../channel/discord-interactive.channel';
import { DiscordTopicChannel } from '../channel/discord-topic.channel';
import { getDay } from '../time/day-boundary';
import { EntriesService } from '../../shared/entries/entries.service';
import { AlertNotifier } from './alert-notifier';
import { CapabilityGapService } from './capability-gap.service';
import { ConversationService } from '../conversation/conversation.service';
import { TurnLike } from '../conversation/conversation.policy';
import { ChatInput } from '../../agents/chat/chat.agent';
import { IntentClassifier } from './intent-classifier';
import { agentTopic, describeCapabilities } from './route-table';
import { Classification, TopicKey } from './router.types';
import { describeTopicChannels, loadTopicChannelIds } from './topic-channels';
import { settings } from '../../config/settings';

/** 대화 기억을 비우는 명령 (라우터가 직접 처리) */
export const RESET_COMMAND = '!새대화';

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
};

/**
 * CORE-ROUTER. #메인 = 유일한 대화 입력창.
 * 1) !명령어 → LLM 없이 바로 해당 봇 (결과는 봇의 주제 채널)
 * 2) 그 외 → LLM 의도 분류 → 의도 테이블(등록된 스킬 route + 고정 동작) 대로 처리
 * 결과는 주제 채널에 올리고, #메인 에는 한 줄 포인터 + 링크만 남긴다.
 */
@Injectable()
export class RouterService implements OnModuleInit {
  private readonly logger = new Logger('Router');
  private readonly ids = loadTopicChannelIds();

  constructor(
    private readonly registry: AgentRegistry,
    private readonly runner: AgentRunner,
    private readonly classifier: IntentClassifier,
    private readonly entries: EntriesService,
    private readonly gap: CapabilityGapService,
    private readonly alerts: AlertNotifier,
    private readonly conversations: ConversationService,
  ) {}

  onModuleInit() {
    this.logger.log(
      this.ids.main
        ? `라우터 켜짐 — ${describeTopicChannels(this.ids)}`
        : '라우터 꺼짐 (DISCORD_CHANNEL_MAIN 없음) — 기존 동작만 사용',
    );
  }

  isMain(channelId: string): boolean {
    return !!this.ids.main && channelId === this.ids.main;
  }

  async handle(message: Message): Promise<void> {
    const text = message.content.trim();
    if (!text) return;

    // 0) 대화 기억 리셋은 라우터 자신의 명령 (봇이 아니라 core 기능)
    if (text === RESET_COMMAND) {
      const closed = await this.conversations
        .reset(message.channelId)
        .catch((e: any) => {
          this.logger.warn(`대화 리셋 실패: ${e?.message ?? e}`);
          return null;
        });
      await message.reply(
        closed === null
          ? '대화 기억을 비우지 못했어. 로그를 확인해줘.'
          : '대화 기억을 비웠어. 새로 시작하자.',
      );
      return;
    }

    // 대화 기억: 세션을 열고(필요하면 새로) 이번 메시지를 기록한다.
    // 실패해도 라우터는 계속 동작한다 — 기억 없이 단발로 처리할 뿐.
    const mem = await this.openMemory(message.channelId, text);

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

    // 2) LLM 분류. 실패하면 이번 메시지는 건너뛴다 (fallback)
    let c: Classification;
    try {
      c = await this.classifier.classify(text, mem?.history ?? []);
    } catch (e: any) {
      const msg = e?.message ?? String(e);
      await this.say(
        message,
        '무슨 요청인지 분류를 못 했어. 잠시 후 다시 보내거나 !명령어로 보내줘.',
        mem,
      ).catch(() => {});
      await this.alerts.notify(message.client, `라우터 분류 실패: ${msg}`);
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
  private async openMemory(
    channelId: string,
    text: string,
  ): Promise<Memory | null> {
    try {
      const conv = await this.conversations.current(channelId);
      const w = await this.conversations.window(conv.id);
      const history = w.turns.slice(-settings.conversation.classifierTurns);
      const turn = await this.conversations.addTurn(conv.id, 'user', text);
      return { conversationId: conv.id, userTurnId: turn?.id ?? null, history };
    } catch (e: any) {
      this.logger.warn(
        `대화 기억 사용 불가 → 이번 메시지는 단발로 처리: ${e?.message ?? e}`,
      );
      return null;
    }
  }

  private async tagIntent(mem: Memory | null, intent: string) {
    if (!mem?.userTurnId) return;
    await this.conversations.setIntent(mem.userTurnId, intent).catch(() => {});
  }

  /** #메인 에 답하고, 그 답도 기억에 남긴다 (다음 메시지의 맥락이 됨) */
  private async say(message: Message, text: string, mem: Memory | null) {
    await message.reply(text);
    if (mem)
      await this.conversations
        .addTurn(mem.conversationId, 'assistant', text)
        .catch((e: any) =>
          this.logger.warn(`답변 기록 실패: ${e?.message ?? e}`),
        );
  }

  // --- 처리 방식별 ---

  /** chat 의도 → 대화 봇. 봇이 답장과 답변 기록까지 한다 */
  private async runChat(message: Message, text: string, mem: Memory | null) {
    const agent = this.registry.get('chat');
    if (!agent) {
      await message.reply('대화 봇이 등록돼 있지 않아 (AgentsModule 확인).');
      return;
    }
    const capabilities = describeCapabilities(this.classifier.routes);
    const ctx: AgentContext<ChatInput> = {
      userId: message.author.id,
      input: {
        conversationId: mem?.conversationId ?? null,
        text,
        capabilities,
      },
      channel: new DiscordInteractiveChannel(message),
      day: getDay(new Date()),
      now: () => new Date(),
      log: (m) => this.logger.log(`[chat] ${m}`),
    };
    const result = await this.runner.run(agent, ctx, 'router:chat');
    if (!result.ok && result.error) {
      await this.alerts.notify(message.client, `대화 봇 실패: ${result.error}`);
    }
  }

  private async runAgent(
    message: Message,
    agent: Agent<any, any>,
    args: string,
    topic: TopicKey,
    summary: string,
    triggerLabel: string,
    mem: Memory | null,
    text?: string,
  ) {
    const target = await this.resolveTopic(message, topic);
    let channel: Channel;
    if (target) {
      const tc = new DiscordTopicChannel(target, message.author.id);
      await tc.send(`📥 #메인 요청: ${summary}`);
      await this.say(
        message,
        `${agent.name}은(는) <#${target.id}> 에서 진행할게 → ${tc.firstUrl ?? ''}`,
        mem,
      );
      channel = tc;
    } else {
      channel = new DiscordInteractiveChannel(message); // 주제 채널 없으면 #메인 에서 그대로
    }

    const ctx: AgentContext<CommandInput> = {
      userId: message.author.id,
      input: { args, text },
      channel,
      day: getDay(new Date()),
      now: () => new Date(),
      log: (m) => this.logger.log(`[${agent.id}] ${m}`),
    };
    const result = await this.runner.run(agent, ctx, triggerLabel);
    // 사용자 쪽 사정(타임아웃·해석 불가)은 알림 대상이 아님
    if (!result.ok && result.error && !USER_SIDE_ERRORS.has(result.error)) {
      await this.alerts.notify(
        message.client,
        `${agent.name} 실패: ${result.summary} (${result.error})`,
      );
    }
  }

  private async handleGap(
    message: Message,
    c: Classification,
    topic: TopicKey,
    mem: Memory | null,
  ) {
    const target = await this.resolveTopic(message, topic);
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
        userId: message.author.id,
        text: message.content,
        classification: c,
        sourceUrl: message.url,
      },
      target,
    );
    await this.say(
      message,
      `아직 처리할 코드가 없는 요청이라 <#${target.id}> 에 접수해뒀어 → ${url}`,
      mem,
    );
  }

  /** 주제 채널을 가져온다. 설정이 없거나 #메인 자신이거나 못 보내는 채널이면 null */
  private async resolveTopic(
    message: Message,
    topic: TopicKey,
  ): Promise<SendableChannels | null> {
    const id = this.ids[topic];
    if (!id || id === message.channelId) return null;
    try {
      const ch = await message.client.channels.fetch(id);
      if (ch?.isSendable()) return ch;
      this.logger.warn(
        `#${TOPIC_LABEL[topic]} 채널에 보낼 수 없음 (권한/종류 확인)`,
      );
    } catch (e: any) {
      this.logger.warn(
        `#${TOPIC_LABEL[topic]} 채널 조회 실패: ${e?.message ?? e}`,
      );
    }
    return null;
  }
}
