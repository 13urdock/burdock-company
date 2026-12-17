import { backoffMs, DedupeWindow, TopicRateLimiter } from './event-filters';
import { topicMatches } from '../agent/agent.registry';

describe('DedupeWindow', () => {
  it('같은 key 는 ttl 안에서 한 번만 통과', () => {
    const d = new DedupeWindow(1000);
    expect(d.accept('a', 0)).toBe(true);
    expect(d.accept('a', 500)).toBe(false);
    expect(d.accept('a', 1500)).toBe(true);
  });
  it('상한을 넘으면 가장 오래된 key 부터 잊는다', () => {
    const d = new DedupeWindow(10_000, 2);
    d.accept('a', 0);
    d.accept('b', 1);
    d.accept('c', 2);
    expect(d.accept('a', 3)).toBe(true);
    expect(d.accept('c', 4)).toBe(false);
  });
  it('snapshot → restore 하면 재시작 뒤에도 중복을 막고, 만료된 건 버린다', () => {
    const d = new DedupeWindow(1000);
    d.accept('old', 0);
    d.accept('new', 900);
    const r = new DedupeWindow(1000);
    r.restore(d.snapshot(), 1200);
    expect(r.accept('new', 1300)).toBe(false);
    expect(r.accept('old', 1300)).toBe(true);
  });
});

describe('TopicRateLimiter', () => {
  it('topic 별로 window 안 limit 건까지만, 버린 수를 센다', () => {
    const l = new TopicRateLimiter(2, 1000);
    expect(l.accept('x', 0)).toBe(true);
    expect(l.accept('x', 10)).toBe(true);
    expect(l.accept('x', 20)).toBe(false);
    expect(l.accept('y', 20)).toBe(true);
    expect(l.takeDropped('x')).toBe(1);
    expect(l.takeDropped('x')).toBe(0);
    expect(l.accept('x', 1005)).toBe(true);
  });
});

describe('backoffMs', () => {
  it('실패마다 2배, 상한에서 멈춘다', () => {
    expect(backoffMs(100, 0, 1000)).toBe(100);
    expect(backoffMs(100, 1, 1000)).toBe(200);
    expect(backoffMs(100, 3, 1000)).toBe(800);
    expect(backoffMs(100, 9, 1000)).toBe(1000);
  });
});

describe('topicMatches', () => {
  it('정확히 / 접두어(.*) / 전체(*)', () => {
    expect(topicMatches('crypto.price', 'crypto.price')).toBe(true);
    expect(topicMatches('crypto.*', 'crypto.rsi')).toBe(true);
    expect(topicMatches('crypto.*', 'cryptox.rsi')).toBe(false);
    expect(topicMatches('*', 'anything')).toBe(true);
    expect(topicMatches('crypto.price', 'crypto.rsi')).toBe(false);
  });
});
