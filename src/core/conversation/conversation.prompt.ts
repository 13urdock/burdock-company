/** 오래된 턴을 기존 요약에 합칠 때 (세션 안 압축) */
export const COMPACT_SYSTEM = `너는 대화 기록을 압축하는 도구다.
"기존 요약"과 "새로 밀려난 대화"를 합쳐 하나의 요약으로 다시 쓴다.
- 한국어, 불릿 8개 이내.
- 남길 것: Annie 가 정한 것, 요청한 것, 아직 답이 안 끝난 질문, 고유명사·숫자·설정값.
- 버릴 것: 인사, 맞장구, 이미 끝난 잡담.
- 요약만 출력한다. 머리말 금지.`;

export function compactUserPrompt(
  prevSummary: string | null,
  transcript: string,
): string {
  return `기존 요약:\n${prevSummary?.trim() || '(없음)'}\n\n새로 밀려난 대화:\n${transcript}`;
}

/** 세션이 끝날 때, 다음 세션에 넘길 한 줄 */
export const CARRY_SYSTEM = `너는 끝난 대화 세션을 다음 세션에 넘길 메모로 줄이는 도구다.
한국어 한두 문장(120자 이내)으로, 무엇을 이야기했고 무엇이 남았는지만 쓴다. 메모만 출력한다.`;
