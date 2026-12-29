import { EnvReader } from './env-reader';

describe('EnvReader.oneOf', () => {
  const read = (v?: string) =>
    new EnvReader({ K: v }).oneOf('K', ['api', 'subscription'], '');
  it('비우면 첫 값, 모르는 값이면 짐작하지 않고 멈춘다', () => {
    expect(read()).toBe('api');
    expect(read('subscription')).toBe('subscription');
    expect(() => read('subscriptoin')).toThrow('api 또는 subscription');
  });
});
