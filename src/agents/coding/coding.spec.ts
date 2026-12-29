import { validateSpec } from './coding.prompt';
import { parseLastJson } from './claude-code.runner';
import { branchName } from './worktree';

describe('coding', () => {
  it('명세 검증 + slug 정리', () => {
    const s = validateSpec({
      title: 'T',
      slug: 'Add Tag Count!',
      goal: 'G',
      changes: ['c'],
      acceptance: ['a'],
    });
    expect(s.slug).toBe('add-tag-count');
    expect(s.verify).toEqual([]);
    expect(() =>
      validateSpec({
        title: 'T',
        slug: 'x',
        goal: 'G',
        changes: [],
        acceptance: ['a'],
      }),
    ).toThrow();
  });
  it('claude -p JSON: 경고 줄이 앞에 있어도 마지막 객체', () => {
    expect(parseLastJson('{"result":"hi","is_error":false}')).toMatchObject({
      result: 'hi',
    });
    expect(parseLastJson('warning: x\n{"result":"ok"}')).toMatchObject({
      result: 'ok',
    });
    expect(parseLastJson('')).toBeNull();
    expect(parseLastJson('not json')).toBeNull();
  });
  it('브랜치 이름', () => {
    expect(branchName('add-x', '2026-12-10')).toBe('bot/20261210-add-x');
  });
});
