import { calculate, numbersIn, parseAmount } from './amount';
import { plain, PostDraft, STAGES, TABLE_IMAGE } from './draft';
import { parseInline } from './post-md';

/**
 * 홈판 규칙 중 숫자로 셀 수 있는 것 전부. LLM 에게 부탁하지 않고 코드가 센다.
 * 뜻을 읽어야 아는 규칙(경험을 지어냈나, 질문 하나에만 답했나)은 writer.prompt.ts 의 검토 프롬프트가 맡는다.
 */
export interface Violation {
  /** 어디를 고칠지: '제목', '3단계', '인용구' … */
  where: string;
  /** 무엇이 얼마나 어긋났는지. 다시 쓸 때 LLM 에게 그대로 준다 */
  problem: string;
}

export interface RuleContext {
  keyword: string;
  /** 투자 관련 글이면 마무리에 면책 한 줄 */
  investment: boolean;
  /** 원고에 나와도 되는 숫자의 출처: 확인된 팩트, 작성자가 준 글, 오늘 날짜 */
  knownText: string;
}

/** 글자 수: 서식 표시와 공백을 뺀다 */
export const count = (s: string) => plain(s).replace(/\s/g, '').length;
const squash = (s: string) => plain(s).replace(/\s/g, '');

const TOTAL = [1200, 2000];
const TITLE = [20, 28];
const TITLE_KEYWORD_WITHIN = 12;
const PARAGRAPH_MAX = 150;
/** 텍스트가 6줄 이상 이어지지 않게 */
const PARAGRAPH_LINES_MAX = 5;
/** 규칙은 '보통 20~40자' 라 조금 넘는 것까지 봐준다 */
const LINE_MAX = 45;
const QUOTE = [15, 60];
const TAGS = [8, 10];
const FIRST_SCREEN = 300;

const BANNED: [label: string, pattern: RegExp][] = [
  ['에 대해 알아보겠습니다/알아볼까요', /에 대해 알아[보볼]/],
  ['결론부터 말씀드리면', /결론부터 말/],
  ['~하는 것이 중요합니다', /것이 중요합니다/],
  ['~할 필요가 있습니다', /필요가 있습니다/],
  ['그렇다면 ~는 어떨까요?', /그렇다면.{0,30}어떨까요/],
  ['지금부터 하나씩 살펴보겠습니다', /하나씩 살펴/],
  ['도움이 되셨길 바랍니다', /도움이 되셨/],
  ['~라고 해도 과언이 아닙니다', /과언이 아/],
  ['다양한', /다양한/],
  ['뭉뚱그린 말 "많은 사람들이"', /많은 사람들?이/],
  ['뭉뚱그린 말 "최근에" (날짜로 쓴다)', /최근에/],
  ['뭉뚱그린 말 "전문가들은"', /전문가들[은이]/],
  ['독자 감정 단정', /(불안|답답|막막|걱정|궁금|속상)하시죠/],
  [
    '앞 구간에 기대는 말',
    /위에서 (말|설명|본|언급)|앞서 (말|설명|본|언급|살펴)|아까/,
  ],
  [
    '번호·순서 나열',
    /(^|\s)(첫째|둘째|셋째|첫 번째는|두 번째는)|^\d+[.)]\s|[①-⑨]/,
  ],
  ['출처 표기', /출처|https?:|www\.|\([^)]*(뉴스|일보|신문)[^)]*\)/],
  ['마크다운 기호', /\*|^[-#>]+\s|\||```/],
];
const LIMITED: [label: string, pattern: RegExp, max: number][] = [
  ['~수 있어요/있습니다', /수 있(어요|습니다|죠|거든요|고요)/g, 3],
  ['~보세요', /보세요/g, 4],
  ['~더라고요', /더라고요/g, 2],
  ['근데요.', /근데요/g, 1],
  ['진짜 중요합니다', /진짜 중요/g, 1],
  ['여러분도 그러시죠?', /여러분도 그러시/g, 1],
  ['감탄사로 시작하는 문장', /(^|\s)(와|헉|어|아)\.\./g, 1],
];
/** 위에서부터 먼저 맞는 것 */
const ENDINGS: [name: string, pattern: RegExp][] = [
  ['~거든요', /거든요$/],
  ['~더라고요', /더라고요$/],
  ['~까요', /까요$/],
  ['~네요', /네요$/],
  ['~죠', /(죠|지요)$/],
  ['~데요', /데요$/],
  ['~니다', /니다$/],
  ['~어요/예요', /요$/],
];
const CONNECTIVE =
  /^(그리고|그런데|근데|그래서|하지만|그러나|또한?|따라서|그러면|그럼|반면|즉|게다가|그러니까)(\s|,)/;

const inRange = (n: number, [min, max]: number[]) => n >= min && n <= max;

export function checkDraft(d: PostDraft, ctx: RuleContext): Violation[] {
  const out: Violation[] = [];
  const add = (where: string, problem: string) => out.push({ where, problem });
  const stageName = (i: number) => `${i + 1}단계`;

  checkTitle(d.title, ctx.keyword, add);

  // ── 분량과 문단 ──
  let total = d.quotes.reduce((n, q) => n + count(q), 0);
  d.stages.forEach((stage, i) => {
    const n = stage.flatMap((p) => p.lines).reduce((s, l) => s + count(l), 0);
    total += n;
    const [name, min, max] = STAGES[i];
    if (!inRange(n, [min, max]))
      add(
        stageName(i),
        `"${name}" 이 ${n}자. ${min}~${max}자여야 함 (${n < min ? `${min - n}자 이상 늘리기` : `${n - max}자 이상 줄이기`})`,
      );
    for (const p of stage) {
      const len = p.lines.reduce((s, l) => s + count(l), 0);
      if (len > PARAGRAPH_MAX)
        add(
          stageName(i),
          `"${head(p.lines[0])}" 문단이 ${len}자. ${PARAGRAPH_MAX}자 이하로 나누기`,
        );
      if (p.lines.length > PARAGRAPH_LINES_MAX)
        add(
          stageName(i),
          `"${head(p.lines[0])}" 문단이 ${p.lines.length}줄. ${PARAGRAPH_LINES_MAX}줄 이하로 나누기`,
        );
      if (!p.data)
        for (const l of p.lines)
          if (plain(l).length > LINE_MAX)
            add(
              stageName(i),
              `"${head(l)}" 줄이 ${plain(l).length}자. 20~40자에서 의미 단위로 끊기`,
            );
    }
  });
  if (!inRange(total, TOTAL))
    add(
      '전체',
      `본문이 ${total}자. ${TOTAL.join('~')}자여야 함 (단계별 글자 수 범위 안에서 조정)`,
    );

  // ── 표현 ──
  const places: [where: string, text: string][] = [
    ...d.stages.flatMap((stage, i) =>
      stage.flatMap((p) =>
        p.lines.map((l): [string, string] => [stageName(i), plain(l)]),
      ),
    ),
    ...d.quotes.map((q): [string, string] => ['인용구', plain(q)]),
  ];
  for (const [where, text] of places)
    for (const [label, pattern] of BANNED)
      if (pattern.test(text))
        add(where, `금지: ${label} → "${head(text)}" 줄에서 지우기`);
  const all = places.map(([, t]) => t).join('\n');
  for (const [label, pattern, max] of LIMITED) {
    const n = all.match(pattern)?.length ?? 0;
    if (n > max) add('전체', `"${label}" 가 ${n}번. ${max}번 이하로`);
  }
  checkSentences(d, add);

  // ── 강조 ──
  checkEmphasis(d, add);

  // ── 인용구 ──
  d.quotes.forEach((q, i) => {
    if (!inRange(plain(q).length, QUOTE))
      add(
        '인용구',
        `${i + 1}번째 인용구가 ${plain(q).length}자. ${QUOTE.join('~')}자로`,
      );
    if (plain(q) !== q) add('인용구', '인용구 안에는 강조 표시를 쓰지 않기');
  });
  if (/\?$/.test(d.quotes[0]))
    add('인용구', '1번째는 질문이 아니라 그 구간의 핵심 문장으로');
  if (!/\?$/.test(d.quotes[1]))
    add('인용구', '2번째는 5단계가 답할 질문으로 (물음표로 끝내기)');

  // ── 키워드 ──
  const body = squash(places.map(([, t]) => t).join(''));
  const keyword = squash(ctx.keyword);
  if (keyword) {
    const { min, max } = keywordRange(body.length, keyword.length);
    const n = body.split(keyword).length - 1;
    if (n < min || n > max)
      add('전체', `본문에 "${ctx.keyword}" 가 ${n}번. ${min}~${max}번으로`);
    const opening = squash(
      [...d.stages[0], ...d.stages[1]].flatMap((p) => p.lines).join(''),
    ).slice(0, FIRST_SCREEN);
    if (!opening.includes(keyword))
      add('1단계', `앞 ${FIRST_SCREEN}자 안에 "${ctx.keyword}" 가 없음`);
  }

  // ── 숫자 ──
  checkNumbers(d, ctx.knownText, add);

  // ── 그 밖 ──
  if (!d.images[TABLE_IMAGE].make)
    add(
      '이미지',
      `${TABLE_IMAGE + 1}번 이미지는 직접 만든 환산표 (make: true)`,
    );
  if (!inRange(d.hashtags.length, TAGS))
    add('해시태그', `${d.hashtags.length}개. ${TAGS.join('~')}개로`);
  if (new Set(d.hashtags).size !== d.hashtags.length)
    add('해시태그', '같은 태그가 두 번 있음');
  const unused = d.hashtags.filter(
    (t) => !(body + squash(d.title)).includes(t),
  );
  if (unused.length)
    add('해시태그', `원고에 안 나온 단어: ${unused.join(', ')}`);
  if (d.relatedTitles.length !== 2) add('관련 글', '임시 제목 2개가 필요함');
  const text = (i: number) =>
    d.stages[i]
      .flatMap((p) => p.lines)
      .map(plain)
      .join(' ');
  if (!text(7).includes('?'))
    add('8단계', '구체적인 상황을 묻는 댓글 질문이 없음');
  if (ctx.investment && !/권유|권하/.test(text(6)))
    add(
      '7단계',
      '투자 글이라 "기준 시점 + 매수·매도 권유 아님" 한 줄이 필요함',
    );
  return out;
}

const head = (s: string) => plain(s).slice(0, 20);

type Add = (where: string, problem: string) => void;

function checkTitle(title: string, keyword: string, add: Add) {
  if (!inRange(title.length, TITLE))
    add('제목', `${title.length}자. 공백 포함 ${TITLE.join('~')}자로`);
  if (!/\d/.test(title)) add('제목', '구체적인 숫자가 없음');
  if (/!|최고(?![가치점])|무조건|보장/.test(title))
    add('제목', '느낌표나 과장어(최고, 무조건, 보장)를 빼기');
  if (/[*#()]/.test(title)) add('제목', '제목에는 서식 표시를 쓰지 않기');
  if (!keyword) return;
  const at = title.indexOf(keyword);
  if (at < 0 || at + keyword.length > TITLE_KEYWORD_WITHIN)
    add('제목', `"${keyword}" 를 앞 ${TITLE_KEYWORD_WITHIN}자 안에 넣기`);
  if (title.split(keyword).length > 2) add('제목', `"${keyword}" 는 한 번만`);
}

export function keywordRange(bodyLength: number, keywordLength: number) {
  return {
    min: Math.ceil((bodyLength * 0.0075) / keywordLength),
    max: Math.floor((bodyLength * 0.025) / keywordLength),
  };
}

function checkSentences(d: PostDraft, add: Add) {
  const sentences = d.stages.flatMap((stage, i) =>
    stage
      .filter((p) => !p.data)
      .flatMap((p) =>
        p.lines
          .map(plain)
          .join(' ')
          .split(/(?<=[.?])\s+/)
          .map((text) => ({ stage: i, text, ending: endingOf(text) })),
      ),
  );
  sentences.forEach((s, i) => {
    if (
      s.ending &&
      i >= 2 &&
      sentences[i - 1].ending === s.ending &&
      sentences[i - 2].ending === s.ending
    )
      add(
        `${s.stage + 1}단계`,
        `${s.ending} 로 3문장 연속 ("${head(s.text)}"). 가운데 문장의 끝을 바꾸거나 명사로 끊기`,
      );
  });
  const kinds = new Set(sentences.map((s) => s.ending).filter(Boolean));
  if (kinds.size < 3)
    add('전체', `어미가 ${kinds.size}종류뿐. ~어요, ~거든요, ~죠, ~니다 섞기`);
  const linked = sentences.filter((s) => CONNECTIVE.test(s.text)).length;
  if (linked * 2 > sentences.length)
    add('전체', `문장 ${sentences.length}개 중 ${linked}개가 접속사로 시작`);
  if (!sentences.some((s) => s.text.length <= 15))
    add('전체', '15자 이하의 짧은 문장이 없음');
  if (!sentences.some((s) => s.text.length >= 40))
    add('전체', '40자 이상의 긴 문장이 없음 (줄은 끊어도 문장은 잇기)');

  const starts = d.stages
    .flat()
    .filter((p) => !p.data)
    .map((p) => plain(p.lines[0]).split(' ')[0]);
  const repeated = starts.find(
    (w, i) => i >= 2 && starts[i - 1] === w && starts[i - 2] === w,
  );
  if (repeated) add('전체', `문단 3개가 연속으로 "${repeated}" 로 시작`);
}

/** 명사로 끝나면 null */
export function endingOf(sentence: string): string | null {
  const s = sentence.replace(/[.?!…"'”’\s]+$/, '');
  return ENDINGS.find(([, p]) => p.test(s))?.[0] ?? null;
}

/** 이미지·인용구로 나뉜 구간: 1·2단계가 한 구간, 나머지는 단계마다 한 구간 (draft.ts 의 LAYOUT) */
const SECTIONS = [[0, 1], [2], [3], [4], [5], [6], [7]];

function checkEmphasis(d: PostDraft, add: Add) {
  const colors = new Set<string>();
  for (const stages of SECTIONS) {
    let bolds = 0;
    for (const i of stages)
      for (const p of d.stages[i]) {
        const segs = p.lines.flatMap((l) => parseInline(l));
        const bold = segs.filter((s) => s.bold).length;
        const marked = segs.flatMap((s) => s.color ?? []);
        marked.forEach((c) => colors.add(c));
        bolds += bold;
        const where = `${i + 1}단계`;
        const at = `"${head(p.lines[0])}" 문단`;
        if (marked.length > 1)
          add(where, `${at}의 하이라이트가 ${marked.length}개. 1개만`);
        if (bold + marked.length > 2)
          add(where, `${at}의 강조가 ${bold + marked.length}개. 2개 이하로`);
        if (segs.some((s) => plain(s.text) !== s.text))
          add(
            where,
            `${at}에 짝이 안 맞는 강조 표시가 있음. 한 줄 안에서 닫기`,
          );
      }
    const where = stages.map((i) => `${i + 1}단계`).join('·');
    // 행동 유도(50~80자)는 짧아서 굵게가 없어도 된다
    if (bolds > 1 || (bolds === 0 && stages[0] !== 7))
      add(where, `굵게 (b)…(b) 가 ${bolds}개. 이 구간 전체에 1개`);
  }
  if (colors.size < 2)
    add('전체', '하이라이트 색이 한 가지 이하. 정보 종류마다 다른 색을 쓰기');
}

function checkNumbers(d: PostDraft, knownText: string, add: Add) {
  for (const c of d.calculations) {
    let real: number;
    try {
      real = calculate(c.expr);
    } catch (e) {
      add('환산', `"${c.expr}" 를 계산할 수 없음: ${(e as Error).message}`);
      continue;
    }
    const written = parseAmount(c.text);
    // 반올림해서 쓴 것까지는 맞다고 본다
    if (!(Math.abs(written - Math.abs(real)) <= Math.abs(real) * 0.01))
      add(
        '환산',
        `${c.label}: ${c.expr} = ${Number(real.toFixed(2)).toLocaleString('ko-KR')} 인데 "${c.text}" 로 적음. 환산과 본문을 고치기`,
      );
  }
  const known = new Set([
    '1', // 한 번, 1년처럼 사실이 아닌 말
    '2',
    ...numbersIn(knownText),
    ...d.calculations.flatMap((c) =>
      numbersIn(`${c.expr} ${c.text} ${c.label}`),
    ),
  ]);
  const seen = new Map<string, number>();
  const check = (where: string, text: string) => {
    const numbers = numbersIn(plain(text));
    const unknown = numbers.filter((n) => !known.has(n));
    if (unknown.length)
      add(
        where,
        `확인된 자료나 환산에 없는 숫자 ${unknown.join(', ')} ("${head(text)}"). 자료에 적힌 모양 그대로 쓰거나 지우기`,
      );
    return numbers;
  };
  check('제목', d.title);
  d.quotes.forEach((q) => check('인용구', q));
  d.stages.forEach((stage, i) => {
    for (const l of stage.flatMap((p) => p.lines))
      for (const n of check(`${i + 1}단계`, l))
        // 7단계는 원인을 한 번 더 말하는 자리라 빼고 센다
        if (i !== 6 && n.replace('.', '').length >= 3 && !/^20\d\d$/.test(n))
          seen.set(n, (seen.get(n) ?? 0) + 1);
  });
  for (const [n, times] of seen)
    if (times > 2)
      add('전체', `숫자 ${n} 이 ${times}번 나옴. 같은 수치는 한 번만 설명하기`);
}
