import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { childEnv, settings } from '../../config/settings';
import { agentContext } from '../../core/agent/agent-context';
import { ActiveConversationService } from '../../core/state/active-conversation.service';
import type { LlmService } from '../../infra/llm/llm.service';
import { CodingAgent } from './coding.agent';

/**
 * 진짜 git 저장소 + 가짜 claude + 가짜 검사로 전체 흐름을 돌린다.
 * 가짜 claude 는 실행할 때마다 steps/<n>.js 를 하나씩 실행하고, 가짜 검사는 answer.txt 가 good 이면 통과한다.
 */
const FAKE_CLAUDE = `
const fs = require('fs'), path = require('path');
const root = __dirname;
const n = fs.readdirSync(root).filter((f) => f.startsWith('call-')).length + 1;
fs.writeFileSync(path.join(root, 'call-' + n), JSON.stringify({
  args: process.argv.slice(2), prompt: fs.readFileSync(0, 'utf8'), env: process.env,
}));
const step = path.join(root, 'step-' + n + '.js');
if (fs.existsSync(step)) require(step);
console.log(JSON.stringify({ result: '다 했고 검사도 통과했다', is_error: false, session_id: 's1', num_turns: 2 }));
`;
const CHECK = `
const ok = require('fs').readFileSync('answer.txt', 'utf8') === 'good';
console.log((ok ? 'PASS' : 'FAIL') + '  테스트 (0.1s)');
process.exitCode = ok ? 0 : 1;
`;
const write = (file: string, text: string) =>
  `require('fs').writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(text)});`;

const SPEC = {
  title: '답 고치기',
  slug: 'fix-answer',
  goal: 'g',
  changes: ['c'],
  acceptance: ['a'],
};

let dir: string;
let repo: string;
const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { cwd: repo, encoding: 'utf8' },
  );

function setup(steps: string[], opts: { check?: boolean } = {}) {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coding-')));
  repo = path.join(dir, 'repo');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(repo, 'scripts', 'check'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'));
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude.js'), FAKE_CLAUDE);
  steps.forEach((s, i) =>
    fs.writeFileSync(path.join(bin, `step-${i + 1}.js`), s),
  );
  const win = process.platform === 'win32';
  const claude = path.join(bin, win ? 'claude.cmd' : 'claude');
  fs.writeFileSync(
    claude,
    win
      ? `@"${process.execPath}" "%~dp0claude.js" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${bin}/claude.js" "$@"\n`,
    { mode: 0o755 },
  );

  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/worktrees/\n');
  fs.writeFileSync(path.join(repo, 'answer.txt'), 'old');
  fs.writeFileSync(path.join(repo, 'src', 'a.spec.ts'), '// test');
  git('add', '-A');
  git('commit', '-qm', 'old main');
  git('switch', '-qc', 'feat/now');
  fs.writeFileSync(path.join(repo, 'src', 'only-here.ts'), '// new');
  // run.mjs 는 ESM 이라 require 를 못 쓴다 → 내용은 cjs 로 두고 불러온다
  if (opts.check !== false) {
    fs.writeFileSync(path.join(repo, 'scripts', 'check', 'fake.cjs'), CHECK);
    fs.writeFileSync(
      path.join(repo, 'scripts', 'check', 'run.mjs'),
      `import './fake.cjs';\n`,
    );
  }
  git('add', '-A');
  git('commit', '-qm', 'now');

  jest.spyOn(process, 'cwd').mockReturnValue(repo);
  jest.replaceProperty(settings.coding, 'claudeBin', claude);
  jest.replaceProperty(process, 'env', {
    ...childEnv(),
    ANTHROPIC_API_KEY: 'bot-key',
    DISCORD_BOT_TOKEN: 'bot-token',
    CLAUDE_CODE_OAUTH_TOKEN: 'login',
  });

  const asked: string[] = [];
  const llm = {
    completeJson: (_s: string, user: string, v: (x: unknown) => unknown) => {
      asked.push(user);
      return Promise.resolve(v(SPEC));
    },
  };
  const sent: string[] = [];
  const agent = new CodingAgent(
    llm as unknown as LlmService,
    new ActiveConversationService(),
  );
  Logger.overrideLogger(false);
  const ctx = agentContext(agent, new Logger('t'), {
    userId: 'u',
    input: { args: '답을 고쳐줘' },
    channel: {
      kind: 'interactive',
      id: 'dev',
      send: (t) => {
        sent.push(t);
        return Promise.resolve();
      },
      ask: () => Promise.resolve({ status: 'answered', value: '승인' }),
    },
  });
  const calls = () =>
    fs
      .readdirSync(bin)
      .filter((f) => f.startsWith('call-'))
      .sort()
      .map((f) => fs.readFileSync(path.join(bin, f), 'utf8'));
  return { run: () => agent.run(ctx), sent, asked, calls };
}

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('CodingAgent', () => {
  it('지금 브랜치에서 시작하고, 직접 돌린 검사가 통과해야 완료다', async () => {
    const t = setup([write('answer.txt', 'good')]);
    const r = await t.run();
    expect(r).toMatchObject({
      ok: true,
      data: { base: 'feat/now', fixRounds: 0, check: 'PASS  테스트 (0.1s)' },
    });
    expect(t.asked[0]).toContain('src/only-here.ts');
    const report = t.sent.join('\n');
    expect(report).toContain('git switch feat/now');
    expect(report).not.toContain('git switch main');
    expect(git('show', `${r.data?.branch}:src/only-here.ts`)).toBe('// new');
  }, 30_000);

  it('claude 에게 봇의 키를 넘기지 않는다', async () => {
    const t = setup([write('answer.txt', 'good')]);
    await t.run();
    expect(t.calls()[0]).not.toContain('bot-key');
    expect(t.calls()[0]).not.toContain('bot-token');
    expect(t.calls()[0]).toContain('"CLAUDE_CODE_OAUTH_TOKEN":"login"');
  }, 30_000);

  it('통과했다고 말해도 검사가 실패하면 오류를 돌려주고 같은 대화로 다시 시킨다', async () => {
    const t = setup([write('answer.txt', 'bad'), write('answer.txt', 'good')]);
    const r = await t.run();
    expect(r).toMatchObject({ ok: true, data: { fixRounds: 1, turns: 4 } });
    const second = t.calls()[1];
    expect(second).toContain('"--resume","s1"');
    expect(second).toContain('FAIL  테스트');
  }, 30_000);

  it('끝까지 실패하면 완료라고 하지 않고 머지 명령도 주지 않는다', async () => {
    const t = setup([write('answer.txt', 'bad')]);
    const r = await t.run();
    expect(r.ok).toBe(false);
    expect(t.calls()).toHaveLength(1 + settings.coding.maxFixRounds);
    const report = t.sent[t.sent.length - 1];
    expect(report).toContain('완료 아님');
    expect(report).not.toContain('git merge');
  }, 30_000);

  it('검사 규칙을 바꾸거나 테스트를 지워서 통과하면 완료가 아니다', async () => {
    const t = setup([
      `${write('answer.txt', 'bad')}${write('scripts/check/fake.cjs', '')}require('fs').rmSync('src/a.spec.ts');`,
    ]);
    const r = await t.run();
    expect(r.ok).toBe(false);
    expect(r.error).toContain('scripts/check/fake.cjs');
    expect(r.error).toContain('src/a.spec.ts 삭제');
  }, 30_000);

  it('바뀐 코드가 없으면 완료가 아니다', async () => {
    const t = setup([]);
    git('switch', '-q', 'feat/now');
    fs.writeFileSync(path.join(repo, 'answer.txt'), 'good');
    git('commit', '-qam', 'already good');
    expect(await t.run()).toMatchObject({
      ok: false,
      error: '바뀐 코드가 없어',
    });
  }, 30_000);

  it('검사가 없는 브랜치에서는 시작하지 않는다', async () => {
    const t = setup([], { check: false });
    expect((await t.run()).ok).toBe(false);
    expect(t.asked).toHaveLength(0);
    expect(t.calls()).toHaveLength(0);
  }, 30_000);
});
