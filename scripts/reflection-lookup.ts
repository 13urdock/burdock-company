/**
 * 회고 조회 스킬 standalone 검증 (Discord·NestJS 없이).
 *
 * 실행 (PowerShell, C:\dev\current\agent):
 *   npx ts-node scripts/reflection-lookup.ts "지난주"            # 기간 해석만 (네트워크 X)
 *   npx ts-node scripts/reflection-lookup.ts "지난주" --notion   # 실제 Notion 조회 + Discord 에 갈 출력 그대로
 *   npx ts-node scripts/reflection-lookup.ts "크리스마스 즈음" --notion   # 규칙이 못 읽으면 LLM 으로
 *
 * 필요한 .env (--notion 일 때): NOTION_REFLECTION_TOKEN, NOTION_DB_DAILY, ANTHROPIC_API_KEY, DATABASE_URL
 */
import 'dotenv/config';
import { getDay } from '../src/core/time/day-boundary';
import type { Channel } from '../src/core/channel/channel.types';
import { parseDateRange, hasNoDateHint, checkRange, parseCategoryFilter } from '../src/shared/reflection/date-range';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { EntriesService } from '../src/shared/entries/entries.service';
import { LlmService } from '../src/infra/llm/llm.service';
import { NotionService } from '../src/infra/notion/notion.service';
import { ReflectionLookupAgent } from '../src/agents/reflection-lookup/reflection-lookup.agent';

async function main() {
  const args = process.argv.slice(2);
  const useNotion = args.includes('--notion');
  const query = args.filter((a) => a !== '--notion').join(' ');
  const day = getDay(new Date());

  console.log(`오늘(5AM 경계): ${day.dateString}  질의: "${query}"`);
  const rule = parseDateRange(query, day.dateString);
  console.log(
    rule
      ? `규칙 해석: ${rule.from} ~ ${rule.to} (${rule.label}) → ${JSON.stringify(checkRange(rule, day.dateString))}`
      : hasNoDateHint(query)
        ? '규칙 해석: 기간 말 없음 → 기본 최근 7일'
        : '규칙 해석: 실패 → 실제 실행에선 LLM 에게 물어봄',
  );
  console.log(`분류 필터: ${parseCategoryFilter(query).join(', ') || '전부'}`);
  if (!useNotion) return;

  // Nest 없이 직접 조립 (DI 가 하는 일을 손으로)

  const agent = new ReflectionLookupAgent(
    new NotionService(),
    new EntriesService(new PrismaService()),
    new LlmService(),
  );
  const channel: Channel = {
    kind: 'oneway',
    id: 'script',
    send: async (t) => console.log(`\n----- 봇 출력 -----\n${t}`),
    ask: async () => ({ status: 'unsupported' }),
  };
  const r = await agent.run({
    userId: 'script',
    input: { args: query },
    channel,
    day,
    now: () => new Date(),
    log: (m) => console.log(`  [log] ${m}`),
  });
  console.log('\nAgentResult:', JSON.stringify(r, null, 2));
}

main().catch((e) => {
  console.error('실패:', e?.message ?? e);
  process.exit(1);
});
