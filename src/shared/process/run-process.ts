import { spawn } from 'child_process';
import { childEnv } from '../../config/settings';

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** 실행 자체를 못 했을 때 (파일이 없음 등) */
  spawnError: string | null;
}

/**
 * 프로그램 하나를 끝까지 돌리고 출력을 모은다. 던지지 않는다.
 * 봇의 설정과 비밀 값은 넘기지 않는다 (childEnv).
 */
export function runProcess(o: {
  bin: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  stdin?: string;
  env?: Record<string, string>;
  /** Windows 의 .cmd 는 shell 로만 실행된다. 인자에는 사용자 글을 넣지 않는다 (글은 stdin 이나 파일로) */
  shellOnWindows?: boolean;
  onSpawn?: (pid: number | undefined) => void;
  /** 지금까지의 stdout. true 를 돌려주면 바로 끝낸다 */
  stopWhen?: (stdout: string) => boolean;
}): Promise<ProcessResult> {
  const shell = !!o.shellOnWindows && process.platform === 'win32';
  return new Promise((resolve) => {
    const child = spawn(
      shell ? `"${o.bin}"` : o.bin,
      shell ? o.args.map((a) => `"${a}"`) : o.args,
      { cwd: o.cwd, shell, windowsHide: true, env: childEnv(o.env) },
    );
    o.onSpawn?.(child.pid);

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let stopped = false;
    // 조각 경계에서 한글이 잘려 깨지지 않게 스트림이 글자 단위로 이어 붙이게 한다
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d;
      if (!stopped && o.stopWhen?.(stdout)) {
        stopped = true;
        killTree(child.pid);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, o.timeoutMs);
    const finish = (code: number | null, spawnError: string | null) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, spawnError });
    };
    child.on('error', (e) => finish(null, e.message));
    child.on('close', (code) => finish(code, null));

    // 다 읽기 전에 끝난 프로그램에 쓰면 EPIPE 가 난다. 결과는 종료 코드로 안다
    child.stdin.on('error', () => undefined);
    child.stdin.end(o.stdin ?? '');
  });
}

export function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
    }).on('error', () => {});
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* 이미 종료 */
    }
  }
}
