/**
 * 게이트: "다 됐다"를 말이 아니라 종료 코드로 정한다.
 *
 *   npm run check          검사 6개를 돌리고 표를 출력. 하나라도 실패하면 종료 코드 1
 *   node scripts/check/run.mjs --hook
 *                          Claude Code Stop 훅용. 마지막 통과 뒤로 코드가 그대로면 건너뛰고,
 *                          실패하면 종료 코드 2 (= Claude 가 끝내지 못하고 오류를 돌려받음)
 *
 * dist/ 는 건드리지 않는다 (봇이 거기서 돌고 있을 수 있음). 빌드 결과는 .check/ 에 만든다.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const hook = process.argv.includes('--hook');
const out = join(root, '.check');
const passFile = join(out, 'last-pass');
const bin = (p) => join(root, 'node_modules', p);

const WATCHED = [
  'src', 'scripts', 'prisma', 'package.json', 'package-lock.json',
  'tsconfig.json', 'tsconfig.build.json', 'eslint.config.mjs', 'eslint.guard.config.mjs', '.env.example',
];

/** 검사 대상 파일 전체의 지문. 한 글자라도 바뀌면 달라진다 */
function fingerprint() {
  const h = createHash('sha256');
  const visit = (rel) => {
    const abs = join(root, rel);
    if (!existsSync(abs)) return;
    if (statSync(abs).isDirectory()) {
      if (rel === 'src/blog') return; // 개인 글. 코드가 아님
      for (const n of readdirSync(abs).sort()) visit(`${rel}/${n}`);
    } else h.update(rel).update('\0').update(readFileSync(abs)).update('\0');
  };
  WATCHED.forEach(visit);
  return h.digest('hex');
}

/** npx 대신 node 로 직접 실행 → Windows 에서도 셸·따옴표 문제가 없다 */
function step(name, args) {
  const started = Date.now();
  return new Promise((res) => {
    const child = spawn(process.execPath, args, { cwd: root, windowsHide: true });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const done = (ok) => res({ name, ok, output: output.trim(), sec: (Date.now() - started) / 1000 });
    child.on('error', (e) => {
      output += e.message;
      done(false);
    });
    child.on('close', (code) => done(code === 0));
  });
}

async function buildThenBoot() {
  const build = await step('빌드', [
    bin('typescript/bin/tsc'), '-p', 'tsconfig.build.json', '--outDir', '.check/dist', '--incremental', 'false',
  ]);
  if (!build.ok) return [build, { name: '부팅', ok: false, output: '빌드가 실패해서 못 돌림', sec: 0 }];
  return [build, await step('부팅', ['scripts/check/boot.cjs', '.check/dist'])];
}

if (!existsSync(bin('typescript/bin/tsc'))) {
  console.error('node_modules 가 없음. 먼저: npm ci && npx prisma generate');
  process.exit(hook ? 0 : 1); // 설치 전 폴더에서 훅이 세션을 붙잡지 않게
}

mkdirSync(out, { recursive: true });
const before = fingerprint();
if (hook && existsSync(passFile) && readFileSync(passFile, 'utf-8') === before) process.exit(0);

const results = (
  await Promise.all([
    step('타입', [bin('typescript/bin/tsc'), '--noEmit', '--incremental', 'false']).then((r) => [r]),
    step('금지 규칙', [bin('eslint/bin/eslint.js'), '-c', 'eslint.guard.config.mjs', '--max-warnings', '0', 'src']).then((r) => [r]),
    step('린트', [bin('eslint/bin/eslint.js'), '-c', 'eslint.config.mjs', '--max-warnings', '0', 'src']).then((r) => [r]),
    step('테스트', [bin('jest/bin/jest.js')]).then((r) => [r]),
    buildThenBoot(),
  ])
).flat();

const failed = results.filter((r) => !r.ok);
const lines = [
  ...failed.map((r) => `\n--- ${r.name} 실패 ---\n${r.output.slice(-6000)}`),
  '',
  ...results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.sec.toFixed(1)}s)`),
  failed.length ? `\n결과: 실패 ${failed.length}개` : '\n결과: 모두 통과',
];
// 훅은 stderr 만 Claude 에게 전달된다
(hook ? console.error : console.log)(lines.join('\n'));

// 검사 도중 파일이 바뀌었으면 통과로 기록하지 않는다
if (!failed.length && fingerprint() === before) writeFileSync(passFile, before);
process.exitCode = failed.length ? (hook ? 2 : 1) : 0;
