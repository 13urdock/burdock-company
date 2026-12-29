import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  Capability,
  CommandInput,
  Trigger,
} from '../../core/agent/agent.types';
import { ActiveConversationService } from '../../core/state/active-conversation.service';
import { LlmService } from '../../infra/llm/llm.service';
import { CHECK_SCRIPT, CheckResult, runCheck } from './check';
import { runClaudeCode } from './claude-code.runner';
import {
  REPORT_PATH,
  SPEC_SYSTEM_PROMPT,
  Spec,
  buildCodingPrompt,
  buildFixPrompt,
  buildSpecUserMessage,
  formatSpec,
  validateSpec,
} from './coding.prompt';
import { Outcome, formatOutcome, whyNotDone } from './coding.report';
import {
  Worktree,
  commitLeftovers,
  createWorktree,
  existsAt,
  gateChanges,
  listRepoFiles,
  readReport,
  resolveBase,
  summarizeBranch,
  uncommittedFiles,
} from './worktree';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export const CODING_ROUTE: AgentRoute = {
  intent: 'code',
  topic: 'dev',
  capability:
    '이 봇(daily-agent) 저장소에 기능 추가·수정 코딩. 작업 명세 카드 → Annie 승인 → PC 의 Claude Code 가 새 브랜치에서 구현·커밋 → 봇이 검사(npm run check)를 직접 돌려 통과해야 완료 → 결과 보고 (머지는 Annie 가 직접). PC·봇이 켜져 있을 때만.',
};

const APPROVE = '승인';
const REVISE = '명세 고치기';
const CANCEL = '취소';

export interface CodingOutput {
  request: string;
  spec: Spec;
  branch?: string;
  worktree?: string;
  result?: string;
  /** Claude Code 가 쓴 보고서 (디버깅 기록 포함). #학습 스킬의 재료 */
  report?: string | null;
  commits?: string;
  diffstat?: string;
  costUsd?: number | null;
  turns?: number | null;
  durationMs?: number;
  permissionDenials?: number;
  base?: string;
  /** 봇이 직접 돌린 검사의 PASS/FAIL 표 */
  check?: string;
  fixRounds?: number;
}

/**
 * 코딩 스킬 (감독자). 직접 코드를 고치지 않는다:
 *  명세(LLM) → 승인(버튼) → 워크트리 → claude -p (자식 프로세스) → 남은 변경 커밋 → npm run check → 보고
 * 완료는 Claude Code 의 말이 아니라 봇이 직접 돌린 검사로 정한다. 실패하면 오류를 돌려주고 다시 시킨다.
 * 한 번에 한 작업만 (같은 저장소를 두 에이전트가 동시에 만지지 않게).
 */
@Injectable()
export class CodingAgent implements Agent<CommandInput, CodingOutput> {
  readonly id = 'coding';
  readonly name = '코딩';
  readonly triggers: Trigger[] = [
    { kind: 'command', name: '!코딩', argHint: '<만들 기능>' },
  ];
  readonly needs: Capability[] = ['interactive', 'llm', 'longRunning'];
  readonly route = CODING_ROUTE;

  /** 진행 중인 작업 (프로세스 메모리. 봇 재시작하면 풀린다) */
  private running: string | null = null;
  private readonly timeoutMs = settings.coding.timeoutMs;

  constructor(
    private readonly llm: LlmService,
    private readonly active: ActiveConversationService,
  ) {}

  async run(
    ctx: AgentContext<CommandInput>,
  ): Promise<AgentResult<CodingOutput>> {
    const request = (ctx.input.text ?? ctx.input.args ?? '').trim();
    if (!request) {
      await ctx.channel.send(
        '뭘 만들지 써줘. 예: `!코딩 !회고 @조회 결과에 태그별 개수 추가`',
      );
      return { ok: false, summary: '요청 없음', error: 'BAD_INPUT' };
    }
    if (this.running) {
      await ctx.channel.send(
        `지금 다른 코딩 작업이 돌고 있어: ${this.running}\n끝나면 다시 보내줘.`,
      );
      return { ok: false, summary: '다른 작업 진행 중', error: 'BAD_INPUT' };
    }
    const repo = process.cwd();
    const base = await resolveBase(repo);
    if (!(await existsAt(repo, base, CHECK_SCRIPT))) {
      await ctx.channel.send(
        `\`${base}\` 브랜치에는 검사(\`npm run check\`)가 없어서 완료했는지 판정할 수 없어. 시작하지 않을게.\n검사가 있는 브랜치에서 봇을 켜거나 \`.env\` 의 \`CODING_BASE_BRANCH\` 를 바꿔줘.`,
      );
      return {
        ok: false,
        summary: `${base} 에 검사가 없음`,
        error: 'BAD_INPUT',
      };
    }

    // 1) 명세 → 승인 (고치기 최대 2번)
    const files = await listRepoFiles(repo, base).catch(
      () => '(파일 목록을 못 읽음)',
    );
    const feedback: string[] = [];
    let spec: Spec;
    for (let round = 0; ; round++) {
      spec = await this.llm.completeJson(
        SPEC_SYSTEM_PROMPT,
        buildSpecUserMessage(request, files, feedback),
        validateSpec,
        1,
        settings.coding.specMaxTokens,
      ); // 실패하면 throw → Runner 가 알림 (아무것도 안 만든 상태)

      const options =
        round < settings.coding.maxRevisions
          ? [APPROVE, REVISE, CANCEL]
          : [APPROVE, CANCEL];
      const a = await ctx.channel.ask({
        type: 'choice',
        question: `${formatSpec(spec)}\n\n이대로 PC 에서 구현할까? (\`${base}\` 에서 새 브랜치를 만들어 작업해. \`${base}\` 는 안 건드려)`,
        options,
        timeoutMs: settings.coding.approveTimeoutMs,
      });
      if (a.status !== 'answered') {
        await ctx.channel.send(
          '승인 대기 시간이 지나서 그만둘게. 아무것도 안 만들었어.',
        );
        return {
          ok: false,
          summary: '명세 승인 타임아웃',
          error: 'ASK_TIMEOUT',
          data: { request, spec },
        };
      }
      if (a.value === CANCEL) {
        await ctx.channel.send('취소했어.');
        return {
          ok: true,
          summary: `코딩 취소: ${spec.title}`,
          data: { request, spec },
        };
      }
      if (a.value === APPROVE) break;

      // 명세 고치기: 다음 메시지를 받는 동안 Gateway 가 그 글을 메모·라우터로 보내지 않게
      this.active.begin(ctx.userId, ctx.channel.id, this.id);
      const fb = await ctx.channel
        .ask({
          type: 'text',
          question: '어떻게 고칠까? 한 메시지로 써줘.',
          timeoutMs: settings.coding.reviseTimeoutMs,
        })
        .finally(() => this.active.end(ctx.userId, ctx.channel.id, this.id));
      if (fb.status !== 'answered') {
        await ctx.channel.send('대답이 없어서 그만둘게. 아무것도 안 만들었어.');
        return {
          ok: false,
          summary: '명세 수정 타임아웃',
          error: 'ASK_TIMEOUT',
          data: { request, spec },
        };
      }
      feedback.push(fb.value.trim());
      await ctx.channel.send('명세 다시 쓰는 중...');
    }

    // 2) 워크트리 + 헤드리스 Claude Code
    this.running = spec.title;
    let wt: Worktree | undefined;
    try {
      wt = await createWorktree(repo, base, spec.slug, ctx.day.dateString);
      const uncommitted = await uncommittedFiles(repo).catch(() => []);
      await ctx.channel.send(
        [
          `▶️ 시작: 브랜치 \`${wt.branch}\` (\`${base}\` 에서 시작)`,
          `폴더: \`${wt.path}\``,
          uncommitted.length
            ? `⚠️ 커밋 안 한 변경 ${uncommitted.length}개 파일은 빠져 있어.`
            : '',
          `최대 ${this.timeoutMs / 60_000}분. 끝나면 여기에 보고할게.`,
        ]
          .filter(Boolean)
          .join('\n'),
      );
      const outcome = await this.implement(ctx, wt, spec, request);
      await ctx.channel.send(formatOutcome(outcome, spec, wt, repo));

      const { run, check } = outcome;
      const problem = whyNotDone(outcome);
      return {
        ok: !problem,
        summary: `코딩 ${problem ? '완료 아님' : '완료'}: ${spec.title} (${wt.branch})`,
        data: {
          request,
          spec,
          branch: wt.branch,
          base,
          worktree: wt.path,
          result: run.result,
          report: outcome.report,
          commits: outcome.commits,
          diffstat: outcome.diffstat,
          costUsd: run.costUsd,
          turns: run.turns,
          durationMs: run.durationMs,
          permissionDenials: run.permissionDenials,
          check: check?.table,
          fixRounds: outcome.fixRounds,
        },
        artifacts: [{ kind: 'git-branch', ref: wt.branch }],
        error: run.timedOut ? 'CODING_TIMEOUT' : (problem ?? undefined),
      };
    } finally {
      this.running = null;
    }
  }

  /** Claude Code 실행 → 커밋 → 검사. 실패하면 오류를 돌려주고 다시 (횟수와 전체 시간 안에서) */
  private async implement(
    ctx: AgentContext<CommandInput>,
    wt: Worktree,
    spec: Spec,
    request: string,
  ): Promise<Outcome> {
    const started = Date.now();
    const { maxFixRounds, checkTimeoutMs } = settings.coding;
    let prompt = buildCodingPrompt(spec, request, wt.branch, wt.base);
    let resume: string | null = null;
    let turns = 0;
    let denials = 0;
    let leftovers = false;
    let commitError: string | null = null;
    let tampered: string[] = [];
    let check: CheckResult | null = null;

    for (let round = 0; ; round++) {
      const run = await runClaudeCode({
        cwd: wt.path,
        prompt,
        resume,
        timeoutMs: this.timeoutMs - (Date.now() - started),
        onSpawn: (pid) => ctx.log(`claude 시작 pid=${pid} (${round + 1}번째)`),
      });
      turns += run.turns ?? 0;
      denials += run.permissionDenials;
      ctx.log(
        `claude 종료 code=${run.exitCode} ok=${run.ok} timeout=${run.timedOut} turns=${run.turns}`,
      );

      // 실패한 실행도 남은 변경은 브랜치에 커밋해 둔다 (작업물 보존)
      try {
        leftovers = (await commitLeftovers(wt, spec.title)) || leftovers;
        commitError = null;
      } catch (e) {
        commitError = errorMessage(e);
      }

      const finished = run.ok && !run.isError;
      if (finished) {
        check = await runCheck(wt.path, checkTimeoutMs);
        tampered = await gateChanges(wt);
        ctx.log(`검사 ${check.ok ? '통과' : '실패'} ${tampered.join(', ')}`);
      }
      const passed = check?.ok && !tampered.length;
      const timeLeft = this.timeoutMs - (Date.now() - started);
      if (
        !finished ||
        !check ||
        passed ||
        round >= maxFixRounds ||
        timeLeft < checkTimeoutMs
      ) {
        const { commits, diffstat } = await summarizeBranch(wt).catch(() => ({
          commits: '',
          diffstat: '',
        }));
        return {
          run: {
            ...run,
            turns,
            permissionDenials: denials,
            durationMs: Date.now() - started,
          },
          check,
          tampered,
          fixRounds: round,
          commits,
          diffstat,
          leftovers,
          commitError,
          report: readReport(wt, REPORT_PATH),
        };
      }

      await ctx.channel.send(
        `검사를 통과하지 못해서 고치라고 돌려보냈어 (${round + 1}/${maxFixRounds}).\n\`\`\`\n${check.table || check.output.slice(-600)}\n\`\`\``,
      );
      prompt = buildFixPrompt(check.output, tampered);
      resume = run.sessionId;
    }
  }
}
