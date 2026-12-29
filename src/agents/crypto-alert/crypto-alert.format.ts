import type { CryptoSignal } from '../../watchers/crypto/crypto-signals';

export type CryptoPayload = CryptoSignal & { exchange: string };

const KIND_LABEL: Record<CryptoSignal['kind'], string> = {
  overbought: '📈 RSI 과매수 구간 진입',
  oversold: '📉 RSI 과매도 구간 진입',
  surge: '🚀 24시간 급등',
  plunge: '🔻 24시간 급락',
};

/** 숫자 부분은 코드가 쓴다 (LLM 이 숫자를 바꾸거나 지어내지 않게) */
export function formatHeader(p: CryptoPayload): string {
  const quote = p.symbol.split('/')[1] ?? '';
  const price = (n: number) =>
    `${n.toLocaleString('ko-KR', { maximumFractionDigits: 8 })} ${quote}`.trim();
  const sign = p.change24h > 0 ? '+' : '';
  return [
    `**${KIND_LABEL[p.kind]} · ${p.symbol}** (${p.exchange})`,
    `현재가 ${price(p.price)} · 24시간 ${sign}${p.change24h}% · RSI(14, 1시간봉) ${p.rsi}`,
    `24시간 고가 ${price(p.high24h)} / 저가 ${price(p.low24h)} · 기준 봉 ${p.candleTime.slice(0, 16).replace('T', ' ')} UTC`,
  ].join('\n');
}

export const DISCLAIMER =
  '_분석·학습용 알림이야. 매수·매도 권유가 아니고, 이 봇은 주문 기능이 없어._';

export const CRYPTO_EXPLAIN_SYSTEM = `너는 코인 기술적 분석을 가르치는 튜터다. 주어진 숫자만 근거로 한국어 반말로 3~4문장 설명한다.
- 이 신호(RSI 구간 진입 또는 24시간 급등락)가 무엇을 뜻하는지, 왜 이 기준을 쓰는지 초보자 눈높이로 설명
- 이 지표 하나만으로 판단하면 안 되는 이유(한계)를 한 문장 포함
- 사거라/팔아라/목표가 같은 매매 권유, 가격 예측은 절대 하지 않는다
- 주어지지 않은 뉴스·숫자를 지어내지 않는다`;
