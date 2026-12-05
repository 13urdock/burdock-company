/**
 * 일간 회고 DB 의 템플릿 구조 덤프 (standalone, 읽기 전용) — F-1 1단계
 *
 * 실행 (PowerShell, 워크트리 루트에서):
 *   npx ts-node scripts/notion-template-dump.ts
 *   npx ts-node scripts/notion-template-dump.ts <페이지ID 또는 URL>   # 템플릿 대신 특정 페이지 덤프
 *
 * 하는 일: DB → data source → 템플릿 목록(dataSources.listTemplates) → 각 템플릿 본문 블록을 2단계 깊이까지 출력.
 * 아무것도 쓰지 않는다. 토큰은 출력하지 않는다.
 * ⚠️ 템플릿 id 로 blocks.children.list 가 되는지는 공식 문서에 명시가 없어 불확실. 실패하면
 *    템플릿으로 빈 페이지를 하나 만들고 그 페이지 URL 을 인자로 넘겨줘.
 */
import * as dotenv from 'dotenv';
import { Client } from '@notionhq/client';

dotenv.config();

const notion = new Client({ auth: process.env.NOTION_REFLECTION_TOKEN });

function plain(block: any): string {
  const body = block[block.type];
  return (body?.rich_text ?? []).map((t: any) => t.plain_text).join('');
}

async function dumpBlocks(blockId: string, depth = 0) {
  let cursor: string | undefined;
  do {
    const res: any = await notion.blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 100,
    });
    for (const b of res.results) {
      console.log(`${'  '.repeat(depth + 1)}- [${b.type}] ${plain(b)}`);
      if (b.has_children && depth < 1) await dumpBlocks(b.id, depth + 1);
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
}

function idFromArg(arg: string): string {
  const m = arg.replace(/-/g, '').match(/[0-9a-f]{32}/i);
  return m ? m[0] : arg;
}

async function main() {
  const arg = process.argv[2];
  if (arg) {
    console.log(`# 페이지 덤프: ${idFromArg(arg)}`);
    await dumpBlocks(idFromArg(arg));
    return;
  }

  const dbId = process.env.NOTION_DB_DAILY;
  if (!dbId) throw new Error('NOTION_DB_DAILY 가 .env 에 없음');
  const db: any = await notion.databases.retrieve({ database_id: dbId });
  const dsId = db.data_sources?.[0]?.id;
  if (!dsId) throw new Error('data source 없음 (링크된 뷰 ID 인지 확인)');

  const res: any = await notion.dataSources.listTemplates({
    data_source_id: dsId,
  });
  console.log(`템플릿 ${res.templates.length}개`);
  for (const t of res.templates) {
    console.log(`\n# 템플릿 "${t.name}" ${t.is_default ? '(기본)' : ''}  id=${t.id}`);
    try {
      await dumpBlocks(t.id);
    } catch (e: any) {
      console.log(`  (본문 읽기 실패: ${e?.code ?? ''} ${e?.message ?? e})`);
    }
  }
}

main().catch((e) => {
  console.error('실패:', e?.code ?? '', e?.message ?? e);
  process.exit(1);
});
