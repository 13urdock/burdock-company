import { asArray, errorMessage, isRecord, toText } from './unknown';

it('errorMessage: 무엇이 던져져도 문자열', () => {
  expect(errorMessage(new Error('터짐'))).toBe('터짐');
  expect(errorMessage({ message: '객체' })).toBe('객체');
  expect(errorMessage('문자열')).toBe('문자열');
  expect(errorMessage(undefined)).toBe('undefined');
  expect(errorMessage(null)).toBe('null');
});
it('toText', () => {
  expect(['a', 3, null, undefined, { a: 1 }].map(toText)).toEqual([
    'a',
    '3',
    '',
    '',
    '{"a":1}',
  ]);
});
it('isRecord / asArray', () => {
  expect([{}, null, 'x', undefined].map(isRecord)).toEqual([
    true,
    false,
    false,
    false,
  ]);
  expect(asArray([1])).toEqual([1]);
  expect(asArray('x')).toEqual([]);
});
