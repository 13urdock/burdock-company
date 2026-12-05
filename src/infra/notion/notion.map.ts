/**
 * Notion DB 별 property 이름 매핑 + 일간 회고 본문(블록) 구조.
 * ⚠️ scripts/notion-inspect.ts / notion-template-dump.ts 실행 결과와 다르면 여기만 고치면 됨.
 */

/** 일간 회고 페이지 1개 = 회고 항목 1개 (2026-12-06 결정, 하루 1페이지 방식 대체) */
export interface DailyReflectionPage {
  title: string; // 항목 제목: 짧은 명사구 (문장 아님)
  date: string; // 'YYYY-MM-DD' (5AM 경계 기준)
  category: string; // keep / learned / problem
  tags: string[];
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
        multi_select: uniq([p.category]).map((name) => ({ name })),
      },
    }),
  },
};

/**
 * 일간 회고 본문 구조 = Annie 의 Notion "일간회고" 템플릿.
 * 항목마다: 분류 라벨(배운 것/문제/잘한 것) → 내용 → 해결 / 상황 → 액션.
 * 템플릿 문구가 바뀌면 이 상수만 고치면 됨.
 */
export const DAILY_TEMPLATE = {
  labels: { learned: '배운 것', problem: '문제', keep: '잘한 것' } as Record<
    string,
    string
  >,
  situation: '해결 / 상황',
  action: '액션',
};

export interface DailySectionItem {
  category: string;
  text: string;
  tags: string[];
  situation: string; // '' 이면 해당 파트 생략
  action: string; // '' 이면 해당 파트 생략
}

/**
 * 항목 1개 → 그 페이지의 Notion children 블록:
 *   heading_3(분류 라벨) → 내용 paragraph(+ #태그) → [굵게 "해결 / 상황" + 내용] → [굵게 "액션" + 내용]
 */
export function buildItemBlocks(i: DailySectionItem): any[] {
  const blocks: any[] = [
    heading('heading_3', DAILY_TEMPLATE.labels[i.category] ?? i.category),
  ];
  const tagText = i.tags.length ? `  #${i.tags.join(' #')}` : '';
  blocks.push(paragraph(i.text + tagText));
  if (i.situation) {
    blocks.push(paragraph(DAILY_TEMPLATE.situation, true));
    blocks.push(paragraph(i.situation));
  }
  if (i.action) {
    blocks.push(paragraph(DAILY_TEMPLATE.action, true));
    blocks.push(paragraph(i.action));
  }
  return blocks;
}

function paragraph(content: string, bold = false) {
  return {
    object: 'block',
    type: 'paragraph',
    paragraph: { rich_text: text(content, bold) },
  };
}

function heading(type: 'heading_2' | 'heading_3', content: string) {
  return { object: 'block', type, [type]: { rich_text: text(content) } };
}

/** rich_text 1개당 2000자 제한 */
function text(content: string, bold = false) {
  return [
    {
      type: 'text',
      text: { content: content.slice(0, 2000) },
      ...(bold ? { annotations: { bold: true } } : {}),
    },
  ];
}

function uniq(xs: string[]) {
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
}
