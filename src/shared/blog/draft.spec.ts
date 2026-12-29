import { calculate, parseAmount } from './amount';
import { mergeDraft, PostDraft, renderDraft } from './draft';
import { CONTEXT, GOOD } from './draft.fixture';
import { checkDraft, keywordRange } from './draft-rules';
import { parsePostMd } from './post-md';

const good = () => mergeDraft(null, structuredClone(GOOD));
const problems = (change: (d: PostDraft) => void) => {
  const d = good();
  change(d);
  return checkDraft(d, CONTEXT)
    .map((v) => `${v.where}: ${v.problem}`)
    .join('\n');
};
/** n단계 첫 문단의 줄을 바꾼다 */
const line = (stage: number, i: number, text: string) => (d: PostDraft) => {
  d.stages[stage - 1][0].lines[i] = text;
};

describe('숫자로 세는 규칙', () => {
  it('모든 규칙을 동시에 지키는 원고가 있다', () => {
    expect(checkDraft(good(), CONTEXT)).toEqual([]);
  });

  it.each<[string, (d: PostDraft) => void, string]>([
    ['제목 길이', (d) => (d.title = '예금금리 0.5%p'), '공백 포함 20~28자'],
    [
      '제목 키워드 위치',
      (d) => (d.title = '어제 은행에서 0.5%p 내린 그 예금금리'),
      '앞 12자 안에',
    ],
    ['단계 글자 수', (d) => d.stages[2].pop(), '"핵심 팩트" 이'],
    [
      '문단 길이',
      (d) => (d.stages[5] = [{ data: true, lines: ['가'.repeat(210)] }]),
      '문단이 210자',
    ],
    ['긴 줄', line(1, 0, '가 '.repeat(30)), '20~40자에서'],
    ['금지 표현', line(1, 0, '다양한 은행을 봤어요.'), '금지: 다양한'],
    ['출처 표기', line(1, 0, '화면이 바뀌었다(가나일보)'), '출처 표기'],
    [
      '앞 구간 의존',
      line(6, 0, '앞서 설명한 만기일이에요.'),
      '앞 구간에 기대는 말',
    ],
    [
      '같은 어미 3연속',
      (d) => (d.stages[0][0].lines = ['열었어요.', '달랐어요.', '쳐다봤어요.']),
      '3문장 연속',
    ],
    [
      '권유형 횟수',
      (d) =>
        (d.stages[5][0].lines = Array.from({ length: 5 }, () => '열어보세요.')),
      '"~보세요" 가 5번',
    ],
    ['굵게 개수', line(6, 1, '(b)상세 화면(b)에 있습니다.'), '굵게'],
    ['안 닫힌 표시', line(1, 0, '은행 (분홍)앱을 열었어요.'), '짝이 안 맞는'],
    ['인용구 길이', (d) => (d.quotes[0] = '한 곳뿐'), '1번째 인용구가 4자'],
    [
      '질문 인용구',
      (d) => (d.quotes[1] = '이 은행만 먼저 내린 까닭이 있다'),
      '질문으로',
    ],
    ['키워드 횟수', line(1, 0, '예금금리 '.repeat(12)), '본문에 "예금금리"'],
    ['없는 숫자', line(1, 0, '은행이 4.2%를 줬어요.'), '없는 숫자 4.2'],
    [
      '틀린 환산',
      (d) => (d.calculations[2].text = '50만원'),
      '= 50,000 인데 "50만원"',
    ],
    ['해시태그', (d) => (d.hashtags[0] = '주식초보'), '안 나온 단어: 주식초보'],
    [
      '면책',
      (d) => (d.stages[6][1].lines[1] = '더 볼 일은 없었어요.'),
      '권유 아님',
    ],
  ])('%s', (_, change, expected) => {
    expect(problems(change)).toContain(expected);
  });

  it('키워드 횟수는 홈판 공식의 예와 같다', () => {
    expect(keywordRange(1600, 4)).toEqual({ min: 3, max: 10 });
  });
});

describe('숫자 읽기', () => {
  it.each([
    ['87만 4천원', 874_000],
    ['1억 2,000만원', 120_000_000],
    ['5천만원', 50_000_000],
    ['-19.6%', 19.6],
  ])('%s', (text, n) => expect(parseAmount(text)).toBe(n));

  it('계산식', () => {
    expect(calculate('500,000,000 * 0.005 / 12')).toBeCloseTo(208333.33, 1);
    expect(calculate('(3.5 - 3.0) / 2')).toBe(0.25);
    expect(calculate('-2 + 5')).toBe(3);
    for (const bad of ['1+', '(1', 'process.exit()', '1 2', ''])
      expect(() => calculate(bad)).toThrow();
  });
});

describe('원고 만들기', () => {
  it('저장하는 봇의 파서가 그대로 읽는다', () => {
    const p = parsePostMd(renderDraft(good(), [3, 5]));
    expect(p.title).toBe(GOOD.title);
    expect(p.tags).toHaveLength(8);
    const images = p.blocks.flatMap((b) => (b.type === 'image' ? [b] : []));
    expect(images.map((b) => [b.slot, b.mode])).toEqual([
      [1, 'search'],
      [2, 'make'],
      [3, 'make'],
      [4, 'make'],
      [5, 'search'],
      [6, 'search'],
    ]);
    expect(images[2].keyword).toBe('1,000만원 이자 환산표 (1200x800px)');
    expect(p.plainBody).not.toContain('위치:');
    expect(p.blocks.filter((b) => b.type === 'quote')).toHaveLength(2);
  });

  it('줄 사이 빈 줄 1개, 문단 사이 2개, 수치 나열은 붙인다', () => {
    const md = renderDraft(good(), [3, 5]);
    expect(md).toContain('열었어요.\n\n예금금리');
    expect(md).toContain('싶었죠.\n\n\n가나은행이');
    expect(md).toContain('3.0%\n다라은행');
    expect(md).not.toMatch(/\n{4}/);
  });

  it('고친 단계만 덮어쓰고 나머지는 그대로 둔다', () => {
    const d = mergeDraft(good(), { stages: { '8': [{ lines: ['새 줄'] }] } });
    expect(d.stages[7]).toEqual([{ data: false, lines: ['새 줄'] }]);
    expect({ ...d, stages: 0 }).toEqual({ ...good(), stages: 0 });
    expect(d.stages.slice(0, 7)).toEqual(good().stages.slice(0, 7));
  });

  it('자리가 비는 원고는 거절한다', () => {
    const bad = (over: object) => () => mergeDraft(null, { ...GOOD, ...over });
    expect(bad({ images: [] })).toThrow('images');
    expect(bad({ quotes: ['하나'] })).toThrow('quotes');
    expect(bad({ stages: { '1': GOOD.stages['1'] } })).toThrow('stages.2');
  });
});
