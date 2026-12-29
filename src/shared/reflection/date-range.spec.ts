import {
  checkRange,
  defaultRange,
  hasNoDateHint,
  parseCategoryFilter,
  parseDateRange,
} from './date-range';

// 2026-12-09 = 수요일
const TODAY = '2026-12-09';
const p = (t: string, today = TODAY) => {
  const r = parseDateRange(t, today);
  return r && [r.from, r.to];
};

describe('parseDateRange', () => {
  it('상대 표현', () => {
    expect(p('오늘 회고')).toEqual([TODAY, TODAY]);
    expect(p('어제 회고 보여줘')).toEqual(['2026-12-08', '2026-12-08']);
    expect(p('그저께')).toEqual(['2026-12-07', '2026-12-07']);
    expect(p('3일 전')).toEqual(['2026-12-06', '2026-12-06']);
    expect(p('최근 3일')).toEqual(['2026-12-07', TODAY]);
  });

  it('주 단위는 월요일 시작', () => {
    expect(p('이번 주')).toEqual(['2026-12-07', TODAY]);
    expect(p('지난주 회고 보여줘')).toEqual(['2026-11-30', '2026-12-06']);
    expect(p('저번 주')).toEqual(['2026-11-30', '2026-12-06']);
    // 일요일이 오늘이면 이번 주 = 그 주 월요일부터
    expect(p('이번주', '2026-12-13')).toEqual(['2026-12-07', '2026-12-13']);
  });

  it('달 단위', () => {
    expect(p('이번 달')).toEqual(['2026-12-01', TODAY]);
    expect(p('지난달')).toEqual(['2026-11-01', '2026-11-30']);
    expect(p('11월 회고')).toEqual(['2026-11-01', '2026-11-30']);
    expect(p('지난달', '2027-01-15')).toEqual(['2026-12-01', '2026-12-31']);
  });

  it('절대 날짜 하나', () => {
    expect(p('2026-12-01')).toEqual(['2026-12-01', '2026-12-01']);
    expect(p('12/1')).toEqual(['2026-12-01', '2026-12-01']);
    expect(p('12월 1일에 뭐 배웠다고 했지?')).toEqual([
      '2026-12-01',
      '2026-12-01',
    ]);
  });

  it('연도 없는 날짜가 미래면 작년', () => {
    expect(p('12/28', '2027-01-03')).toEqual(['2026-12-28', '2026-12-28']);
  });

  it('범위', () => {
    expect(p('12/1~12/7')).toEqual(['2026-12-01', '2026-12-07']);
    expect(p('12월 1일부터 12월 3일까지')).toEqual([
      '2026-12-01',
      '2026-12-03',
    ]);
    expect(p('2026-12-05 ~ 2026-12-01')).toEqual(['2026-12-01', '2026-12-05']);
    expect(p('12/5부터')).toEqual(['2026-12-05', TODAY]);
    expect(p('12/28~1/3', '2027-01-05')).toEqual(['2026-12-28', '2027-01-03']);
  });

  it('없는 날짜·날짜 표현 없음 → null', () => {
    expect(p('2/30')).toBeNull();
    expect(p('회고 보여줘')).toBeNull();
    expect(p('크리스마스 즈음')).toBeNull();
  });
});

describe('hasNoDateHint', () => {
  it('기간 말이 없으면 true', () => {
    expect(hasNoDateHint('')).toBe(true);
    expect(hasNoDateHint('저장된 회고 보여줘')).toBe(true);
    expect(hasNoDateHint('배운 것만 보여줘')).toBe(true);
  });
  it('해석 못 한 말이 남으면 false (→ LLM)', () => {
    expect(hasNoDateHint('크리스마스 즈음 회고')).toBe(false);
  });
});

describe('checkRange', () => {
  it('미래는 오늘까지로 자름', () => {
    expect(
      checkRange({ from: '2026-12-01', to: '2026-12-31', label: '' }, TODAY),
    ).toEqual({
      range: { from: '2026-12-01', to: TODAY, label: '' },
    });
  });
  it('너무 긴 범위·미래 시작은 거절', () => {
    expect(
      'error' in
        checkRange({ from: '2026-01-01', to: TODAY, label: '' }, TODAY),
    ).toBe(true);
    expect(
      'error' in
        checkRange({ from: '2026-12-10', to: '2026-12-11', label: '' }, TODAY),
    ).toBe(true);
  });
  it('기본값은 최근 7일', () => {
    expect(defaultRange(TODAY)).toMatchObject({
      from: '2026-12-03',
      to: TODAY,
    });
  });
});

describe('parseCategoryFilter', () => {
  it('분류 단어 → Notion 값', () => {
    expect(parseCategoryFilter('지난주 배운 것만')).toEqual(['learned']);
    expect(parseCategoryFilter('문제랑 잘한 것')).toEqual(['problem', 'keep']);
    expect(parseCategoryFilter('지난주')).toEqual([]);
  });
});
