import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { AgentStateService } from '../state/agent-state.service';
import { EventBus } from './event-bus.service';
import { Watcher, WatcherContext } from './event.types';
import { backoffMs } from './event-filters';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export const WATCHERS = Symbol('WATCHERS');

/**
 * 감시자 실행기. 감시자마다 타이머를 하나씩 돌린다.
 * - 겹침 방지: 앞 poll 이 끝나야 다음 타이머를 건다 (setInterval 대신 setTimeout 연쇄)
 * - 격리: 한 감시자가 throw 해도 다른 감시자는 그대로
 * - 백오프: 연속 실패하면 대기 시간을 2배씩 늘린다 (API 장애 때 계속 두드리지 않게)
 * - 연속 3회 실패하면 'system.watcher-failed' 이벤트를 한 번 발행 → #알림
 */
@Injectable()
export class WatcherService implements OnModuleDestroy {
  private readonly logger = new Logger('Watcher');
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly failures = new Map<string, number>();
  private stopped = false;

  constructor(
    @Inject(WATCHERS) private readonly watchers: Watcher[],
    private readonly bus: EventBus,
    private readonly state: AgentStateService,
  ) {}

  start() {
    if (settings.watchers.disabled) {
      this.logger.log('감시자 꺼짐 (WATCHERS_DISABLED=1)');
      return;
    }
    const ids = new Set<string>();
    for (const w of this.watchers) {
      if (ids.has(w.id)) throw new Error(`감시자 id 중복: ${w.id}`);
      ids.add(w.id);
      const reason = w.disabledReason?.() ?? null;
      if (reason) {
        this.logger.warn(`  - ${w.id}: 꺼짐 (${reason})`);
        continue;
      }
      this.logger.log(`  - ${w.id}: ${Math.round(w.intervalMs / 1000)}초마다`);
      this.schedule(w, 0);
    }
    this.logger.log(`감시자 ${this.timers.size}개 시작`);
  }

  onModuleDestroy() {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
  }

  /** 수동 1회 실행 (스크립트·테스트용) */
  async pollOnce(w: Watcher): Promise<number> {
    const drafts = await w.poll(this.context(w));
    let sent = 0;
    for (const d of drafts) {
      if (
        await this.bus.publish({
          ...d,
          source: `watcher:${w.id}`,
          at: new Date(),
        })
      )
        sent++;
    }
    return sent;
  }

  private schedule(w: Watcher, delayMs: number) {
    if (this.stopped) return;
    this.timers.set(
      w.id,
      setTimeout(() => void this.tick(w), delayMs),
    );
  }

  private async tick(w: Watcher) {
    try {
      await this.pollOnce(w);
      this.failures.set(w.id, 0);
      this.schedule(w, w.intervalMs);
    } catch (e) {
      const n = (this.failures.get(w.id) ?? 0) + 1;
      this.failures.set(w.id, n);
      const wait = backoffMs(
        w.intervalMs,
        n,
        Math.max(settings.watchers.maxBackoffMs, w.intervalMs),
      );
      this.logger.error(
        `${w.id} 실패 ${n}회째: ${errorMessage(e)} → ${Math.round(wait / 1000)}초 뒤 재시도`,
      );
      if (n === settings.watchers.alertAfterFailures) {
        await this.bus
          .publish({
            topic: 'system.watcher-failed',
            key: `${w.id}:${new Date().toISOString().slice(0, 13)}`,
            payload: {
              watcher: w.id,
              failures: n,
              error: errorMessage(e),
            },
            source: 'watcher-service',
            at: new Date(),
          })
          .catch(() => undefined);
      }
      this.schedule(w, wait);
    }
  }

  private context(w: Watcher): WatcherContext {
    const agentId = `watcher:${w.id}`;
    return {
      store: {
        get: (key) => this.state.get(agentId, 'system', key),
        set: (key, value) => this.state.set(agentId, 'system', key, value),
      },
      now: () => new Date(),
      log: (m) => this.logger.log(`[${w.id}] ${m}`),
    };
  }
}
