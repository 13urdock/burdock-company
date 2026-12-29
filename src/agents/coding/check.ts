import { spawn } from 'child_process';
import { childEnv } from '../../config/settings';
import { killTree } from './claude-code.runner';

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
export function runCheck(cwd: string, timeoutMs: number): Promise<CheckResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CHECK_SCRIPT], {
      cwd,
      windowsHide: true,
      env: childEnv(),
    });
    let output = '';
    const add = (d: string) => (output += d);
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const timer = setTimeout(() => {
      add(`\nFAIL  시간 초과 (${timeoutMs / 60_000}분)`);
      killTree(child.pid);
    }, timeoutMs);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve({
        ok,
        table: output
          .split(/\r?\n/)
          .filter((l) => /^(PASS|FAIL) {2}/.test(l))
          .join('\n'),
        output: output.trim().slice(-12_000),
      });
    };
    child.on('error', (e) => {
      add(e.message);
      done(false);
    });
    child.on('close', (code) => done(code === 0));
  });
}
