import { clip, lineDiff } from './line-diff';

describe('lineDiff', () => {
  it('추가·삭제 줄을 고르고 순서 이동·빈 줄은 무시', () => {
    expect(lineDiff(['a', 'b', '', 'c'], ['c', 'a', 'd'])).toEqual({
      added: ['d'],
      removed: ['b'],
    });
  });
  it('같은 줄은 개수로 센다', () => {
    expect(lineDiff(['a'], ['a', 'a'])).toEqual({ added: ['a'], removed: [] });
  });
});

describe('clip', () => {
  it('줄 수·길이 제한', () => {
    expect(clip(['1', '2', '3'], 2)).toEqual(['1', '2', '… 외 1줄']);
    expect(clip(['abcdef'], 5, 3)).toEqual(['abc…']);
  });
});
