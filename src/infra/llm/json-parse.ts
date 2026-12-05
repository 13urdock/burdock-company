/**
 * LLM 출력에서 JSON 을 꺼낸다. 코드펜스(```json ... ```)가 붙어 와도 처리.
 * 파싱 실패 시 예외를 던진다.
 */
export function parseJsonLoose(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

/**
 * validate 는 unknown → T 변환을 담당하고, 형식이 틀리면 예외를 던진다.
 * (예외 = completeJson 이 재시도할 신호)
 */
export type JsonValidator<T> = (value: unknown) => T;
