import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { schedule, validate, ScheduledTask } from 'node-cron';
import { AgentRegistry } from '../../core/agent/agent.registry';
import { AgentRunner } from '../../core/agent/agent.runner';
import { Agent, AgentContext, ScheduleTrigger } from '../../core/agent/agent.types';
import { DiscordPushChannel } from '../../core/channel/discord-push.channel';
import { getDay } from '../../core/time/day-boundary';
import { isTopicKey } from '../../core/router/router.types';
import { loadTopicChannelIds } from '../../core/router/topic-channels';
import { DiscordGateway } from './discord.gateway';

/** 스케줄로 실행될 때의 입력. 봇은 scheduled 를 보고 "알릴 게 없으면 조용히" 등을 정한다 */
export interface ScheduleInput {
  args: '';
  scheduled: true;
  slot: string;
}

const TIMEZONE = process.env.SCHEDULE_TIMEZONE ?? 'Asia/Seoul';

/**
 * 스케줄 트리거 실행기. 봇 파일의 { kind: 'schedule', cron } 선언을 읽어 크론 작업으로 건다.
 * 결과는 그 봇의 주제 채널(route.topic)로 push (되묻기 불가 = oneway 채널).
 * Discord 로그인이 끝난 뒤에 시작한다 (그 전엔 보낼 채널이 없음).
 */
@Injectable()
export class DiscordScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Scheduler');
  private readonly tasks: ScheduledTask[] = [];
  private readonly topicIds = loadTopicChannelIds();

  constructor(
    private readonly registry: AgentRegistry,
    private readonly runner: AgentRunner,
    private readonly gateway: DiscordGateway,
  ) {}

  onApplicationBootstrap() {
    if (process.env.SCHEDULER_DISABLED === '1') {
      this.logger.log('스케줄러 꺼짐 (SCHEDULER_DISABLED=1)');
      return;
    }
    const client = this.gateway.client;
    if (client.isReady()) this.start();
    else client.once('clientReady', () => this.start());
  }

  async onModuleDestroy() {
    for (const t of this.tasks) await t.stop();
  }

  private start() {
    for (const { agent, trigger } of this.registry.schedules()) {
      if (!validate(trigger.cron)) {
        this.logger.error(`${agent.id}: 잘못된 cron "${trigger.cron}" → 건너뜀`);
        continue;
      }
      // noOverlap: 앞 실행이 안 끝났으면 이번 회차는 건너뛴다 (LLM 이 느릴 때 겹치지 않게)
      this.tasks.push(
        schedule(trigger.cron, () => this.fire(agent, trigger), {
          timezone: TIMEZONE,
          noOverlap: true,
          name: `${agent.id}:${trigger.label ?? trigger.cron}`,
        }),
      );
      this.logger.log(`  - ${agent.id}: ${trigger.cron} (${TIMEZONE})${trigger.label ? ` ${trigger.label}` : ''}`);
    }
    this.logger.log(`스케줄 ${this.tasks.length}개 시작`);
  }

  /** 한 회차 실행. 예외는 Runner 가 격리하지만, 채널 준비 실패까지 여기서 잡는다 */
  private async fire(agent: Agent<any, any>, trigger: ScheduleTrigger) {
    const topic = agent.route?.topic;
    const channelId =
      (topic && isTopicKey(topic) ? this.topicIds[topic] : undefined) ??
      this.topicIds.alert ??
      process.env.DISCORD_CHANNEL_ID ??
      '';
    const slot = trigger.label ?? trigger.cron;
    const ctx: AgentContext<ScheduleInput> = {
      userId: 'scheduler',
      input: { args: '', scheduled: true, slot },
      channel: new DiscordPushChannel(this.gateway.client, channelId),
      day: getDay(new Date()),
      now: () => new Date(),
      log: (m) => this.logger.log(`[${agent.id}] ${m}`),
    };
    try {
      await this.runner.run(agent, ctx, `schedule:${slot}`);
    } catch (e: any) {
      this.logger.error(`${agent.id} 스케줄 실행 실패: ${e?.message ?? e}`);
    }
  }
}
