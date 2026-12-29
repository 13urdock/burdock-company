import { COLOR_MAP, parseInline, parsePostMd } from './post-md';

const body = (text: string) => parsePostMd(`제목:\n제목\n\n본문:\n${text}`);
const texts = (text: string) =>
  body(text).blocks.map((b) => (b.type === 'line' ? b.plain : b.type));

describe('parsePostMd', () => {
  it('제목·본문·태그를 나눈다', () => {
    const p = parsePostMd(
      '제목:\n(b)오늘(b) 글\n\n본문:\n\n첫 줄\n\n둘째 줄\n\n해시태그:\n#하나 #둘\n',
    );
    expect(p.title).toBe('오늘 글');
    expect(p.blocks.map((b) => b.type === 'line' && b.plain)).toEqual([
      '첫 줄',
      '',
      '둘째 줄',
    ]);
    expect(p.tags).toEqual(['#하나', '#둘']);
  });

  it('본문 중간의 태그: / 제목: / 본문: 줄은 본문이다', () => {
    const lines = ['태그: 이렇게 단다', '제목: 도 글자', '본문: 도', '끝'];
    expect(texts(lines.join('\n'))).toEqual(lines);
    expect(body(lines.join('\n')).tags).toEqual([]);
  });

  it('이미지 자리: 검색, 직접 제작, 키워드 없음', () => {
    expect(
      body(
        '[이미지1 - 전광판]\n검색 키워드: 코스피\n[이미지2]\n검색 키워드: 직접 제작 — 비교표\n[이미지3 - 내 사진]',
      ).blocks,
    ).toEqual([
      expect.objectContaining({ slot: 1, mode: 'search', keyword: '코스피' }),
      expect.objectContaining({ slot: 2, mode: 'make', keyword: '비교표' }),
      expect.objectContaining({ slot: 3, keyword: '', memo: '내 사진' }),
    ]);
  });

  it('홈판 형식의 이미지 표시: 위치 줄은 버리고 직접 제작을 읽는다', () => {
    expect(
      body(
        '[이미지3 — 본문 45% 지점]\n\n위치: “앞 문단”\n\n직접 제작 — 환산표\n[이미지4 — 60%]\n위치: “앞”\n\n다음 문단',
      ).blocks,
    ).toEqual([
      expect.objectContaining({ slot: 3, mode: 'make', keyword: '환산표' }),
      expect.objectContaining({ slot: 4, keyword: '' }),
      expect.objectContaining({ type: 'line', plain: '' }),
      expect.objectContaining({ type: 'line', plain: '다음 문단' }),
    ]);
  });

  it('인용구 안의 서식 표시는 글자만 남긴다', () => {
    expect(body('(인용구3)**중요한** (분홍)말(분홍)').blocks).toEqual([
      { type: 'quote', style: 'quotation_bubble', text: '중요한 말' },
    ]);
  });
});

describe('parseInline', () => {
  it('굵게와 색을 겹쳐 쓸 수 있다', () => {
    expect(parseInline('가(b)나(분홍)다(분홍)(b)라')).toEqual([
      { text: '가' },
      { text: '나', bold: true },
      { text: '다', bold: true, color: COLOR_MAP['분홍'] },
      { text: '라' },
    ]);
  });

  it.each(['(b)짝 없음', '(참고)모르는 표시(참고)', '괄호 (예) 하나'])(
    '%s → 글자 그대로',
    (s) => expect(parseInline(s)).toEqual([{ text: s }]),
  );
});
