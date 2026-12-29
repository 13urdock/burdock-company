import type { Logger } from '@nestjs/common';
import { getDay } from '../time/day-boundary';
import type { Agent, AgentContext, Channel } from './agent.types';

/** 봇에게 넘길 실행 환경을 만든다. at: '오늘'을 정하는 시각 (기본 지금) */
export function agentContext<I>(
  agent: Agent<any, any>,
  logger: Logger,
  opts: { userId: string; input: I; channel: Channel; at?: Date },
): AgentContext<I> {
  return {
    userId: opts.userId,
    input: opts.input,
    channel: opts.channel,
    day: getDay(opts.at ?? new Date()),
    now: () => new Date(),
    log: (m) => logger.log(`[${agent.id}] ${m}`),
  };
}
