import { settings } from '../../config/settings';
import { CheckResult } from './check';
import { ClaudeRunResult } from './claude-code.runner';
import { REPORT_PATH, Spec } from './coding.prompt';
import { Worktree } from './worktree';

export interface Outcome {
  run: ClaudeRunResult;
  /** Claude Code 가 정상으로 끝나지 않으면 검사하지 않는다 → null */
  check: CheckResult | null;
  /** 검사 규칙을 바꾸거나 테스트를 지운 흔적 */
  tampered: string[];
  /** 검사 실패로 돌려보낸 횟수 */
  fixRounds: number;
  commits: string;
  diffstat: string;
  /** 커밋 안 한 변경을 봇이 대신 커밋했다 */
  leftovers: boolean;
  /** 커밋하지 못한 변경이 폴더에 남았다 */
  commitError: string | null;
  report: string | null;
}

/** 완료가 아닌 이유. null 이면 완료 */
export function whyNotDone(o: Outcome): string | null {
  const { run, check } = o;
  if (run.timedOut)
    return `시간 초과 (${settings.coding.timeoutMs / 60_000}분)로 중단했어`;
  if (!run.ok)
    return `Claude Code 가 결과를 못 돌려줬어 (exit ${run.exitCode})`;
  if (run.isError) return 'Claude Code 가 오류로 끝났어';
  if (o.commitError) return `변경을 커밋하지 못했어 (${o.commitError})`;
  if (!o.commits) return '바뀐 코드가 없어';
  if (!check?.ok) return '`npm run check` 를 통과하지 못했어';
  if (o.tampered.length)
    return `검사는 통과했지만 검사 규칙이나 테스트를 건드렸어 (${o.tampered.join(', ')})`;
  return null;
}

const quote = (s: string) => `> ${s.replace(/\n/g, '\n> ')}`;
const block = (title: string, s: string) =>
  `**${title}**\n\`\`\`\n${s}\n\`\`\``;

export function formatOutcome(
  o: Outcome,
  spec: Spec,
  wt: Worktree,
  repo: string,
): string {
  const { run, check } = o;
  const problem = whyNotDone(o);
  const cost =
    run.costUsd === null ? '' : ` · 비용 추정 $${run.costUsd.toFixed(2)}`;
  return [
    problem
      ? `❌ **완료 아님: ${spec.title}**\n${problem}. 작업한 것은 브랜치에 남겨 뒀어.`
      : `✅ **${spec.title}**: 검사를 통과했어.`,
    check
      ? block('봇이 직접 돌린 `npm run check`', check.table || check.output)
      : '**검사는 돌리지 않았어**',
    o.fixRounds
      ? `_검사가 실패해서 Claude Code 에게 ${o.fixRounds}번 돌려보냈어._`
      : '',
    run.result ? quote(run.result.slice(0, 1200)) : '',
    run.ok || !run.stderrTail
      ? ''
      : block('오류 출력', run.stderrTail.slice(-600)),
    o.commits ? block('커밋', o.commits.slice(0, 800)) : '',
    o.diffstat ? block('변경 파일', o.diffstat.slice(-900)) : '',
    o.leftovers
      ? '_에이전트가 커밋 안 한 변경을 봇이 `wip:` 커밋으로 남겼어._'
      : '',
    run.permissionDenials
      ? `_허용 목록 밖이라 거부된 도구 호출 ${run.permissionDenials}번 (보고서 확인)_`
      : '',
    o.report
      ? `보고서: \`${wt.path}\\${REPORT_PATH.replace('/', '\\')}\` (#학습 \`!학습\` 에서 풀어서 설명해줄게)`
      : '_보고서 파일이 없어._',
    `_턴 ${run.turns ?? '?'} · ${Math.round(run.durationMs / 60_000)}분${cost}_`,
    problem || !o.commits
      ? ''
      : block(
          `확인 후 머지 (PowerShell, ${repo})`,
          [
            `git diff ${wt.base}...${wt.branch}`,
            `git switch ${wt.base}`,
            `git merge --no-ff ${wt.branch}`,
            `git worktree remove "${wt.path}"`,
          ].join('\n'),
        ),
  ]
    .filter(Boolean)
    .join('\n\n');
}
