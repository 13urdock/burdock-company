import { settings } from '../../config/settings';
import { runProcess } from '../../shared/process/run-process';
import { asArray, isRecord, toText } from '../../shared/unknown';

/**
 * 헤드리스 Claude Code 실행기. `claude -p` 를 자식 프로세스로 띄우고 JSON 결과를 받는다.
 * ★ 실행 방식 교체 지점: Agent SDK (@anthropic-ai/claude-agent-sdk) 로 바꿀 때는 이 파일만 바꾼다.
 *
 * - 프롬프트는 stdin 으로 넘긴다 (한글·줄바꿈·따옴표가 명령줄 인자 quoting 에 안 걸리게)
 * - --permission-mode dontAsk: 허용 목록 밖의 도구는 묻지 않고 거부 (헤드리스라 물어볼 사람이 없음)
 * - Windows 에선 claude 가 .cmd/.exe 일 수 있어 shell 로 띄운다 → 종료는 taskkill /T (자식까지)
 */
export interface ClaudeRunResult {
  /** 정상 종료해서 JSON 을 받았는가 */
  ok: boolean;
  /** Claude Code 의 마지막 답 (보고용) */
  result: string;
  isError: boolean;
  timedOut: boolean;
  costUsd: number | null;
  turns: number | null;
  durationMs: number;
  sessionId: string | null;
  /** 허용 목록 밖이라 거부된 도구 호출 수 */
  permissionDenials: number;
  exitCode: number | null;
  /** JSON 을 못 받았을 때 진단용 stderr 끝부분 */
  stderrTail: string;
}

/** 코딩 에이전트에 허용하는 도구. push·삭제·네트워크 명령은 없음 */
export const ALLOWED_TOOLS = [
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'TodoWrite',
  'Bash(git status*)',
  'Bash(git diff*)',
  'Bash(git log*)',
  'Bash(git add*)',
  'Bash(git commit*)',
  'Bash(npx tsc*)',
  'Bash(node node_modules/typescript/bin/tsc*)',
  'Bash(npx jest*)',
  'Bash(npm run build*)',
  'Bash(npm test*)',
  'Bash(npm run check*)',
  'Bash(npm run settings*)',
  'Bash(npx eslint*)',
  'Bash(npx prettier*)',
  'Bash(npx prisma generate*)',
];

export async function runClaudeCode(opts: {
  cwd: string;
  prompt: string;
  timeoutMs: number;
  bin?: string;
  /** 앞 실행의 sessionId. 있으면 그 대화를 이어서 한다 */
  resume?: string | null;
  onSpawn?: (pid: number | undefined) => void;
}): Promise<ClaudeRunResult> {
  const bin = opts.bin ?? settings.coding.claudeBin;
  const started = Date.now();
  const r = await runProcess({
    bin,
    args: [
      '-p',
      '--output-format',
      'json',
      '--permission-mode',
      'dontAsk',
      '--allowedTools',
      ALLOWED_TOOLS.join(','),
      ...(opts.resume ? ['--resume', opts.resume] : []),
    ],
    cwd: opts.cwd,
    timeoutMs: opts.timeoutMs,
    stdin: opts.prompt,
    env: { CLAUDE_CODE_HEADLESS_BOT: '1' },
    shellOnWindows: true,
    onSpawn: opts.onSpawn,
  });
  const spawnError =
    r.spawnError &&
    `실행 실패 (${bin} 를 찾을 수 없음? CLAUDE_CODE_BIN 확인): ${r.spawnError}`;
  const json = parseLastJson(r.stdout);
  return {
    ok: !!json && !r.timedOut,
    result: toText(json?.result ?? spawnError),
    isError: json ? !!json.is_error : true,
    timedOut: r.timedOut,
    costUsd:
      typeof json?.total_cost_usd === 'number' ? json.total_cost_usd : null,
    turns: typeof json?.num_turns === 'number' ? json.num_turns : null,
    durationMs: Date.now() - started,
    sessionId: typeof json?.session_id === 'string' ? json.session_id : null,
    permissionDenials: asArray(json?.permission_denials).length,
    exitCode: r.code,
    stderrTail: (spawnError ? `${spawnError}\n` : '') + r.stderr.slice(-800),
  };
}

/** --output-format json 은 객체 하나. 앞에 경고 줄이 섞여도 마지막 '{' 줄부터 파싱 */
export function parseLastJson(out: string): Record<string, unknown> | null {
  const parse = (text: string) => {
    const v: unknown = JSON.parse(text);
    return isRecord(v) ? v : null;
  };
  const t = out.trim();
  if (!t) return null;
  try {
    return parse(t);
  } catch {
    const i = t.lastIndexOf('\n{');
    if (i >= 0) {
      try {
        return parse(t.slice(i + 1));
      } catch {
        /* fallthrough */
      }
    }
    return null;
  }
}
