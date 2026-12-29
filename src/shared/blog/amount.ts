/** 원고 속 숫자. 환산이 맞는지, 자료에 있는 숫자인지 코드로 확인하는 데 쓴다 */

const UNITS: Record<string, number> = { 조: 1e12, 억: 1e8, 만: 1e4, 천: 1e3 };

/** '87만 4천원' → 874000, '-19.6%' → 19.6. 부호는 보지 않는다. 숫자가 없으면 NaN */
export function parseAmount(text: string): number {
  const parts = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([조억만천]*)/g)];
  if (!parts.length) return NaN;
  return parts.reduce((sum, [, digits, units]) => {
    const n = Number(digits.replace(/,/g, ''));
    return sum + [...units].reduce((v, u) => v * UNITS[u], n);
  }, 0);
}

/** 사칙연산과 괄호만 계산한다. 다른 글자가 있으면 throw */
export function calculate(expr: string): number {
  const tokens = expr.replace(/,/g, '').match(/\d+(?:\.\d+)?|[^\s]/g) ?? [];
  let i = 0;
  const factor = (): number => {
    const t = tokens[i++];
    if (t === '-') return -factor();
    if (t === '(') {
      const v = sum();
      if (tokens[i++] !== ')') throw new Error('괄호가 안 맞음');
      return v;
    }
    if (!/^\d/.test(t ?? '')) throw new Error(`계산식이 아님: "${t ?? ''}"`);
    return Number(t);
  };
  const product = (): number => {
    let v = factor();
    while (tokens[i] === '*' || tokens[i] === '/')
      v = tokens[i++] === '*' ? v * factor() : v / factor();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === '+' || tokens[i] === '-')
      v = tokens[i++] === '+' ? v + product() : v - product();
    return v;
  };
  const result = sum();
  if (i < tokens.length) throw new Error(`계산식이 아님: "${tokens[i]}"`);
  return result;
}

/** 글에 나온 숫자들. '1,346.78' 과 '1346.78' 은 같은 숫자 */
export function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) =>
    String(Number(n.replace(/,/g, ''))),
  );
}
