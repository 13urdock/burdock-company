import { execFile } from 'child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
} from 'fs';
import { join, resolve } from 'path';
import { settings } from '../../config/settings';
import { parseJsonLoose } from '../../infra/llm/json-parse';
import { isRecord } from '../../shared/unknown';

/**
 * 코딩 작업용 git worktree. 작업마다 새 브랜치 + 별도 폴더 → main 작업 폴더(봇이 도는 곳)는 안 건드린다.
 * 폴더는 .claude/worktrees/ 아래 (.gitignore·tsconfig exclude 대상).
 */
export interface Worktree {
  branch: string;
  path: string;
  /** 출발점이 된 브랜치. 합칠 곳도 여기다 */
  base: string;
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((res, rej) =>
    execFile(
      'git',
      args,
      { cwd, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) =>
        err
          ? rej(
              new Error(
                `git ${args.join(' ')} 실패: ${(stderr || err.message).trim()}`,
              ),
            )
          : res(stdout),
    ),
  );
}

export function branchName(slug: string, date: string): string {
  return `bot/${date.replace(/-/g, '')}-${slug || 'task'}`;
}

/** 브랜치 이름이 이미 있으면 -2, -3 … 을 붙인다 */
async function freeBranch(repo: string, wanted: string): Promise<string> {
  const existing = new Set(
    (
      await git(repo, [
        'branch',
        '--list',
        `${wanted}*`,
        '--format=%(refname:short)',
      ])
    )
      .split('\n')
      .map((s) => s.trim()),
  );
  if (!existing.has(wanted)) return wanted;
  for (let i = 2; ; i++)
    if (!existing.has(`${wanted}-${i}`)) return `${wanted}-${i}`;
}

/** 새 브랜치의 출발점: CODING_BASE_BRANCH, 비어 있으면 지금 체크아웃된 브랜치 */
export async function resolveBase(repo: string): Promise<string> {
  if (settings.coding.baseBranch) return settings.coding.baseBranch;
  const current = (await git(repo, ['branch', '--show-current'])).trim();
  return current || (await git(repo, ['rev-parse', 'HEAD'])).trim();
}

export function existsAt(
  repo: string,
  ref: string,
  file: string,
): Promise<boolean> {
  return git(repo, ['cat-file', '-e', `${ref}:${file}`]).then(
    () => true,
    () => false,
  );
}

/** 커밋 안 한 변경. 새 브랜치는 커밋에서 시작하므로 여기 있는 것은 빠진다 */
export async function uncommittedFiles(repo: string): Promise<string[]> {
  const out = await git(repo, ['diff', '--name-only', 'HEAD']);
  return out.split('\n').filter(Boolean);
}

/** 검사를 약하게 만들 수 있는 파일. 바뀌었으면 통과해도 완료로 치지 않고 사람이 본다 */
const GATE_FILE =
  /^(scripts\/check\/|eslint[^/]*\.mjs$|tsconfig[^/]*\.json$|\.claude\/settings|\.github\/workflows\/)/;

export async function gateChanges(wt: Worktree): Promise<string[]> {
  const out = await git(wt.path, [
    'diff',
    '--name-status',
    '-M',
    `${wt.base}...HEAD`,
  ]);
  const found: string[] = [];
  let packageChanged = false;
  for (const line of out.split('\n')) {
    const [status, ...paths] = line.split('\t');
    if (paths.some((p) => GATE_FILE.test(p))) found.push(paths.join(' → '));
    else if (status === 'D' && paths[0].endsWith('.spec.ts'))
      found.push(`${paths[0]} 삭제`);
    if (paths.includes('package.json')) packageChanged = true;
  }
  if (packageChanged) {
    const [before, after] = await Promise.all(
      [wt.base, 'HEAD'].map(async (ref) =>
        gateConfig(await git(wt.path, ['show', `${ref}:package.json`])),
      ),
    );
    if (before !== after) found.push('package.json 의 jest·check 설정');
  }
  return found;
}

function gateConfig(packageJson: string): string {
  const p = parseJsonLoose(packageJson);
  if (!isRecord(p)) return '';
  const scripts = isRecord(p.scripts) ? p.scripts : {};
  return JSON.stringify([p.jest, scripts.check]);
}

export async function createWorktree(
  repo: string,
  base: string,
  slug: string,
  date: string,
): Promise<Worktree> {
  const branch = await freeBranch(repo, branchName(slug, date));
  const path = resolve(
    repo,
    '.claude',
    'worktrees',
    branch.replace(/\//g, '-'),
  );
  await git(repo, ['worktree', 'add', '-b', branch, path, base]);

  // 보고서 폴더(.bot/)는 어느 브랜치에서도 커밋되지 않게: 모든 워크트리가 같이 쓰는 info/exclude 에 등록
  const common = resolve(
    repo,
    (await git(repo, ['rev-parse', '--git-common-dir'])).trim(),
  );
  const exclude = join(common, 'info', 'exclude');
  const current = existsSync(exclude) ? readFileSync(exclude, 'utf-8') : '';
  if (!current.split(/\r?\n/).includes('.bot/')) {
    mkdirSync(join(common, 'info'), { recursive: true });
    appendFileSync(
      exclude,
      `${current.endsWith('\n') || !current ? '' : '\n'}.bot/\n`,
    );
  }

  // 워크트리엔 node_modules·생성된 Prisma client 가 없다 (gitignore) → 원본을 junction 으로 연결해 tsc/jest 가 돌게
  for (const dir of ['node_modules', join('generated', 'prisma')]) {
    const src = resolve(repo, dir);
    const dst = resolve(path, dir);
    if (existsSync(src) && !existsSync(dst)) {
      mkdirSync(resolve(dst, '..'), { recursive: true });
      symlinkSync(src, dst, 'junction');
    }
  }
  return { branch, path, base };
}

/** 커밋 안 된 변경이 남았으면 봇이 대신 커밋 (보고서 폴더 .bot 은 gitignore) */
export async function commitLeftovers(
  wt: Worktree,
  title: string,
): Promise<boolean> {
  const status = (await git(wt.path, ['status', '--porcelain'])).trim();
  if (!status) return false;
  await git(wt.path, ['add', '-A']);
  await git(wt.path, [
    '-c',
    'user.name=daily-agent-bot',
    '-c',
    'user.email=daily-agent-bot@users.noreply.github.com',
    'commit',
    '-m',
    `wip: ${title}\n\nCommitted by the coding bot: changes the agent left uncommitted.`,
  ]);
  return true;
}

export async function summarizeBranch(
  wt: Worktree,
): Promise<{ commits: string; diffstat: string }> {
  const commits = (
    await git(wt.path, ['log', '--oneline', `${wt.base}..HEAD`])
  ).trim();
  const diffstat = (
    await git(wt.path, ['diff', '--stat', `${wt.base}...HEAD`])
  ).trim();
  return { commits, diffstat };
}

export function readReport(wt: Worktree, rel: string): string | null {
  const p = resolve(wt.path, rel);
  return existsSync(p) ? readFileSync(p, 'utf-8') : null;
}

/** 명세 작성용: 출발점(base)에 있는 파일 목록. 개인 글(src/blog)은 뺀다 */
export async function listRepoFiles(
  repo: string,
  base: string,
): Promise<string> {
  const out = await git(repo, [
    'ls-tree',
    '-r',
    '--name-only',
    base,
    '--',
    'src',
    'scripts',
    'prisma',
    'docs',
  ]);
  return out
    .split('\n')
    .filter((f) => f && !f.startsWith('src/blog/') && !f.endsWith('.bak'))
    .slice(0, 400)
    .join('\n');
}
