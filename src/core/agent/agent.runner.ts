import { Injectable } from '@nestjs/common';
import { Agent, AgentContext, AgentResult } from './agent.types';
import { RunLogService } from '../runlog/runlog.service';
import { errorMessage } from '../../shared/unknown';

/** 능력 검증 → 실행 → 예외 격리 → 로그 저장 → AgentResult 반환 */
@Injectable()
export class AgentRunner {
  constructor(private readonly runlog: RunLogService) {}

  async run<I, O>(
    agent: Agent<I, O>,
    ctx: AgentContext<I>,
    triggerLabel: string,
  ): Promise<AgentResult<O>> {
    const startedAt = new Date();

    // 1) 능력 검증 — 되물어야 하는 봇을 oneway 채널에서 돌리지 않는다
    if (
      agent.needs?.includes('interactive') &&
      ctx.channel.kind !== 'interactive'
    ) {
      const r: AgentResult<O> = {
        ok: false,
        summary: `${agent.name}: 대화형 채널이 필요함`,
        error: 'CHANNEL_NOT_INTERACTIVE',
      };
      await this.saveLog(agent, ctx, triggerLabel, r, startedAt);
      return r;
    }

    // 2) 실행 + 예외 격리 (한 봇의 예외가 Discord 클라이언트를 죽이지 않게)
    let result: AgentResult<O>;
    try {
      result = await agent.run(ctx);
    } catch (e) {
      const message = errorMessage(e);
      ctx.log(`실행 실패: ${message}`);
      result = {
        ok: false,
        summary: `${agent.name} 실행 실패`,
        error: message,
      };
      await ctx.channel.send(`${agent.name} 오류: ${message}`).catch(() => {});
    }

    // 3) 로그 저장 — F유형(학습도우미봇)의 유일한 입력원
    await this.saveLog(agent, ctx, triggerLabel, result, startedAt);
    ctx.log(`${result.ok ? 'ok' : 'fail'} — ${result.summary}`);
    return result;
  }

  /** 로그 저장 실패가 봇 결과를 덮어쓰지 않게 격리 */
  private async saveLog<I, O>(
    agent: Agent<I, O>,
    ctx: AgentContext<I>,
    triggerLabel: string,
    result: AgentResult<O>,
    startedAt: Date,
  ) {
    try {
      await this.runlog.save(agent, ctx, triggerLabel, result, startedAt);
    } catch (e) {
      ctx.log(`실행 로그 저장 실패: ${errorMessage(e)}`);
    }
  }
}
