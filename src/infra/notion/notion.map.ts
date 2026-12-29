/**
 * Notion DB 별 property 이름 매핑 + 일간 회고 본문(블록) 구조.
 * ⚠️ scripts/notion-inspect.ts / notion-template-dump.ts 실행 결과와 다르면 여기만 고치면 됨.
 */

import type {
  BlockObjectRequest,
  BlockObjectResponse,
  CreatePageParameters,
  PageObjectResponse,
  RichTextItemResponse,
} from '@notionhq/client';
import { isRecord } from '../../shared/unknown';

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
  research: ResearchPage;
}

/** 리서치 1건 = 페이지 1개. DB 는 scripts/notion-setup-research-db.ts 로 만든다 */
export interface ResearchPage {
  title: string;
  date: string; // 'YYYY-MM-DD' (5AM 경계)
  question: string; // Annie 가 쓴 원문 요청
}

export const RESEARCH = {
  title: '제목', // title
  date: '날짜', // date
  question: '질문', // rich_text
};

export type NotionDbKey = keyof NotionDbProps;

interface DbDef<P> {
  /** DB id 를 담은 환경변수 이름 */
  envVar: string;
  /** 값 → Notion properties */
  build(props: P): NonNullable<CreatePageParameters['properties']>;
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
  research: {
    envVar: 'NOTION_DB_RESEARCH',
    build: (p) => ({
      [RESEARCH.title]: {
        title: [{ text: { content: p.title.slice(0, 200) } }],
      },
      [RESEARCH.date]: { date: { start: p.date } },
      [RESEARCH.question]: {
        rich_text: [{ text: { content: p.question.slice(0, 2000) } }],
      },
    }),
  },
};

/** 리서치 페이지 본문: 요청 정리 → 요약 → 출처 (링크) */
export function buildResearchBlocks(r: {
  restatement: string;
  subQuestions: string[];
  summary: string;
  sources: { n: number; title: string; url: string }[];
}): BlockObjectRequest[] {
  const blocks: BlockObjectRequest[] = [
    heading('heading_2', '요청 정리'),
    ...paragraphs(r.restatement),
  ];
  for (const q of r.subQuestions) blocks.push(bullet(q));
  blocks.push(heading('heading_2', '요약'), ...paragraphs(r.summary));
  blocks.push(heading('heading_2', `출처 (${r.sources.length})`));
  for (const src of r.sources)
    blocks.push({
      object: 'block',
      type: 'numbered_list_item',
      numbered_list_item: {
        rich_text: [
          { type: 'text', text: { content: `[${src.n}] ` } },
          {
            type: 'text',
            text: {
              content: (src.title || src.url).slice(0, 1900),
              link: { url: src.url },
            },
          },
        ],
      },
    });
  return blocks;
}

/** 빈 줄 기준 문단 → paragraph 블록들 (블록당 2000자 제한) */
function paragraphs(content: string): BlockObjectRequest[] {
  return content
    .split(/\n{2,}/)
    .map((x) => x.trim())
    .filter(Boolean)
    .flatMap((x) => {
      const out: BlockObjectRequest[] = [];
      for (let i = 0; i < x.length; i += 2000)
        out.push(paragraph(x.slice(i, i + 2000)));
      return out;
    });
}

function bullet(content: string): BlockObjectRequest {
  return {
    object: 'block',
    type: 'bulleted_list_item',
    bulleted_list_item: { rich_text: text(content) },
  };
}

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
export function buildItemBlocks(i: DailySectionItem): BlockObjectRequest[] {
  const blocks: BlockObjectRequest[] = [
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

function paragraph(content: string, bold = false): BlockObjectRequest {
  return {
    object: 'block',
    type: 'paragraph',
    paragraph: { rich_text: text(content, bold) },
  };
}

function heading(
  type: 'heading_2' | 'heading_3',
  content: string,
): BlockObjectRequest {
  const body = { rich_text: text(content) };
  return type === 'heading_2'
    ? { object: 'block', type, heading_2: body }
    : { object: 'block', type, heading_3: body };
}

/** rich_text 1개당 2000자 제한 */
function text(content: string, bold = false) {
  return [
    {
      type: 'text' as const,
      text: { content: content.slice(0, 2000) },
      ...(bold ? { annotations: { bold: true } } : {}),
    },
  ];
}

function uniq(xs: string[]) {
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
}

// --- 읽기 (회고 조회 스킬) ---

/** 일간 회고 페이지 1개를 읽은 결과 */
export interface DailyPageSummary {
  id: string;
  url: string;
  title: string;
  date: string; // 'YYYY-MM-DD' ('' 이면 날짜 비어 있음)
  categories: string[];
  tags: string[];
}

/** Notion 페이지 객체 → DailyPageSummary. property 이름은 위 DAILY 상수 기준 */
export function parseDailyPage(page: PageObjectResponse): DailyPageSummary {
  const date = page.properties[DAILY.date];
  const names = (key: string) => {
    const p = page.properties[key];
    return p?.type === 'multi_select'
      ? p.multi_select.map((o) => o.name).filter(Boolean)
      : [];
  };
  return {
    id: page.id,
    url: page.url,
    title: pageTitle(page),
    date: (date?.type === 'date' && date.date?.start.slice(0, 10)) || '',
    categories: names(DAILY.category),
    tags: names(DAILY.tags),
  };
}

/** 어떤 DB 든 type 이 title 인 속성(DB 마다 정확히 하나)이 제목 */
export function pageTitle(page: PageObjectResponse): string {
  const t = Object.values(page.properties).find((p) => p.type === 'title');
  return (t && plain(t.title)) || '(제목 없음)';
}

const plain = (rt: RichTextItemResponse[]) =>
  rt
    .map((t) => t.plain_text)
    .join('')
    .trim();

/** 블록의 글자. 글자가 없는 종류(구분선, 이미지 등)나 빈 줄이면 '' */
function blockText(b: BlockObjectResponse): string {
  const body: unknown = Reflect.get(b, b.type); // 내용이 종류 이름과 같은 칸에 들어 있다 (paragraph.rich_text)
  if (!isRecord(body) || !Array.isArray(body.rich_text)) return '';
  return plain(body.rich_text as RichTextItemResponse[]);
}

/**
 * 페이지 본문 블록 → 사람이 읽을 줄들. buildItemBlocks 가 만든 모양을 거꾸로 읽는다.
 * 분류 라벨 heading 은 제목 옆에 이미 보이므로 뺀다. 모르는 블록 종류는 텍스트만 꺼낸다.
 */
export function blocksToLines(blocks: BlockObjectResponse[]): string[] {
  const labels = new Set(Object.values(DAILY_TEMPLATE.labels));
  const lines: string[] = [];
  for (const b of blocks) {
    const text = blockText(b);
    if (!text) continue;
    if (b.type.startsWith('heading_') && labels.has(text)) continue;
    lines.push(text);
  }
  return lines;
}

/** 회고 항목 본문 (buildItemBlocks 의 입력 중 본문 부분) */
export interface DailyItemBody {
  text: string;
  situation: string;
  action: string;
}

/**
 * 페이지 본문 블록 → { 내용, 해결/상황, 액션 }. buildItemBlocks 의 정확한 역함수.
 * 굵은 "해결 / 상황"·"액션" 줄을 구역 표시로 보고, 그 아래 줄들을 해당 칸에 모은다.
 * 내용 줄 끝의 "  #태그 #태그" 는 태그 property 에 이미 있으므로 뗀다.
 * Annie 가 Notion 에서 직접 블록을 더 썼으면 그 줄들도 현재 구역에 붙는다 (버리지 않음).
 */
export function parseItemBlocks(blocks: BlockObjectResponse[]): DailyItemBody {
  const labels = new Set(Object.values(DAILY_TEMPLATE.labels));
  const out: Record<keyof DailyItemBody, string[]> = {
    text: [],
    situation: [],
    action: [],
  };
  let zone: keyof DailyItemBody = 'text';
  for (const b of blocks) {
    const line = blockText(b);
    if (!line) continue;
    if (b.type.startsWith('heading_') && labels.has(line)) continue;
    if (line === DAILY_TEMPLATE.situation) {
      zone = 'situation';
      continue;
    }
    if (line === DAILY_TEMPLATE.action) {
      zone = 'action';
      continue;
    }
    out[zone].push(line);
  }
  const text = out.text.join('\n').replace(/\s+#\S+(?:\s+#\S+)*\s*$/, '');
  return {
    text,
    situation: out.situation.join('\n'),
    action: out.action.join('\n'),
  };
}

/** Notion 분류 값 목록 (keep / learned / problem) */
export const DAILY_CATEGORIES = Object.keys(DAILY_TEMPLATE.labels);
