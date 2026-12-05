/**
 * 1회용 수리 스크립트: "하루 1페이지"(옛 구조)로 저장된 일간 회고 페이지를
 * "항목 1개 = 페이지 1개"(2026-12-06 결정) 구조로 쪼갠다.
 *
 * 실행 (PowerShell, 프로젝트 루트):
 *   npx ts-node scripts/notion-split-daily.ts 2026-12-05            # DRY RUN: 파싱 결과만 출력
 *   npx ts-node scripts/notion-split-daily.ts 2026-12-05 --apply    # 항목별 페이지 생성 + 원본 휴지통
 *   (선택) --titles "제목1|제목2|제목3"  → 항목 순서대로 제목 지정. 없으면 본문 앞 30자.
 *
 * 옛 본문 구조 (notion.map.ts 의 예전 buildDailyBlocks):
 *   [divider, heading_3 "추가 (HH:mm)"]  ← 같은 날 이어쓰기분 표시 (건너뜀)
 *   heading_3 분류 라벨(배운 것/문제/잘한 것) → paragraph 내용(+ "  #태그")
 *   → [굵게 "해결 / 상황" + paragraph] → [굵게 "액션" + paragraph], 항목 사이 divider
 */
import * as dotenv from 'dotenv';
import { Client } from '@notionhq/client';
import {
  DAILY,
  DAILY_TEMPLATE,
  DailySectionItem,
  NOTION_DBS,
  buildItemBlocks,
} from '../src/infra/notion/notion.map';

dotenv.config();

const args = process.argv.slice(2);
const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
const apply = args.includes('--apply');
const titlesArg = args[args.indexOf('--titles') + 1];
const titles =
  args.includes('--titles') && titlesArg ? titlesArg.split('|').map((t) => t.trim()) : [];

if (!date) {
  console.error('사용법: npx ts-node scripts/notion-split-daily.ts YYYY-MM-DD [--apply] [--titles "a|b"]');
  process.exit(1);
}
const token = process.env.NOTION_REFLECTION_TOKEN;
const databaseId = process.env.NOTION_DB_DAILY;
if (!token || !databaseId) {
  console.error('X NOTION_REFLECTION_TOKEN / NOTION_DB_DAILY 가 .env 에 없음');
  process.exit(1);
}

const notion = new Client({ auth: token });

/** 라벨(배운 것) → category(learned) */
const LABEL_TO_CATEGORY = Object.fromEntries(
  Object.entries(DAILY_TEMPLATE.labels).map(([cat, label]) => [label, cat]),
);

const plain = (rt: any[] = []) => rt.map((t) => t.plain_text).join('');
const isBold = (rt: any[] = []) => rt.length > 0 && rt.every((t) => t.annotations?.bold);

async function listChildren(blockId: string): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res: any = await notion.blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 100,
    });
    out.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

/** 블록 목록 → 항목들. 모르는 블록이 나오면 warnings 에 남긴다 (apply 차단 근거). */
function parse(blocks: any[]) {
  const items: DailySectionItem[] = [];
  const warnings: string[] = [];
  let cur: DailySectionItem | null = null;
  let mode: 'text' | 'situation' | 'action' = 'text';

  for (const b of blocks) {
    if (b.type === 'divider') continue;
    if (b.type === 'heading_3') {
      const t = plain(b.heading_3.rich_text).trim();
      if (/^추가 \(\d{1,2}:\d{2}\)$/.test(t)) continue;
      const category = LABEL_TO_CATEGORY[t];
      if (!category) {
        warnings.push(`모르는 heading_3: "${t}"`);
        continue;
      }
      cur = { category, text: '', tags: [], situation: '', action: '' };
      items.push(cur);
      mode = 'text';
      continue;
    }
    if (b.type === 'paragraph') {
      const rt = b.paragraph.rich_text;
      const t = plain(rt).trim();
      if (!t) continue;
      if (!cur) {
        warnings.push(`라벨 앞에 나온 문단: "${t.slice(0, 40)}"`);
        continue;
      }
      if (isBold(rt) && t === DAILY_TEMPLATE.situation) {
        mode = 'situation';
        continue;
      }
      if (isBold(rt) && t === DAILY_TEMPLATE.action) {
        mode = 'action';
        continue;
      }
      if (mode === 'text') {
        // "내용  #태그1 #태그2" → 내용 / 태그
        const m = t.match(/^(.*?)\s{2}((?:#\S+\s*)+)$/);
        const text = m ? m[1].trim() : t;
        const tags = m ? m[2].split('#').map((x) => x.trim()).filter(Boolean) : [];
        cur.text = cur.text ? `${cur.text}\n${text}` : text;
        cur.tags.push(...tags);
      } else {
        cur[mode] = cur[mode] ? `${cur[mode]}\n${t}` : t;
      }
      continue;
    }
    warnings.push(`처리 안 하는 블록 타입: ${b.type}`);
  }
  return { items, warnings };
}

async function main() {
  const db: any = await notion.databases.retrieve({ database_id: databaseId! });
  const dataSourceId: string | undefined = db.data_sources?.[0]?.id;
  if (!dataSourceId) throw new Error('data source 를 못 찾음 (원본 DB id 인지 확인)');

  const res: any = await notion.dataSources.query({
    data_source_id: dataSourceId,
    filter: { property: DAILY.date, date: { equals: date } } as any,
  });
  const pages: any[] = res.results;
  console.log(`날짜 ${date} 페이지 ${pages.length}개`);

  const plan: { pageId: string; items: DailySectionItem[] }[] = [];
  let blocked = false;
  for (const page of pages) {
    const title = plain(page.properties?.[DAILY.title]?.title);
    const blocks = await listChildren(page.id);
    const { items, warnings } = parse(blocks);
    console.log(`\n=== 페이지 ${page.id}  제목: ${title}  (블록 ${blocks.length}개 → 항목 ${items.length}개)`);
    items.forEach((it, i) => {
      console.log(`\n[${i + 1}] ${DAILY_TEMPLATE.labels[it.category]} (${it.category})`);
      console.log(`  새 제목: ${titles[i] ?? it.text.slice(0, 30)}`);
      console.log(`  내용: ${it.text}`);
      console.log(`  태그: ${it.tags.join(', ') || '(없음)'}`);
      if (it.situation) console.log(`  해결/상황: ${it.situation}`);
      if (it.action) console.log(`  액션: ${it.action}`);
    });
    if (warnings.length) {
      blocked = true;
      console.log('\n! 경고:\n  ' + warnings.join('\n  '));
    }
    if (items.length <= 1) {
      console.log('  (항목 1개 이하 → 이미 항목 페이지이거나 쪼갤 게 없음, 건너뜀)');
      continue;
    }
    plan.push({ pageId: page.id, items });
  }

  if (!apply) {
    console.log('\nDRY RUN 끝. 실제로 쪼개려면 --apply');
    return;
  }
  if (blocked) {
    console.log('\n경고가 있어서 --apply 를 중단함. 구조를 먼저 확인해줘.');
    process.exit(2);
  }

  for (const { pageId, items } of plan) {
    const created: string[] = [];
    for (const [i, it] of items.entries()) {
      const page = await notion.pages.create({
        parent: { type: 'data_source_id', data_source_id: dataSourceId },
        properties: NOTION_DBS.daily.build({
          title: titles[i] ?? it.text.slice(0, 30),
          date: date!,
          category: it.category,
          tags: it.tags,
        }) as any,
        children: buildItemBlocks(it) as any,
      });
      created.push(page.id);
      console.log(`생성: ${page.id}  (${titles[i] ?? it.text.slice(0, 30)})`);
    }
    // 새 페이지가 전부 만들어진 뒤에만 원본을 휴지통으로 (실패 시 원본 보존)
    if (created.length === items.length) {
      await notion.pages.update({ page_id: pageId, in_trash: true });
      console.log(`원본 휴지통 이동: ${pageId}`);
    }
  }
}

main().catch((e) => {
  console.error('실패:', e?.message ?? e);
  process.exit(1);
});
