import {
  Candle,
  closedCandles,
  detectSignals,
  rsi,
  zoneOf,
  DEFAULT_SIGNAL_OPTIONS,
} from './crypto-signals';

const H = 3600_000;
function candles(closes: number[], start = 0): Candle[] {
  return closes.map((c, i) => [start + i * H, c, c * 1.01, c * 0.99, c, 1]);
}

describe('rsi', () => {
  it('값이 부족하면 null', () => {
    expect(rsi([1, 2, 3], 14)).toBeNull();
  });
  it('계속 오르면 100, 계속 내리면 0, 그대로면 50', () => {
    expect(rsi(Array.from({ length: 30 }, (_, i) => 100 + i))).toBe(100);
    expect(rsi(Array.from({ length: 30 }, (_, i) => 100 - i))).toBe(0);
    expect(rsi(Array.from({ length: 30 }, () => 100))).toBe(50);
  });
  it('technicalindicators 라이브러리(RSI.calculate)와 같은 값', () => {
    // 기대값은 technicalindicators@3.1.0 으로 계산한 결과 (소수 2자리 반올림)
    const closes = [
      44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08,
      45.89, 46.03, 45.61, 46.28, 46.28,
    ];
    expect(rsi(closes, 14)!).toBeCloseTo(70.46, 2);
    const wave: number[] = [];
    let x = 100;
    for (let i = 0; i < 200; i++) {
      x *= 1 + Math.sin(i * 1.7) * 0.02;
      wave.push(+x.toFixed(4));
    }
    expect(rsi(wave, 14)!).toBeCloseTo(45.78, 2);
  });
});

describe('closedCandles', () => {
  it('아직 안 닫힌 마지막 봉을 뺀다', () => {
    const cs = candles([1, 2, 3]);
    expect(closedCandles(cs, H, 2 * H + 10)).toHaveLength(2);
    expect(closedCandles(cs, H, 3 * H)).toHaveLength(3);
  });
});

describe('detectSignals', () => {
  const rising = Array.from({ length: 60 }, (_, i) => 100 + i); // RSI 100, 24h +약 15%
  it('처음 보는 종목은 RSI 구간 기준만 잡고 알리지 않는다 (급등락은 알림)', () => {
    const r = detectSignals('BTC/KRW', candles(rising), null, '2026-12-17');
    expect(r.zone).toBe('overbought');
    expect(r.signals.map((s) => s.kind)).toEqual(['surge']);
    expect(r.signals[0].key).toBe('BTC/KRW:surge:2026-12-17');
  });
  it('중립 → 과매수로 바뀌는 순간에만 알린다', () => {
    const o = { ...DEFAULT_SIGNAL_OPTIONS, movePct: 1000 };
    expect(
      detectSignals('X', candles(rising), 'neutral', 'd', o).signals.map(
        (s) => s.kind,
      ),
    ).toEqual(['overbought']);
    expect(
      detectSignals('X', candles(rising), 'overbought', 'd', o).signals,
    ).toEqual([]);
  });
  it('24시간 변화율·고저를 계산한다', () => {
    const closes = [
      ...Array.from({ length: 40 }, () => 100),
      ...Array.from({ length: 24 }, () => 90),
    ];
    const r = detectSignals('X', candles(closes), 'neutral', 'd');
    const plunge = r.signals.find((s) => s.kind === 'plunge')!;
    expect(plunge.change24h).toBe(-10);
    expect(plunge.price).toBe(90);
  });
  it('zoneOf 경계', () => {
    expect(zoneOf(70, DEFAULT_SIGNAL_OPTIONS)).toBe('overbought');
    expect(zoneOf(30, DEFAULT_SIGNAL_OPTIONS)).toBe('oversold');
    expect(zoneOf(50, DEFAULT_SIGNAL_OPTIONS)).toBe('neutral');
  });
});
