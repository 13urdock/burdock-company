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
import { ROUTES } from '../src/core/router/route-table';

dotenv.config();

const SAMPLES = [
  '오늘 회고 정리해줘',
  '오늘 팀 회의에서 발표 잘 끝냈다. 준비한 만큼 나왔음',
  '어제 회고 다시 정리해줄 수 있어?',
  'Discord 봇에 주간 회고 기능 만들어줘',
  'ESP32 토양 습도 센서 종류 좀 조사해줘',
  '안녕! 오늘 날씨 어때?',
  'BullMQ 랑 Redis 가 뭔지 알려줘',
  '그거 해줘',
];

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--prompt') {
    console.log(buildRouterSystemPrompt());
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('ANTHROPIC_API_KEY 가 .env 에 없음');
    process.exit(1);
  }
  const classifier = new IntentClassifier(new LlmService());
  const inputs = args.length ? [args.join(' ')] : SAMPLES;

  for (const text of inputs) {
    try {
      const c = await classifier.classify(text);
      const route = ROUTES[c.intent];
      const action =
        route.kind === 'agent' && !c.supported ? 'gap(봇은 있지만 미지원)' : route.kind;
      console.log(`\n▶ ${text}`);
      console.log(`  intent=${c.intent} supported=${c.supported} → ${action}`);
      console.log(`  summary: ${c.summary}`);
      if (c.reply) console.log(`  reply: ${c.reply}`);
    } catch (e: any) {
      console.log(`\n▶ ${text}\n  ✗ 분류 실패 (라우터는 이 메시지를 건너뜀): ${e?.message ?? e}`);
    }
  }
}

main();
