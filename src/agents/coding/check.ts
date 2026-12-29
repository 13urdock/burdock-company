import { runProcess } from '../../shared/process/run-process';

/** 검사 스크립트. 이 파일이 없는 브랜치에서는 완료를 판정할 수 없다 */
export const CHECK_SCRIPT = 'scripts/check/run.mjs';

export interface CheckResult {
  ok: boolean;
  /** PASS/FAIL 줄만 */
  table: string;
  /** 전체 출력의 끝부분. Claude Code 에게 돌려줄 오류 */
  output: string;
}

/**
 * `npm run check` 를 봇이 직접 돌린다. 통과 여부는 종료 코드로만 정한다.
 * Claude Code 가 "검사 통과" 라고 적은 말은 믿지 않는다.
 */
export async function runCheck(
  cwd: string,
  timeoutMs: number,
): Promise<CheckResult> {
  const r = await runProcess({
    bin: process.execPath,
    args: [CHECK_SCRIPT],
    cwd,
    timeoutMs,
  });
  const output = [
    r.stdout,
    r.stderr,
    r.spawnError,
    r.timedOut ? `FAIL  시간 초과 (${timeoutMs / 60_000}분)` : '',
  ]
    .filter(Boolean)
    .join('\n');
  return {
    ok: r.code === 0 && !r.timedOut,
    table: output
      .split(/\r?\n/)
      .filter((l) => /^(PASS|FAIL) {2}/.test(l))
      .join('\n'),
    output: output.trim().slice(-12_000),
  };
}
