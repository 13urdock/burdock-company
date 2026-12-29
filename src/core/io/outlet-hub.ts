import { Injectable, Logger } from '@nestjs/common';
import type { Channel } from '../channel/channel.types';
import type { TopicKey } from '../router/router.types';
import type { Outlet } from './io.types';

/**
 * 연결된 출구들의 모음. 스케줄·이벤트·알림은 어떤 화면이 있는지 모르고 여기로 보낸다.
 * 화면이 여러 개면 모두에게 보낸다. 하나가 실패해도 나머지는 보내고, 전부 실패하면 throw.
 */
@Injectable()
export class OutletHub {
  private readonly logger = new Logger('Outlet');
  private readonly outlets: Outlet[] = [];
  private waiting: (() => void)[] = [];

  /** 화면이 보낼 준비를 마쳤을 때 한 번 부른다 */
  register(outlet: Outlet): void {
    this.outlets.push(outlet);
    const waiting = this.waiting;
    this.waiting = [];
    for (const fn of waiting) fn();
  }

  /** 보낼 곳이 하나라도 생기면 실행한다 (이미 있으면 바로) */
  whenReady(fn: () => void): void {
    if (this.outlets.length) fn();
    else this.waiting.push(fn);
  }

  push(topic: TopicKey | null): Channel {
    return {
      kind: 'oneway',
      id: '',
      send: (text) => this.toAll((o) => o.push(topic).send(text)),
      ask: () => Promise.resolve({ status: 'unsupported' }),
    };
  }

  alert(text: string): Promise<void> {
    if (!this.outlets.length) return Promise.resolve(); // 로그는 AlertNotifier 가 이미 남겼다
    return this.toAll((o) => o.alert(text));
  }

  private async toAll(fn: (o: Outlet) => Promise<void>): Promise<void> {
    if (!this.outlets.length) throw new Error('연결된 화면이 없음');
    const results = await Promise.allSettled(
      this.outlets.map(async (o) => fn(o)),
    );
    const errors = results.flatMap((r, i) =>
      r.status === 'rejected'
        ? [{ id: this.outlets[i].id, reason: r.reason as unknown }]
        : [],
    );
    if (errors.length === results.length) throw errors[0].reason;
    for (const e of errors)
      this.logger.error(`${e.id} 전송 실패: ${String(e.reason)}`);
  }
}
