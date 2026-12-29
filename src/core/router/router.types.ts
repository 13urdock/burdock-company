/**
 * #메인 에서 받은 메시지를 LLM 이 분류한 의도.
 * 고정 의도는 라우터 자신이 처리하는 것뿐이다. 나머지(reflection, reflection-lookup …)는
 * 각 봇이 자기 파일의 route 로 선언한다 → route-table.ts 의 buildRoutes 가 합친다.
 */
export const BUILTIN_INTENTS = [
  'memo', // 회고용 메모 기록 ("오늘 ~했다")
  'code', // 코딩·기능 구현 요청 (담당 스킬이 없으면 접수 카드)
  'research', // 조사·리서치 요청 (담당 스킬이 없으면 접수 카드)
  'chat', // 일반 대화 (#메인 에서 바로 답)
] as const;
export type Intent = string;

/** 결과가 올라가는 주제 채널. 실제 자리는 화면마다 다르다 (Discord 는 settings.discord.channels). */
export const TOPICS = [
  'main',
  'reflection',
  'dev',
  'research',
  'alert',
  'study',
  'crypto', // 코인 알림 (이벤트 비서)
  'notify', // 노션 변화 등 비서 알림
  'blog', // 원고 하나 = 게시판(포럼) 글 하나
] as const;
export type TopicKey = (typeof TOPICS)[number];

export function isTopicKey(v: string): v is TopicKey {
  return (TOPICS as readonly string[]).includes(v);
}

/** 사람이 부르지 않은 실행의 결과가 갈 자리. 선언이 없으면 null (화면이 대신할 곳을 고른다) */
export function outputTopic(agent: {
  route?: { topic: string };
  outputTopic?: string;
}): TopicKey | null {
  const topic = agent.route?.topic ?? agent.outputTopic;
  return topic && isTopicKey(topic) ? topic : null;
}

export interface Classification {
  intent: Intent;
  /** 담당 에이전트가 이 요청을 지금 코드로 처리할 수 있는가 (예: 다른 날짜 회고 정리 → false) */
  supported: boolean;
  /** 요청 한 줄 요약 (포인터·명세 카드에 사용) */
  summary: string;
}
