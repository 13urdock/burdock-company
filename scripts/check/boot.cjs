/**
 * 부팅 검사: 빌드한 앱을 Discord 로그인 없이 조립만 해 본다.
 *
 * tsc·jest·build 가 다 통과해도 앱이 안 켜질 수 있다. 실제로 있었던 두 경우를 잡는다:
 *  - 봇 파일은 만들었는데 등록(AGENT_PLUGINS / @Module providers)을 빼먹음
 *  - Prisma 가 .ts import 로 생성돼서 빌드 결과가 실행되지 않음 (2026-12-09)
 *
 * Nest 의 compile() 은 의존성 조립까지만 하고 onModuleInit(= Discord 로그인, 감시자 시작)은 부르지 않는다.
 */
const { existsSync, readdirSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '../..');
const dist = resolve(root, process.argv[2] ?? 'dist', 'src');

// 진짜 키·DB 를 쓰지 않게 먼저 가짜 값을 넣는다 (.env 는 이미 있는 값을 덮어쓰지 않는다)
for (const k of ['DISCORD_BOT_TOKEN', 'ANTHROPIC_API_KEY', 'NOTION_REFLECTION_TOKEN']) process.env[k] = 'boot-check';
process.env.DATABASE_URL = 'file::memory:';

async function main() {
  require('reflect-metadata');
  const { Test } = require('@nestjs/testing');
  const { AppModule } = require(join(dist, 'app.module'));
  const { AgentRegistry } = require(join(dist, 'core/agent/agent.registry'));

  const app = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const ids = app.get(AgentRegistry, { strict: false }).all().map((a) => a.id);

  const agentsDir = join(root, 'src/agents');
  const dead = readdirSync(agentsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(agentsDir, d.name, `${d.name}.agent.ts`)))
    .map((d) => d.name)
    .filter((name) => !ids.includes(name));
  if (dead.length)
    throw new Error(
      `등록 안 된 봇: ${dead.join(', ')}\n→ src/agents/index.ts 의 AGENT_PLUGINS 에 { module, agent } 를 추가. ` +
        '폴더 이름과 agent.id 는 같아야 한다.',
    );
  console.log(`봇 ${ids.length}개 등록됨: ${ids.join(', ')}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`앱이 켜지지 않음: ${e?.message ?? e}`);
    process.exit(1);
  },
);
