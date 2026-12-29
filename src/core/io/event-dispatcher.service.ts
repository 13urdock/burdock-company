import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { agentContext } from '../agent/agent-context';
import { AgentRegistry } from '../agent/agent.registry';
import { AgentRunner } from '../agent/agent.runner';
import { EventBus } from '../events/event-bus.service';
import { AgentEvent, EventInput } from '../events/event.types';
import { WatcherService } from '../events/watcher.service';
import { outputTopic } from '../router/router.types';
import { OutletHub } from './outlet-hub';
import { errorMessage } from '../../shared/unknown';

/**
 * 이벤트 → 봇 실행. 버스를 구독하고, topic 을 구독한 봇({ kind: 'event', topic })을 Runner 로 돌린다.
 * 결과는 그 봇의 주제 자리로 push. 구독 봇이 없는 system.* 이벤트(감시자 고장 등)는 #알림에 그대로 적는다.
 * 감시자는 화면이 하나라도 연결된 뒤에 켠다 (그 전에 이벤트가 나면 보낼 곳이 없음).
 */
@Injectable()
export class EventDispatcher implements OnApplicationBootstrap {
  private readonly logger = new Logger('EventDispatch');

  constructor(
    private readonly registry: AgentRegistry,
    private readonly runner: AgentRunner,
    private readonly outlets: OutletHub,
    private readonly bus: EventBus,
    private readonly watchers: WatcherService,
  ) {}

  onApplicationBootstrap() {
    this.bus.subscribe((e, dropped) => this.dispatch(e, dropped));
    this.outlets.whenReady(() => this.watchers.start());
  }

  private async dispatch(event: AgentEvent, dropped: number) {
    const agents = this.registry.subscribers(event.topic);
    const note =
      dropped > 0
        ? `(직전 1시간 동안 같은 종류 알림 ${dropped}건은 생략했어)\n`
        : '';

    if (agents.length === 0) {
      if (event.topic.startsWith('system.')) {
        await this.outlets
          .push(null)
          .send(
            `${note}⚠️ ${event.topic}\n\`\`\`json\n${JSON.stringify(event.payload, null, 2)}\n\`\`\``,
          );
      } else {
        this.logger.warn(`구독한 봇 없음: ${event.topic} (이벤트는 버려짐)`);
      }
      return;
    }

    for (const agent of agents) {
      const channel = this.outlets.push(outputTopic(agent));
      if (note) await channel.send(note.trim()).catch(() => undefined);
      const input: EventInput = { args: '', event };
      const ctx = agentContext(agent, this.logger, {
        userId: 'event',
        input,
        channel,
        at: event.at,
      });
      // Runner 가 예외를 격리하고 AgentRun 에 기록한다. 한 봇이 실패해도 다음 봇은 돈다
      await this.runner
        .run(agent, ctx, `event:${event.topic}`)
        .catch((e: unknown) =>
          this.logger.error(`${agent.id} 이벤트 실행 실패: ${errorMessage(e)}`),
        );
    }
  }
}
