import { asArray, isRecord, toText } from '../unknown';
import { mdBoldToTag } from './post-md';

/**
 * 봇이 쓰는 홈판 원고의 뼈대. LLM 은 내용만 채우고, 순서·빈 줄·이미지 위치·광고 자리는 renderDraft 가 만든다.
 * 그래서 형식은 틀릴 수가 없고, 검사(draft-rules.ts)는 내용의 숫자만 세면 된다.
 */

/** data 면 줄을 붙여 쓴다 (수치 나열) */
export interface Paragraph {
  data: boolean;
  lines: string[];
}
export interface DraftImage {
  /** 직접 제작(AI 인포그래픽)인가, 사진 검색인가 */
  make: boolean;
  text: string;
}
/** 환산 하나. expr 를 코드가 다시 계산해 text 와 맞는지 본다 */
export interface Calculation {
  expr: string;
  text: string;
  label: string;
}
export interface PostDraft {
  title: string;
  /** 제목이 던진 질문의 답 한 문장 (원고에는 안 나옴) */
  answer: string;
  stages: Paragraph[][];
  quotes: string[];
  images: DraftImage[];
  relatedTitles: string[];
  hashtags: string[];
  calculations: Calculation[];
}

/** [이름, 최소, 최대] 공백과 서식 표시를 뺀 글자 수 */
export const STAGES: readonly [name: string, min: number, max: number][] = [
  ['첫 단락', 80, 120],
  ['상황 전개', 150, 200],
  ['핵심 팩트', 250, 350],
  ['독자 체감 환산', 150, 200],
  ['전환점, 원인 규명', 150, 250],
  ['그래서 뭘 보면 되나', 200, 300],
  ['마무리', 100, 150],
  ['행동 유도', 50, 80],
];

type Slot =
  | { stage: number }
  | { image: number; at: string; size: string }
  | { quote: number }
  | { text: string };
/** 원고 순서. 번호는 0부터 */
export const LAYOUT: readonly Slot[] = [
  { stage: 0 },
  { stage: 1 },
  { image: 0, at: '20%', size: '800x1200' },
  { stage: 2 },
  { quote: 0 },
  { image: 1, at: '35%', size: '' },
  { stage: 3 },
  { image: 2, at: '45%', size: '1200x800' },
  { quote: 1 },
  { stage: 4 },
  { image: 3, at: '60%', size: '' },
  { text: '[광고]' },
  { stage: 5 },
  { text: '[링크1 — 기존 글]' },
  { image: 4, at: '75%', size: '' },
  { stage: 6 },
  { image: 5, at: '90%', size: '' },
  { text: '[광고]' },
  { stage: 7 },
];
export const IMAGE_COUNT = 6;
export const QUOTE_COUNT = 2;
/** 직접 만든 환산표가 들어가는 자리 */
export const TABLE_IMAGE = 2;
export const REPLACE_TITLES = '(실제 보유 글 제목으로 교체해주세요)';

/** quoteStyles: 인용구 번호 1~6, 인용구마다 하나 */
export function renderDraft(d: PostDraft, quoteStyles: number[]): string {
  let body = '';
  let lastLine = '';
  let previous: 'none' | 'stage' | 'marker' = 'none';
  for (const slot of LAYOUT) {
    let text: string;
    if ('stage' in slot) {
      text = d.stages[slot.stage]
        .map((p) => p.lines.join(p.data ? '\n' : '\n\n'))
        .join('\n\n\n');
      lastLine = d.stages[slot.stage].at(-1)?.lines[0] ?? '';
    } else if ('quote' in slot) {
      text = `(인용구${quoteStyles[slot.quote]})${d.quotes[slot.quote]}`;
    } else if ('image' in slot) {
      const { make, text: what } = d.images[slot.image];
      const size = slot.size ? ` (${slot.size}px)` : '';
      text = [
        `[이미지${slot.image + 1} — 본문 ${slot.at} 지점]`,
        `위치: “${plain(lastLine).slice(0, 30)}”`,
        `${make ? '직접 제작 — ' : '검색 키워드: '}${what}${size}`,
      ].join('\n');
    } else text = slot.text;

    const kind = 'stage' in slot ? 'stage' : 'marker';
    // 문단끼리는 빈 줄 2개. 인용구·이미지가 끼면 그것이 간격이라 1개
    if (previous !== 'none')
      body += kind === 'stage' && previous === 'stage' ? '\n\n\n' : '\n\n';
    body += text;
    previous = kind;
  }
  return (
    [
      `제목:\n${d.title}`,
      `본문:\n${body}`,
      `관련 글:\n${d.relatedTitles.join('\n')}\n${REPLACE_TITLES}`,
      `해시태그:\n${d.hashtags.map((t) => `#${t}`).join(' ')}`,
    ].join('\n\n') + '\n'
  );
}

/** 서식 표시를 뺀 글자 */
export const plain = (s: string) =>
  s.replace(/\((b|주황|노랑|연두|하늘|분홍)\)/g, '');

// ── LLM 이 준 JSON 읽기 ──

/** 앞 원고에 고친 부분만 덮어쓴다. stages 는 {"3": [...]} 처럼 고친 단계만 와도 된다 */
export function mergeDraft(base: PostDraft | null, v: unknown): PostDraft {
  if (!isRecord(v)) throw new Error('JSON 객체가 아님');
  const stages = STAGES.map((_, i) => {
    const s = isRecord(v.stages) ? v.stages[String(i + 1)] : undefined;
    return s === undefined ? base?.stages[i] : paragraphs(s, i);
  });
  const missing = stages.findIndex((s) => !s?.length);
  if (missing >= 0) throw new Error(`stages.${missing + 1} 이 비어 있음`);
  const list = (key: 'quotes' | 'relatedTitles' | 'hashtags') =>
    v[key] === undefined && base
      ? base[key]
      : asArray(v[key]).map(clean).filter(Boolean);
  const d: PostDraft = {
    title: clean(v.title) || (base?.title ?? ''),
    answer: clean(v.answer) || (base?.answer ?? ''),
    stages: stages.map((s) => s ?? []),
    quotes: list('quotes'),
    relatedTitles: list('relatedTitles').slice(0, 2),
    hashtags: list('hashtags').map((t) => t.replace(/[#\s]/g, '')),
    images:
      v.images === undefined && base
        ? base.images
        : asArray(v.images)
            .filter(isRecord)
            .map((m) => ({ make: m.make === true, text: clean(m.text) })),
    calculations:
      v.calculations === undefined && base
        ? base.calculations
        : asArray(v.calculations)
            .filter(isRecord)
            .map((c) => ({
              expr: clean(c.expr),
              text: clean(c.text),
              label: clean(c.label),
            })),
  };
  // 자리가 정해진 것은 개수가 맞아야 원고를 만들 수 있다
  if (!d.title) throw new Error('title 없음');
  if (d.quotes.length !== QUOTE_COUNT)
    throw new Error(`quotes 는 ${QUOTE_COUNT}개 (지금 ${d.quotes.length})`);
  if (d.images.length !== IMAGE_COUNT || d.images.some((m) => !m.text))
    throw new Error(`images 는 ${IMAGE_COUNT}개, 모두 text 가 있어야 함`);
  return d;
}

function paragraphs(v: unknown, stage: number): Paragraph[] {
  const out = asArray(v)
    .filter(isRecord)
    .map((p) => ({
      data: p.data !== undefined,
      lines: asArray(p.data ?? p.lines)
        .map(clean)
        .filter(Boolean),
    }))
    .filter((p) => p.lines.length);
  if (!out.length) throw new Error(`stages.${stage + 1} 에 문단이 없음`);
  return out;
}

/** 한 줄로. 줄바꿈이 섞이면 원고의 줄 규칙이 깨진다 */
const clean = (v: unknown) =>
  mdBoldToTag(toText(v).replace(/\s+/g, ' ').trim());
