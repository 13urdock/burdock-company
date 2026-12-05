import { Intent, TopicKey } from './router.types';

/**
 * ★ command map — 의도 → 처리 방식. 새 봇이 생기면 여기 한 줄을 바꾼다.
 *  - agent: 등록된 에이전트를 topic 채널에서 실행
 *  - memo : 회고 메모로 저장 (기존 동작)
 *  - chat : #메인 에서 바로 답
 *  - gap  : 처리할 코드가 없음 → CapabilityGapHandler (2단계: 명세 카드 + 승인 코딩)
 *
 * capability 는 분류 프롬프트에 그대로 들어간다. 봇이 할 수 있는 일을 정확히 적어야
 * LLM 이 "있는 봇이지만 이 요청은 못 함(supported=false)"을 판단할 수 있다.
 */
export type Route =
  | { kind: 'agent'; agentId: string; topic: TopicKey; capability: string }
  | { kind: 'memo'; capability: string }
  | { kind: 'chat'; capability: string }
  | { kind: 'gap'; topic: TopicKey; capability: string };

export const ROUTES: Record<Intent, Route> = {
  reflection: {
    kind: 'agent',
    agentId: 'reflection',
    topic: 'reflection',
    capability:
      '오늘(오전 5시 기준 하루) 쌓인 메모를 정리해 Notion 일간 회고에 저장. 오늘 것만 가능. 지난 날짜 회고, 주간/월간 회고, 수정·삭제는 불가.',
  },
  memo: {
    kind: 'memo',
    capability: '오늘 있었던 일·느낀 점을 회고용 메모로 저장. 정리 요청이 아니라 기록 자체.',
  },
  code: {
    kind: 'gap',
    topic: 'dev',
    capability: '아직 코딩 에이전트 없음 (항상 supported=false).',
  },
  research: {
    kind: 'gap',
    topic: 'research',
    capability: '아직 리서치 에이전트 없음 (항상 supported=false).',
  },
  chat: {
    kind: 'chat',
    capability: '일반 대화, 질문, 잡담. 무언가를 실행할 필요 없음.',
  },
};

/** 명령어(!회고 등)를 #메인 에서 직접 쳤을 때, 그 봇 결과를 보낼 채널 */
export const AGENT_TOPIC: Record<string, TopicKey> = {
  reflection: 'reflection',
};
