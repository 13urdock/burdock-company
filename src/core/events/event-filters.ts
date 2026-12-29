/**
 * 알림 스팸을 막는 두 장치. 둘 다 순수 클래스(시간을 인자로 받음)라 단독 테스트가 된다.
 */

/** 같은 key 를 ttl 안에 다시 받으면 버린다. 오래된 key 는 상한(max)을 넘으면 앞에서부터 지운다 */
export class DedupeWindow {
  private readonly seenAt = new Map<string, number>();

  constructor(
    private readonly ttlMs: number,
    private readonly max = 5000,
  ) {}

  /** 처음 보는(또는 ttl 이 지난) key 면 기록하고 true. 중복이면 false */
  accept(key: string, now: number): boolean {
    const prev = this.seenAt.get(key);
    if (prev !== undefined && now - prev < this.ttlMs) return false;
    this.seenAt.delete(key); // 순서를 최신으로
    this.seenAt.set(key, now);
    while (this.seenAt.size > this.max) {
      const oldest = this.seenAt.keys().next().value as string;
      this.seenAt.delete(oldest);
    }
    return true;
  }

  /** 재시작 후 복원용 */
  snapshot(): [string, number][] {
    return [...this.seenAt.entries()];
  }

  restore(entries: [string, number][], now: number) {
    for (const [k, t] of entries)
      if (now - t < this.ttlMs) this.seenAt.set(k, t);
  }
}

/** topic 마다 windowMs 동안 최대 limit 건. 넘치면 버리고, 몇 건 버렸는지 센다 */
export class TopicRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly dropped = new Map<string, number>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  accept(topic: string, now: number): boolean {
    const recent = (this.hits.get(topic) ?? []).filter(
      (t) => now - t < this.windowMs,
    );
    if (recent.length >= this.limit) {
      this.hits.set(topic, recent);
      this.dropped.set(topic, (this.dropped.get(topic) ?? 0) + 1);
      return false;
    }
    recent.push(now);
    this.hits.set(topic, recent);
    return true;
  }

  /** 버린 건수를 읽고 0 으로 되돌린다 (다음 알림에 "N건 생략" 을 붙일 때) */
  takeDropped(topic: string): number {
    const n = this.dropped.get(topic) ?? 0;
    this.dropped.delete(topic);
    return n;
  }
}

/** 연속 실패 횟수 → 다음 대기 시간. 1회 실패: base×2, 2회: ×4 ... 최대 maxMs */
export function backoffMs(
  baseMs: number,
  failures: number,
  maxMs: number,
): number {
  if (failures <= 0) return baseMs;
  return Math.min(maxMs, baseMs * 2 ** Math.min(failures, 16));
}
