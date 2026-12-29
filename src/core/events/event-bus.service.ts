import { Injectable, Logger } from '@nestjs/common';
import { AgentStateService } from '../state/agent-state.service';
import { AgentEvent } from './event.types';
import { DedupeWindow, TopicRateLimiter } from './event-filters';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export type EventListener = (
  event: AgentEvent,
  droppedBefore: number,
) => Promise<void> | void;

const STATE_ID = 'event-bus';
const STATE_USER = 'system';
const STATE_KEY = 'dedupe';

/**
 * 이벤트 버스. 출처(감시자·웹훅)가 publish 하면 중복·과다를 거른 뒤 구독자(디스패처)에게 넘긴다.
 * - 중복 제거: 같은 key 는 EVENT_DEDUPE_HOURS(기본 24h) 동안 한 번만. 재시작해도 기억하도록 AgentState 에 저장
 * - 스팸 제한: topic 당 1시간에 EVENT_RATE_LIMIT(기본 6)건. 넘친 건 버리고, 다음 알림에 버린 수를 알려준다
 */
@Injectable()
export class EventBus {
  private readonly logger = new Logger('EventBus');
  private readonly dedupe = new DedupeWindow(settings.events.dedupeMs);
  private readonly limiter = new TopicRateLimiter(
    settings.events.rateLimit, // topic 당
    settings.events.rateWindowMs,
  );
  private readonly listeners: EventListener[] = [];
  private restored: Promise<void> | null = null;

  constructor(private readonly state: AgentStateService) {}

  subscribe(fn: EventListener) {
    this.listeners.push(fn);
  }

  /** @returns 구독자에게 넘겼으면 true, 걸러졌으면 false */
  async publish(event: AgentEvent): Promise<boolean> {
    await this.restore();
    const now = event.at.getTime();
    if (!this.dedupe.accept(`${event.topic}|${event.key}`, now)) {
      this.logger.debug(`중복 무시 ${event.topic} ${event.key}`);
      return false;
    }
    await this.persist();
    if (!this.limiter.accept(event.topic, now)) {
      this.logger.warn(`과다 알림 생략 ${event.topic} ${event.key}`);
      return false;
    }
    const dropped = this.limiter.takeDropped(event.topic);
    this.logger.log(
      `이벤트 ${event.topic} ${event.key} (from ${event.source})`,
    );
    for (const fn of this.listeners) {
      try {
        await fn(event, dropped);
      } catch (e) {
        // 구독자 하나가 터져도 다른 구독자·출처는 계속 돈다
        this.logger.error(`구독자 실패 ${event.topic}: ${errorMessage(e)}`);
      }
    }
    return true;
  }

  private restore(): Promise<void> {
    this.restored ??= this.state
      .get<[string, number][]>(STATE_ID, STATE_USER, STATE_KEY)
      .then((rows) => this.dedupe.restore(rows ?? [], Date.now()))
      .catch((e) =>
        this.logger.warn(
          `중복 기록 복원 실패(빈 상태로 시작): ${errorMessage(e)}`,
        ),
      );
    return this.restored;
  }

  private async persist() {
    try {
      await this.state.set(
        STATE_ID,
        STATE_USER,
        STATE_KEY,
        this.dedupe.snapshot(),
      );
    } catch (e) {
      // 저장 실패는 알림을 막지 않는다. 최악의 경우 재시작 후 같은 알림이 한 번 더 온다
      this.logger.warn(`중복 기록 저장 실패: ${errorMessage(e)}`);
    }
  }
}
