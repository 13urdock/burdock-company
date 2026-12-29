import { Injectable } from '@nestjs/common';
import * as ccxt from 'ccxt';
import {
  EventDraft,
  Watcher,
  WatcherContext,
} from '../../core/events/event.types';
import { getDay } from '../../core/time/day-boundary';
import {
  Candle,
  closedCandles,
  CryptoSignal,
  DEFAULT_SIGNAL_OPTIONS,
  detectSignals,
  RsiZone,
} from './crypto-signals';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export const CRYPTO_TOPIC = 'crypto.signal';
// 봉 길이에 맞춘 값들이라 하나만 바꾸면 안 된다 (candlesPerDay 도 함께) → 설정으로 빼지 않는다
const TIMEFRAME = '1h';
const TIMEFRAME_MS = 3600_000;
const CANDLES = 200; // RSI 가 안정되려면 기간(14)보다 넉넉히

/**
 * 코인 시세 감시자. 거래소 "공개" 시세(캔들)만 읽는다.
 * API 키를 아예 넣지 않으므로 잔고·주문 같은 비공개 기능은 호출 자체가 불가능하다 (분석·학습 전용).
 * 설정: settings.crypto
 */
@Injectable()
export class CryptoMarketWatcher implements Watcher {
  readonly id = 'crypto-market';
  readonly intervalMs = settings.crypto.intervalMs;
  private readonly exchangeId = settings.crypto.exchange;
  private readonly symbols = settings.crypto.symbols;
  private exchange: ccxt.Exchange | null = null;

  disabledReason(): string | null {
    if (settings.crypto.disabled) return 'CRYPTO_WATCH_DISABLED=1';
    if (!exchangeClass(this.exchangeId))
      return `모르는 거래소 CRYPTO_EXCHANGE=${this.exchangeId}`;
    return null;
  }

  async poll(
    ctx: WatcherContext,
  ): Promise<EventDraft<CryptoSignal & { exchange: string }>[]> {
    const ex = this.client();
    const dayKey = getDay(ctx.now()).dateString;
    const drafts: EventDraft<CryptoSignal & { exchange: string }>[] = [];
    const errors: string[] = [];

    // 한 종목이 실패해도(상장폐지·오타) 나머지는 본다. 전부 실패하면 throw → 실행기가 백오프
    for (const symbol of this.symbols) {
      try {
        const raw = (await ex.fetchOHLCV(
          symbol,
          TIMEFRAME,
          undefined,
          CANDLES,
        )) as Candle[];
        const candles = closedCandles(raw, TIMEFRAME_MS, ctx.now().getTime());
        const zoneKey = `zone:${symbol}`;
        const prev = await ctx.store.get<RsiZone>(zoneKey);
        const { signals, zone } = detectSignals(
          symbol,
          candles,
          prev,
          dayKey,
          DEFAULT_SIGNAL_OPTIONS,
        );
        if (zone && zone !== prev) await ctx.store.set(zoneKey, zone);
        for (const s of signals) {
          drafts.push({
            topic: CRYPTO_TOPIC,
            key: s.key,
            payload: { ...s, exchange: this.exchangeId },
          });
        }
      } catch (e) {
        errors.push(`${symbol}: ${errorMessage(e)}`);
        ctx.log(`${symbol} 조회 실패: ${errorMessage(e)}`);
      }
    }
    if (errors.length === this.symbols.length)
      throw new Error(`모든 종목 조회 실패 — ${errors[0]}`);
    return drafts;
  }

  private client(): ccxt.Exchange {
    if (!this.exchange) {
      const Ctor = exchangeClass(this.exchangeId)!;
      this.exchange = new Ctor({
        enableRateLimit: true,
        timeout: settings.crypto.requestTimeoutMs,
      }); // 키 없음 = 공개 API 만
    }
    return this.exchange;
  }
}

/**
 * 거래소 이름 → CCXT 클래스. ccxt.exchanges 는 타입(객체)과 CommonJS 실행 시 값(이름 배열)이 달라서
 * 모듈에서 같은 이름의 export 를 직접 찾는다 (ccxt.upbit === 'upbit' 클래스).
 */
function exchangeClass(id: string): (new (o: object) => ccxt.Exchange) | null {
  const c = (ccxt as unknown as Record<string, unknown>)[id];
  return typeof c === 'function'
    ? (c as new (o: object) => ccxt.Exchange)
    : null;
}
