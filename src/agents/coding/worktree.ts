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

/**
 * 코딩 작업용 git worktree. 작업마다 새 브랜치 + 별도 폴더 → main 작업 폴더(봇이 도는 곳)는 안 건드린다.
 * 폴더는 .claude/worktrees/ 아래 (.gitignore·tsconfig exclude 대상).
 */
export interface Worktree {
  branch: string;
  path: string;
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

export async function createWorktree(
  repo: string,
  slug: string,
  date: string,
): Promise<Worktree> {
  const base = settings.coding.baseBranch;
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

/** 명세 작성용: src·scripts·prisma 파일 목록 */
export async function listRepoFiles(repo: string): Promise<string> {
  const out = await git(repo, [
    'ls-files',
    'src',
    'scripts',
    'prisma',
    'docs',
    '--',
    ':!src/blog',
  ]);
  return out
    .split('\n')
    .filter((f) => f && !f.includes('/blog/') && !f.endsWith('.bak'))
    .slice(0, 400)
    .join('\n');
}
