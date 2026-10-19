/**
 * Notion DB 스키마 확인용 standalone 스크립트 (읽기 전용)
 *
 * 목적: NotionService를 짜기 전에, 실제 Notion DB의 property 이름/타입을
 *       정확히 확인한다. 토큰 권한 · DB ID · 통합 연결 여부까지 한 번에 검증됨.
 *
 * 실행 (PowerShell, 프로젝트 루트에서):
 *   npx ts-node scripts/notion-inspect.ts
 *
 * 주의: 이 스크립트는 아무것도 쓰지 않음. databases.retrieve 만 호출함.
 */
import * as dotenv from 'dotenv';
import { Client } from '@notionhq/client';

dotenv.config();

const token = process.env.NOTION_REFLECTION_TOKEN;
if (!token) {
  console.error('X NOTION_REFLECTION_TOKEN 이 .env 에 없음');
  process.exit(1);
}

const notion = new Client({ auth: token });

// 확인할 DB 목록: [라벨, .env 키]
const targets: [string, string][] = [
  ['일간(DAILY)', 'NOTION_DB_DAILY'],
  ['주간(WEEKLY)', 'NOTION_DB_WEEKLY'],
  ['월간(MONTHLY)', 'NOTION_DB_MONTHLY'],
];

async function inspect(label: string, envKey: string) {
  const dbId = process.env[envKey];
  console.log('\n============================================');
  console.log(`# ${label}   (env: ${envKey})`);
  console.log('============================================');

  if (!dbId) {
    console.log(`  (건너뜀) ${envKey} 가 .env 에 없음`);
    return;
  }

  try {
    const db: any = await notion.databases.retrieve({ database_id: dbId });
    const title = (db.title?.[0]?.plain_text ?? '(제목없음)') as string;
    console.log(`  DB 제목: ${title}`);
    console.log(`  properties:`);

    for (const [name, prop] of Object.entries<any>(db.properties)) {
      let extra = '';
      if (prop.type === 'select') {
        const opts = prop.select.options.map((o: any) => o.name);
        extra = `  options: [${opts.join(', ')}]`;
      } else if (prop.type === 'multi_select') {
        const opts = prop.multi_select.options.map((o: any) => o.name);
        extra = `  options: [${opts.join(', ')}]`;
      }
      // title 타입인지 표시 (Notion DB 는 title property 가 정확히 1개)
      const isTitle = prop.type === 'title' ? '  <-- TITLE property' : '';
      console.log(`    - "${name}"  :  ${prop.type}${isTitle}${extra}`);
    }
  } catch (e: any) {
    console.log(`  X 실패: ${e.code ?? ''} ${e.message ?? e}`);
    console.log(`    (object_not_found 이면: 통합이 이 DB에 연결 안 됐거나 DB ID 오류)`);
  }
}

(async () => {
  for (const [label, key] of targets) {
    await inspect(label, key);
  }
  console.log('\n완료. 위 property 이름들을 그대로 알려주면 NotionService 를 짜줄게.');
})();
