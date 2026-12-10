/**
 * CORE-ROUTER 의도 분류 standalone 검증 (Discord·NestJS 없이 LLM 분류만)
 *
 * 실행 (PowerShell, 워크트리 루트에서):
 *   npx ts-node scripts/router-classify.ts                 # 샘플 문장 8개 분류
 *   npx ts-node scripts/router-classify.ts "어제 회고 다시 해줘"   # 문장 하나만
 *   npx ts-node scripts/router-classify.ts --prompt        # 시스템 프롬프트만 출력 (API 호출 없음)
 *
 * 필요한 .env: ANTHROPIC_API_KEY (값은 출력하지 않음)
 */
import * as dotenv from 'dotenv';
import { LlmService } from '../src/infra/llm/llm.service';
import { IntentClassifier } from '../src/core/router/intent-classifier';
import { buildRouterSystemPrompt } from '../src/core/router/router.prompt';
import { buildRoutes } from '../src/core/router/route-table';
import { AgentRegistry } from '../src/core/agent/agent.registry';
import { Agent } from '../src/core/agent/agent.types';
import { REFLECTION_ROUTE } from '../src/agents/reflection/reflection.agent';
import { REFLECTION_LOOKUP_ROUTE } from '../src/agents/reflection-lookup/reflection-lookup.agent';
import { REFLECTION_EDIT_ROUTE } from '../src/agents/reflection-edit/reflection-edit.agent';
import { REFLECTION_DELETE_ROUTE } from '../src/agents/reflection-delete/reflection-delete.agent';
import { RESEARCH_ROUTE } from '../src/agents/research/research.agent';
import { CODING_ROUTE } from '../src/agents/coding/coding.agent';
import { LEARNING_ROUTE } from '../src/agents/learning/learning.agent';

dotenv.config();

/**
 * 실제 봇 대신 route 선언만 가진 가짜 봇 (분류만 보려는 것이라 실행은 안 함).
 * 새 스킬을 만들면 그 스킬의 *_ROUTE 를 여기 추가해서 분류를 먼저 확인한다.
 */
const fake = (id: string, route: Agent['route']): Agent => ({
  id,
  name: id,
  triggers: [],
  route,
  run: async () => ({ ok: true, summary: '' }),
});
const registry = new AgentRegistry([
  fake('reflection', REFLECTION_ROUTE),
  fake('reflection-lookup', REFLECTION_LOOKUP_ROUTE),
  fake('reflection-edit', REFLECTION_EDIT_ROUTE),
  fake('reflection-delete', REFLECTION_DELETE_ROUTE),
  fake('research', RESEARCH_ROUTE),
  fake('coding', CODING_ROUTE),
  fake('learning', LEARNING_ROUTE),
]);
const ROUTES = buildRoutes(registry.all());

const SAMPLES = [
  '오늘 회고 정리해줘',
  '오늘 팀 회의에서 발표 잘 끝냈다. 준비한 만큼 나왔음',
  '어제 회고 다시 정리해줄 수 있어?',
  'Discord 봇에 주간 회고 기능 만들어줘',
  '지난주 회고 보여줘',
  '12월 1일에 뭐 배웠다고 했지?',
  '어제 회고 2번 지워줘',
  '어제 회고 제목 좀 고치고 싶어',
  '오늘 한 거 학습 채널에 설명해줘',
  'ESP32 토양 습도 센서 종류 좀 조사해줘',
  '안녕! 오늘 날씨 어때?',
  'BullMQ 랑 Redis 가 뭔지 알려줘',
  '그거 해줘',
];

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--prompt') {
    console.log(buildRouterSystemPrompt(ROUTES));
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('ANTHROPIC_API_KEY 가 .env 에 없음');
    process.exit(1);
  }
  const classifier = new IntentClassifier(new LlmService(), registry);
  const inputs = args.length ? [args.join(' ')] : SAMPLES;

  for (const text of inputs) {
    try {
      const c = await classifier.classify(text);
      const route = ROUTES[c.intent];
      const action =
        route.kind === 'agent' && !c.supported
          ? 'gap(봇은 있지만 미지원)'
          : route.kind;
      console.log(`\n▶ ${text}`);
      console.log(`  intent=${c.intent} supported=${c.supported} → ${action}`);
      console.log(`  summary: ${c.summary}`);
    } catch (e: any) {
      console.log(
        `\n▶ ${text}\n  ✗ 분류 실패 (라우터는 이 메시지를 건너뜀): ${e?.message ?? e}`,
      );
    }
  }
}

main();
