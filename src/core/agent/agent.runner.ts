import { Injectable } from '@nestjs/common';
import { Agent, AgentContext, AgentResult } from './agent.types';
import { RunLogService } from '../runlog/runlog.service';
import { errorMessage, isRecord, toText } from '../../shared/unknown';

/** 지금 돌고 있는 실행 하나 */
export interface RunningJob {
  agentId: string;
  name: string;
  /** 무엇을 시켰나. 원문 앞부분 */
  request: string;
  startedAt: Date;
}

/** 끝난 실행 하나 */
export interface FinishedJob extends RunningJob {
  endedAt: Date;
  ok: boolean;
  /** 실패면 오류, 성공이면 요약 */
  result: string;
}

/** 대화 봇에게 알려줄 만큼만 들고 있는다. 전체 기록은 AgentRun 에 있다 */
const KEEP_FINISHED = 5;

/** 능력 검증 → 실행 → 예외 격리 → 로그 저장 → AgentResult 반환 */
@Injectable()
export class AgentRunner {
  /** 프로세스 메모리. 봇을 껐다 켜면 실행도 함께 사라지므로 저장하지 않는다 */
  private readonly jobs = new Set<RunningJob>();

  private finished: FinishedJob[] = [];

  constructor(private readonly runlog: RunLogService) {}

  /** 시작한 순서 */
  running(): RunningJob[] {
    return [...this.jobs];
  }

  /** 끝난 순서. 이 프로세스가 켜진 뒤의 것만 */
  recent(): FinishedJob[] {
    return [...this.finished];
  }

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
    const job: RunningJob = {
      agentId: agent.id,
      name: agent.name,
      request: requestOf(ctx.input),
      startedAt,
    };
    if (!agent.unlisted) this.jobs.add(job);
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
    } finally {
      this.jobs.delete(job);
    }

    if (!agent.unlisted)
      this.finished = [
        ...this.finished,
        {
          ...job,
          endedAt: new Date(),
          ok: result.ok,
          result: (result.error ?? result.summary).slice(0, 500),
        },
      ].slice(-KEEP_FINISHED);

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

function requestOf(input: unknown): string {
  if (!isRecord(input)) return '';
  return (toText(input.text) || toText(input.args))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}
