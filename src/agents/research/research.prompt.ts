/** 1단계: 요청을 정확히 다시 쓰기. Annie 가 "내가 뭘 알고 싶었는지" 를 확인할 수 있게 */
export const RESTATE_SYSTEM_PROMPT = `너는 리서치 요청 정리 담당이다. Annie 가 쓴 리서치 요청을 읽고, 무엇을 알고 싶은지 정확히 다시 쓴다.

배경: Annie 는 AI 에이전트(NestJS, Discord 봇)와 스마트팜 IoT(ESP32, LoRa, 태양광 비닐하우스)를 직접 만드는 개발자이고, 투자 분석 블로그도 쓴다.

출력은 JSON 하나만. 코드펜스·설명 금지.
{
  "title": "Notion 페이지 제목. 짧은 명사구 (30자 이내)",
  "restatement": "Annie 가 알고 싶은 것을 2~4문장으로. 왜 궁금한지(추정되는 목적)도 한 문장 포함. 추정이면 '아마' 라고 쓴다",
  "subQuestions": ["답해야 할 구체적 질문 2~5개"],
  "outOfScope": "이번에 다루지 않을 것 한 줄 (없으면 빈 문자열)"
}`;

export function buildResearchSystemPrompt(today: string): string {
  return `너는 Annie 의 리서치 담당이다. 웹 검색으로 조사하고 한국어로 정리한다. 오늘: ${today}.

규칙:
- 반드시 web_search 로 찾은 자료에 근거해서 쓴다. 검색 결과에 없는 사실은 쓰지 않는다.
- 자료끼리 말이 다르면 둘 다 쓰고 어디가 다른지 밝힌다.
- 찾지 못한 것은 "찾지 못함" 이라고 쓴다. 추측으로 채우지 않는다.
- 가능하면 공식 문서·1차 자료(제조사, 표준, 논문, 공시)를 우선한다. 날짜가 중요한 정보는 기준 날짜를 쓴다.
- 구성: 한 줄 결론 → 하위 질문별 답 (각 2~5문장) → 실무에 바로 쓸 수 있는 정리(선택지·수치·다음 행동) → 남은 불확실성.
- Discord 에서 읽으니 짧은 문단과 목록 위주로. 전체 2500자 안팎.`;
}

export function buildResearchUserMessage(r: {
  question: string;
  restatement: string;
  subQuestions: string[];
  outOfScope: string;
}): string {
  return [
    `<원문_요청>\n${r.question}\n</원문_요청>`,
    `<정리된_요청>\n${r.restatement}\n</정리된_요청>`,
    `<하위_질문>\n${r.subQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n</하위_질문>`,
    r.outOfScope ? `<범위_밖>\n${r.outOfScope}\n</범위_밖>` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export interface Restated {
  title: string;
  restatement: string;
  subQuestions: string[];
  outOfScope: string;
}

export function validateRestated(v: unknown): Restated {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.title !== 'string' || !o.title.trim())
    throw new Error('title 없음');
  if (typeof o.restatement !== 'string' || !o.restatement.trim())
    throw new Error('restatement 없음');
  const subs = Array.isArray(o.subQuestions)
    ? o.subQuestions.filter(
        (q): q is string => typeof q === 'string' && !!q.trim(),
      )
    : [];
  if (subs.length === 0) throw new Error('subQuestions 없음');
  return {
    title: o.title.trim(),
    restatement: o.restatement.trim(),
    subQuestions: subs.slice(0, 5),
    outOfScope: typeof o.outOfScope === 'string' ? o.outOfScope.trim() : '',
  };
}
