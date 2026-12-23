/**
 * Notion 리서치 DB 를 한 번 만든다 (리서치 스킬 저장용).
 *
 * 준비: Notion 에서 DB 를 넣을 페이지를 하나 정하고, 그 페이지에 통합(NOTION_REFLECTION_TOKEN 의 integration)을 연결
 *       (페이지 오른쪽 위 ··· → 연결 → 통합 선택). 페이지 URL 끝의 32자리가 page id.
 * 실행 (PowerShell, C:\dev\current\agent):
 *   npx ts-node scripts/notion-setup-research-db.ts <page id>
 * 출력된 id 를 .env 에 NOTION_DB_RESEARCH=<id> 로 넣고 봇 재시작.
 */
import 'dotenv/config';
import { Client } from '@notionhq/client';
import { RESEARCH } from '../src/infra/notion/notion.map';

async function main() {
  const pageId = process.argv[2];
  if (!pageId) throw new Error('부모 페이지 id 를 인자로 줘');
  if (process.env.NOTION_DB_RESEARCH) {
    console.log('NOTION_DB_RESEARCH 가 이미 .env 에 있어. 새로 만들려면 그 줄을 지우고 다시 실행해.');
    return;
  }
  const notion = new Client({ auth: process.env.NOTION_REFLECTION_TOKEN });
  const db: any = await notion.databases.create({
    parent: { type: 'page_id', page_id: pageId },
    title: [{ type: 'text', text: { content: '리서치' } }],
    initial_data_source: {
      properties: {
        [RESEARCH.title]: { title: {} },
        [RESEARCH.date]: { date: {} },
        [RESEARCH.question]: { rich_text: {} },
      },
    },
  } as any);
  console.log(`만들었어. .env 에 추가:\nNOTION_DB_RESEARCH=${db.id}`);
}

main().catch((e) => {
  console.error('실패:', e?.message ?? e);
  process.exit(1);
});
