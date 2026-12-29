/**
 * 밖에서 온 값(LLM 응답, DB 의 JSON, 외부 프로그램 출력, catch 한 오류)은 모양을 믿을 수 없어 unknown 으로 받는다.
 * 여기 있는 함수로 모양을 확인한 뒤에만 꺼내 쓴다. any 로 받으면 오타나 빠진 값을 컴파일러가 못 잡는다.
 */

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/** 배열이 아니면 빈 배열 */
export function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** 글자로. 비었으면 '', 객체면 '[object Object]' 대신 JSON */
export function toText(v: unknown): string {
  if (typeof v === 'string') return v;
  return v === null || v === undefined ? '' : JSON.stringify(v);
}

/** catch 한 값에서 사람이 읽을 문장. Error 가 아닌 것도 던져질 수 있다 */
export function errorMessage(e: unknown): string {
  return String(isRecord(e) ? (e.message ?? e) : e);
}
