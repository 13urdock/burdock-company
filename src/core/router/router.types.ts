/** #메인 에서 받은 메시지를 LLM 이 분류한 의도. */
export const INTENTS = [
  'reflection', // 회고 정리 실행 (오늘 메모 → 정리 → Notion)
  'memo', // 회고용 메모 기록 ("오늘 ~했다")
  'code', // 코딩·기능 구현 요청
  'research', // 조사·리서치 요청
  'chat', // 일반 대화 (#메인 에서 바로 답)
] as const;
export type Intent = (typeof INTENTS)[number];

/** 결과가 올라가는 주제 채널. 실제 ID 는 .env (topic-channels.ts). */
export const TOPICS = ['main', 'reflection', 'dev', 'research', 'alert'] as const;
export type TopicKey = (typeof TOPICS)[number];

export interface Classification {
  intent: Intent;
  /** 담당 에이전트가 이 요청을 지금 코드로 처리할 수 있는가 (예: 다른 날짜 회고 → false) */
  supported: boolean;
  /** 요청 한 줄 요약 (포인터·명세 카드에 사용) */
  summary: string;
  /** intent 가 chat 일 때만 채워지는 답변 */
  reply: string;
}
