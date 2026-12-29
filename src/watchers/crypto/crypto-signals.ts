import { settings } from '../../config/settings';

/**
 * 코인 신호 판정 (순수 함수). 네트워크·DB 없이 숫자만 받아서 "알릴 변화" 를 고른다.
 * 분석·학습용 알림만 만든다. 주문·매매 코드는 이 프로젝트에 두지 않는다.
 */

/** [시각(ms), 시가, 고가, 저가, 종가, 거래량] — CCXT fetchOHLCV 형식 */
export type Candle = [number, number, number, number, number, number];

export type RsiZone = 'overbought' | 'oversold' | 'neutral';
export type SignalKind = 'overbought' | 'oversold' | 'surge' | 'plunge';

export interface CryptoSignal {
  symbol: string;
  kind: SignalKind;
  /** 중복 제거 키 */
  key: string;
  price: number;
  rsi: number;
  change24h: number;
  high24h: number;
  low24h: number;
  candleTime: string;
}

export interface SignalOptions {
  rsiPeriod: number; // 14
  overbought: number; // 70
  oversold: number; // 30
  movePct: number; // 24시간 등락 알림 기준 (5 = ±5%)
  candlesPerDay: number; // 1h 봉이면 24
}

export const DEFAULT_SIGNAL_OPTIONS: SignalOptions = {
  ...settings.crypto.signal,
  candlesPerDay: 24,
};

/**
 * RSI (Wilder 방식). 첫 period 개 변화의 평균으로 시작해서 이후는 (이전×(n-1)+이번)/n 으로 평활.
 * 값이 period+1 개보다 적으면 null.
 */
export function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

export function zoneOf(value: number, o: SignalOptions): RsiZone {
  if (value >= o.overbought) return 'overbought';
  if (value <= o.oversold) return 'oversold';
  return 'neutral';
}

/** 아직 안 닫힌 마지막 봉은 뺀다 (값이 계속 바뀌어서 신호가 깜빡이지 않게) */
export function closedCandles(
  candles: Candle[],
  timeframeMs: number,
  now: number,
): Candle[] {
  const last = candles[candles.length - 1];
  return last && last[0] + timeframeMs > now ? candles.slice(0, -1) : candles;
}

/**
 * 판정 규칙:
 * - RSI 구간이 "바뀌는 순간" 에만 알린다 (과매수 구간에 머무는 동안 매시간 알리지 않게).
 *   prevZone 이 null(처음 보는 종목)이면 기준만 잡고 알리지 않는다.
 * - 24시간 등락이 ±movePct 이상이면 알린다. 같은 방향은 하루(dayKey)에 한 번 (키로 중복 제거).
 */
export function detectSignals(
  symbol: string,
  candles: Candle[],
  prevZone: RsiZone | null,
  dayKey: string,
  o: SignalOptions = DEFAULT_SIGNAL_OPTIONS,
): { signals: CryptoSignal[]; zone: RsiZone | null } {
  const closes = candles.map((c) => c[4]);
  const value = rsi(closes, o.rsiPeriod);
  if (value === null || closes.length <= o.candlesPerDay)
    return { signals: [], zone: prevZone };

  const last = candles[candles.length - 1];
  const dayAgo = closes[closes.length - 1 - o.candlesPerDay];
  const window = candles.slice(-o.candlesPerDay);
  const base = {
    symbol,
    price: last[4],
    rsi: round(value, 1),
    change24h: round((last[4] / dayAgo - 1) * 100, 2),
    high24h: Math.max(...window.map((c) => c[2])),
    low24h: Math.min(...window.map((c) => c[3])),
    candleTime: new Date(last[0]).toISOString(),
  };

  const signals: CryptoSignal[] = [];
  const zone = zoneOf(value, o);
  if (prevZone !== null && zone !== prevZone && zone !== 'neutral') {
    signals.push({
      ...base,
      kind: zone,
      key: `${symbol}:${zone}:${base.candleTime}`,
    });
  }
  if (Math.abs(base.change24h) >= o.movePct) {
    const kind: SignalKind = base.change24h > 0 ? 'surge' : 'plunge';
    signals.push({ ...base, kind, key: `${symbol}:${kind}:${dayKey}` });
  }
  return { signals, zone };
}

function round(n: number, digits: number) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
