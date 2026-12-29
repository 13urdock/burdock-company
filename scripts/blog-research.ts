/**
 * 블로그 자료 찾기 단계만 따로 돌린다 (Discord 없이). 파일이나 Notion 에는 아무것도 쓰지 않는다.
 *
 * 실행 (PowerShell, 저장소 루트에서):
 *   npx ts-node scripts/blog-research.ts "경제"            # 지금 봇과 같은 설정
 *   npx ts-node scripts/blog-research.ts "경제" --filter   # e385c78 까지의 설정 (비교용)
 *
 * 한 번에 웹 검색을 settings.blog.maxSearches 번까지 한다. CLAUDE_BILLING=subscription 이면 구독 한도, 아니면 API 로 과금된다.
 * 필요한 .env: ANTHROPIC_API_KEY (값은 출력하지 않음)
 */
import { buildFactPrompt } from '../src/agents/blog/writer.prompt';
import { settings } from '../src/config/settings';
import { LlmService } from '../src/infra/llm/llm.service';
import {
  describeSearch,
  extractResearch,
  webSearchTool,
} from '../src/infra/llm/web-sources';

async function main() {
  const args = process.argv.slice(2);
  const filter = args.includes('--filter');
  const topic = args.filter((a) => a !== '--filter').join(' ') || '경제';
  const tool = webSearchTool(settings.blog.maxSearches);
  if (filter) delete tool.allowed_callers;

  const llm = new LlmService();
  console.log(
    `주제 "${topic}", 모델 ${llm.modelId}, filter=${filter}, 과금=${settings.llm.billing}`,
  );
  const started = Date.now();
  const today = new Date().toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Seoul',
  });
  const res = await llm.withServerTools(
    buildFactPrompt(today),
    `<주제>\n${topic}\n</주제>`,
    [tool],
    settings.blog.researchMaxTokens,
    settings.research.maxResumes,
  );
  const ex = extractResearch(res.content);
  const count: Record<string, number> = {};
  for (const b of res.content) {
    const caller =
      'caller' in b && b.caller ? ` (caller ${b.caller.type})` : '';
    const cited = b.type === 'text' && b.citations?.length ? ' + citation' : '';
    const key = b.type + caller + cited;
    count[key] = (count[key] ?? 0) + 1;
  }
  console.log(`${Math.round((Date.now() - started) / 1000)}초`);
  console.log(describeSearch(ex, res.usage.searches, res.stopReason));
  console.log(`토큰 입력 ${res.usage.input} / 출력 ${res.usage.output}`);
  console.log('응답 블록:', count);
  console.log(`\n${ex.summary.slice(0, 1500)}\n`);
  for (const s of ex.sources) console.log(`[${s.n}] ${s.title} ${s.url}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
