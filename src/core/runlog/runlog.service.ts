import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Agent, AgentContext, AgentResult } from '../agent/agent.types';
import { Day } from '../time/day-boundary';

/** AgentRun 저장·조회. 학습도우미봇(F유형)의 입력원 */
@Injectable()
export class RunLogService {
  constructor(private readonly prisma: PrismaService) {}

  async save(
    agent: Agent<any, any>,
    ctx: AgentContext<any>,
    trigger: string,
    result: AgentResult<any>,
    startedAt: Date,
  ) {
    const payload =
      result.data === undefined && !result.artifacts
        ? null
        : JSON.stringify({ data: result.data, artifacts: result.artifacts });

    return this.prisma.agentRun.create({
      data: {
        agentId: agent.id,
        userId: ctx.userId,
        trigger,
        ok: result.ok,
        summary: result.summary,
        data: payload,
        error: result.error ?? null,
        startedAt,
      },
    });
  }

  /** 하루(5AM 경계) 동안의 실행 전부. agentId 를 주면 그 봇만. */
  findByDay(day: Day, agentId?: string) {
    return this.prisma.agentRun.findMany({
      where: {
        ...(agentId ? { agentId } : {}),
        startedAt: { gte: day.start, lte: day.end },
      },
      orderBy: { startedAt: 'asc' },
    });
  }
}
