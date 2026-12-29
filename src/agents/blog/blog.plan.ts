import type { Source } from '../../infra/llm/web-sources';
import { numbersIn } from '../../shared/blog/amount';
import { asArray, isRecord, toText } from '../../shared/unknown';

/** 글 하나로 좁힌 기획. Annie 가 확인한 뒤에 쓰기 시작한다 */
export interface WritePlan {
  question: string;
  answer: string;
  keyword: string;
  related: string;
  reader: string;
  emotion: string;
  conversion: string;
  commentQuestion: string;
  experience: string;
  investment: boolean;
  facts: { text: string; sources: number[] }[];
  dropped: string[];
  unverified: string[];
  changing: string[];
  slug: string;
}

export interface Research {
  /** 인용이 붙은 문장 뒤에 [번호] */
  text: string;
  sources: Source[];
}

/** 출처 번호와 숫자가 실제 자료에 있는지까지 본다. 틀리면 throw = 다시 요청 */
export function validatePlan(v: unknown, research: Research): WritePlan {
  if (!isRecord(v)) throw new Error('JSON 객체가 아님');
  const text = (key: string) => toText(v[key]).trim();
  const list = (key: string) =>
    asArray(v[key])
      .map((x) => toText(x).trim())
      .filter(Boolean);
  for (const key of ['question', 'answer', 'keyword', 'reader'])
    if (!text(key)) throw new Error(`${key} 없음`);

  const known = new Set(research.sources.map((s) => s.n));
  const quoted = research.sources.flatMap((s) => s.quotes).join(' ');
  const numbers = new Set(numbersIn(`${research.text} ${quoted}`));
  const facts = asArray(v.facts)
    .filter(isRecord)
    .map((f) => ({
      text: toText(f.text).trim(),
      sources: asArray(f.sources).map(Number),
    }))
    .filter((f) => f.text);
  if (facts.length < 3 || facts.length > 5)
    throw new Error(`facts 는 3~5개 (지금 ${facts.length})`);
  for (const f of facts) {
    if (!f.sources.length || f.sources.some((n) => !known.has(n)))
      throw new Error(`출처 번호가 자료에 없음: "${f.text.slice(0, 30)}"`);
    const made = numbersIn(f.text).filter((n) => !numbers.has(n));
    if (made.length)
      throw new Error(
        `자료에 없는 숫자 ${made.join(', ')}: "${f.text.slice(0, 30)}"`,
      );
  }
  return {
    question: text('question'),
    answer: text('answer'),
    keyword: text('keyword'),
    related: text('related'),
    reader: text('reader'),
    emotion: text('emotion'),
    conversion: text('conversion'),
    commentQuestion: text('commentQuestion'),
    experience: text('experience'),
    investment: v.investment === true,
    facts,
    dropped: list('dropped'),
    unverified: list('unverified'),
    changing: list('changing'),
    slug:
      text('slug')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 50) || 'post',
  };
}

/** 매 글 바꾸는 것들. 고르기를 LLM 에게 맡기면 늘 같은 것을 골라서 코드가 차례로 돌린다 */
export interface WriteStyle {
  opening: string;
  title: string;
  tone: string;
  images: string;
  quotes: number[];
}

const OPENINGS = [
  '공감형 — 독자가 이미 겪는 장면을 먼저 꺼낸다',
  '질문형 — 독자가 속으로 품은 의문을 대신 말한다',
  '반전형 — "며칠 전까지는 몰랐다" 는 시간 구조',
  '감성형 — 아침이나 퇴근길 같은 시점을 정하고 감정을 얹는다',
];
const EXPERIENCE_OPENING = '경험형 — 작성자가 준 실제 경험으로 시작한다';
const TITLES = [
  '숫자형 — 구체 숫자가 중심',
  '과정형 — 찾아보고 계산해 본 과정',
  '질문·반전형 — 예상과 달랐다는 신호나 질문',
];
const TONES = ['진지하고 담백하게', '조금 가볍게'];
const IMAGES = ['화면·자료 사진', '차트', '인포그래픽'];
/** 한 글 안에서 같은 번호를 쓰지 않는다 */
const QUOTES = [
  [3, 5],
  [2, 1],
  [6, 5],
  [4, 3],
  [2, 5],
];

export function styleFor(turn: number, hasExperience: boolean): WriteStyle {
  const pick = <T>(list: readonly T[]) => list[turn % list.length];
  return {
    opening: hasExperience ? EXPERIENCE_OPENING : pick(OPENINGS),
    title: pick(TITLES),
    tone: pick(TONES),
    images: pick(IMAGES),
    quotes: pick(QUOTES),
  };
}
