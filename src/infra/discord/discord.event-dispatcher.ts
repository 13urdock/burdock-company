import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AgentRegistry } from '../../core/agent/agent.registry';
import { AgentRunner } from '../../core/agent/agent.runner';
import { AgentContext } from '../../core/agent/agent.types';
import { DiscordPushChannel } from '../../core/channel/discord-push.channel';
import { EventBus } from '../../core/events/event-bus.service';
import { AgentEvent, EventInput } from '../../core/events/event.types';
import { WatcherService } from '../../core/events/watcher.service';
import { loadTopicChannelIds } from '../../core/router/topic-channels';
import { getDay } from '../../core/time/day-boundary';
import { DiscordGateway } from './discord.gateway';
import { pushChannelIdFor } from './topic-target';

/**
 * 이벤트 → 봇 실행. 버스를 구독하고, topic 을 구독한 봇({ kind: 'event', topic })을 Runner 로 돌린다.
 * 결과는 그 봇의 주제 채널로 push. 구독 봇이 없는 system.* 이벤트(감시자 고장 등)는 #알림에 그대로 적는다.
 * 감시자는 Discord 로그인 뒤에 켠다 (그 전에 이벤트가 나면 보낼 곳이 없음).
 */
@Injectable()
export class DiscordEventDispatcher implements OnApplicationBootstrap {
  private readonly logger = new Logger('EventDispatch');
  private readonly topicIds = loadTopicChannelIds();

  constructor(
    private readonly registry: AgentRegistry,
    private readonly runner: AgentRunner,
    private readonly gateway: DiscordGateway,
    private readonly bus: EventBus,
    private readonly watchers: WatcherService,
  ) {}

  onApplicationBootstrap() {
    this.bus.subscribe((e, dropped) => this.dispatch(e, dropped));
    const client = this.gateway.client;
    if (client.isReady()) this.watchers.start();
    else client.once('clientReady', () => this.watchers.start());
  }

  private async dispatch(event: AgentEvent, dropped: number) {
    const agents = this.registry.subscribers(event.topic);
    const note =
      dropped > 0
        ? `(직전 1시간 동안 같은 종류 알림 ${dropped}건은 생략했어)\n`
        : '';

    if (agents.length === 0) {
      if (event.topic.startsWith('system.')) {
        const ch = new DiscordPushChannel(
          this.gateway.client,
          pushChannelIdFor(null, this.topicIds),
        );
        await ch.send(
          `${note}⚠️ ${event.topic}\n\`\`\`json\n${JSON.stringify(event.payload, null, 2)}\n\`\`\``,
        );
      } else {
        this.logger.warn(`구독한 봇 없음: ${event.topic} (이벤트는 버려짐)`);
      }
      return;
    }

    for (const agent of agents) {
      const channel = new DiscordPushChannel(
        this.gateway.client,
        pushChannelIdFor(agent, this.topicIds),
      );
      if (note) await channel.send(note.trim()).catch(() => undefined);
      const ctx: AgentContext<EventInput> = {
        userId: 'event',
        input: { args: '', event },
        channel,
        day: getDay(event.at),
        now: () => new Date(),
        log: (m) => this.logger.log(`[${agent.id}] ${m}`),
      };
      // Runner 가 예외를 격리하고 AgentRun 에 기록한다. 한 봇이 실패해도 다음 봇은 돈다
      await this.runner
        .run(agent, ctx, `event:${event.topic}`)
        .catch((e: any) =>
          this.logger.error(`${agent.id} 이벤트 실행 실패: ${e?.message ?? e}`),
        );
    }
  }
}
