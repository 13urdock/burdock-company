/**
 * Notion DB 별 property 이름 매핑 + 일간 회고 본문(블록) 구조.
 * ⚠️ scripts/notion-inspect.ts / notion-template-dump.ts 실행 결과와 다르면 여기만 고치면 됨.
 */

/** 일간 회고 페이지 1개 = 하루 1개 (F-1) */
export interface DailyReflectionPage {
  title: string; // 그날 한눈에 보는 짧은 요약 (문장 아님)
  date: string; // 'YYYY-MM-DD' (5AM 경계 기준)
  categories: string[]; // 그날 항목들의 category 합집합
  tags: string[]; // 그날 항목들의 태그 합집합
}

/** dbKey → 그 DB 에 넣을 값의 타입. DB 추가 시 여기 + NOTION_DBS 에 한 줄씩. */
export interface NotionDbProps {
  daily: DailyReflectionPage;
}

export type NotionDbKey = keyof NotionDbProps;

interface DbDef<P> {
  /** DB id 를 담은 환경변수 이름 */
  envVar: string;
  /** 값 → Notion properties */
  build(props: P): Record<string, unknown>;
}

export const DAILY = {
  title: 'what', // title
  date: '날짜', // date
  tags: '태그', // multi_select
  category: '분류', // multi_select (keep/learned/problem)
};

export const NOTION_DBS: { [K in NotionDbKey]: DbDef<NotionDbProps[K]> } = {
  daily: {
    envVar: 'NOTION_DB_DAILY',
    build: (p) => ({
      [DAILY.title]: { title: [{ text: { content: p.title.slice(0, 200) } }] },
      [DAILY.date]: { date: { start: p.date } },
      [DAILY.tags]: { multi_select: uniq(p.tags).map((name) => ({ name })) },
      [DAILY.category]: {
        multi_select: uniq(p.categories).map((name) => ({ name })),
      },
    }),
  },
};

/**
 * 일간 회고 본문 섹션. category → 헤딩.
 * ⚠️ 임시 구조. Annie 의 Notion 일간회고 템플릿을 scripts/notion-template-dump.ts 로 덤프한 뒤
 *    헤딩 이름·순서를 여기에 맞춘다. (템플릿이 바뀌어도 이 상수만 고치면 됨)
 */
export const DAILY_TEMPLATE: { category: string; heading: string }[] = [
  { category: 'keep', heading: '잘한 점 (Keep)' },
  { category: 'learned', heading: '배운 점 (Learned)' },
  { category: 'problem', heading: '문제 · 이슈 (Problem)' },
];

export interface DailySectionItem {
  category: string;
  text: string;
  tags: string[];
}

/**
 * 항목들 → Notion children 블록 (heading_2 + bulleted_list_item).
 * 비어 있는 섹션은 만들지 않는다. label 이 있으면 맨 위에 구분선 + 작은 제목(같은 날 추가분 표시).
 */
export function buildDailyBlocks(
  items: DailySectionItem[],
  label?: string,
): any[] {
  const blocks: any[] = [];
  if (label) {
    blocks.push({ object: 'block', type: 'divider', divider: {} });
    blocks.push(heading('heading_3', label));
  }
  for (const sec of DAILY_TEMPLATE) {
    const inSec = items.filter((i) => i.category === sec.category);
    if (inSec.length === 0) continue;
    blocks.push(heading('heading_2', sec.heading));
    for (const i of inSec) {
      const tagText = i.tags.length ? `  #${i.tags.join(' #')}` : '';
      blocks.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: text(i.text + tagText) },
      });
    }
  }
  return blocks;
}

function heading(type: 'heading_2' | 'heading_3', content: string) {
  return { object: 'block', type, [type]: { rich_text: text(content) } };
}

/** rich_text 1개당 2000자 제한 */
function text(content: string) {
  return [{ type: 'text', text: { content: content.slice(0, 2000) } }];
}

function uniq(xs: string[]) {
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
}
