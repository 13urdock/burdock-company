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
import { runClaudeCode } from './claude-code.runner';
import {
  REPORT_PATH,
  SPEC_SYSTEM_PROMPT,
  Spec,
  buildCodingPrompt,
  buildSpecUserMessage,
  formatSpec,
  validateSpec,
} from './coding.prompt';
import {
  Worktree,
  commitLeftovers,
  createWorktree,
  listRepoFiles,
  readReport,
  summarizeBranch,
} from './worktree';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export const CODING_ROUTE: AgentRoute = {
  intent: 'code',
  topic: 'dev',
  capability:
    '이 봇(daily-agent) 저장소에 기능 추가·수정 코딩. 작업 명세 카드 → Annie 승인 → PC 의 Claude Code 가 새 브랜치에서 구현·커밋 → 결과 보고 (main 머지는 Annie 가 직접). PC·봇이 켜져 있을 때만.',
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
}

/**
 * 코딩 스킬 (감독자). 직접 코드를 고치지 않는다:
 *  명세(LLM) → 승인(버튼) → 워크트리 → claude -p (자식 프로세스) → 남은 변경 커밋 → 보고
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

    // 1) 명세 → 승인 (고치기 최대 2번)
    const files = await listRepoFiles(repo).catch(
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
        question: `${formatSpec(spec)}\n\n이대로 PC 에서 구현할까? (새 브랜치에서 작업, main 은 안 건드려)`,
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
      wt = await createWorktree(repo, spec.slug, ctx.day.dateString);
      await ctx.channel.send(
        `▶️ 시작: 브랜치 \`${wt.branch}\`\n폴더: \`${wt.path}\`\n최대 ${this.timeoutMs / 60_000}분. 끝나면 여기에 보고할게.`,
      );
      const run = await runClaudeCode({
        cwd: wt.path,
        prompt: buildCodingPrompt(spec, request, wt.branch),
        timeoutMs: this.timeoutMs,
        onSpawn: (pid) => ctx.log(`claude 시작 pid=${pid}`),
      });
      ctx.log(
        `claude 종료 code=${run.exitCode} ok=${run.ok} timeout=${run.timedOut} turns=${run.turns}`,
      );

      // 3) 결과 모으기 — 실패한 실행도 남은 변경은 브랜치에 커밋해 둔다 (작업물 보존)
      const leftovers = await commitLeftovers(wt, spec.title).catch((e) => {
        ctx.log(`남은 변경 커밋 실패: ${errorMessage(e)}`);
        return false;
      });
      const { commits, diffstat } = await summarizeBranch(wt).catch(() => ({
        commits: '',
        diffstat: '',
      }));
      const report = readReport(wt, REPORT_PATH);
      const data: CodingOutput = {
        request,
        spec,
        branch: wt.branch,
        worktree: wt.path,
        result: run.result,
        report,
        commits,
        diffstat,
        costUsd: run.costUsd,
        turns: run.turns,
        durationMs: run.durationMs,
        permissionDenials: run.permissionDenials,
      };

      const status = run.timedOut
        ? `⏱️ 시간 초과 (${this.timeoutMs / 60_000}분)로 중단했어. 그때까지의 변경은 브랜치에 남겼어.`
        : !run.ok
          ? `❌ Claude Code 가 결과를 못 돌려줬어 (exit ${run.exitCode}).\n\`\`\`\n${run.stderrTail.slice(-600)}\n\`\`\``
          : run.isError
            ? '⚠️ Claude Code 가 오류로 끝났어. 아래 마지막 메시지를 봐줘.'
            : '✅ 끝났어.';
      await ctx.channel.send(
        [
          `${status} **${spec.title}**`,
          run.result
            ? `> ${run.result.slice(0, 1200).replace(/\n/g, '\n> ')}`
            : '',
          commits
            ? `**커밋**\n\`\`\`\n${commits.slice(0, 800)}\n\`\`\``
            : '**커밋 없음** (바뀐 게 없어)',
          diffstat
            ? `**변경 파일**\n\`\`\`\n${diffstat.slice(-900)}\n\`\`\``
            : '',
          leftovers
            ? '_에이전트가 커밋 안 한 변경을 봇이 `wip:` 커밋으로 남겼어._'
            : '',
          run.permissionDenials
            ? `_허용 목록 밖이라 거부된 도구 호출 ${run.permissionDenials}번 (보고서 확인)_`
            : '',
          report
            ? `보고서: \`${wt.path}\\${REPORT_PATH.replace('/', '\\')}\` (#학습 \`!학습\` 에서 풀어서 설명해줄게)`
            : '_보고서 파일이 없어._',
          `_턴 ${run.turns ?? '?'} · ${Math.round(run.durationMs / 60_000)}분${run.costUsd != null ? ` · 비용 추정 $${run.costUsd.toFixed(2)}` : ''}_`,
          commits
            ? `**확인 후 머지 (PowerShell, ${repo})**\n\`\`\`\ngit diff main...${wt.branch}\ngit merge --no-ff ${wt.branch}\ngit worktree remove "${wt.path}"\n\`\`\``
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      );

      const ok = run.ok && !run.isError && !run.timedOut;
      return {
        ok,
        summary: `코딩 ${ok ? '완료' : '실패'}: ${spec.title} (${wt.branch})`,
        data,
        artifacts: [{ kind: 'git-branch', ref: wt.branch }],
        error: ok
          ? undefined
          : run.timedOut
            ? 'CODING_TIMEOUT'
            : run.result.slice(0, 300) || `exit ${run.exitCode}`,
      };
    } finally {
      this.running = null;
    }
  }
}
