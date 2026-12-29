import { AgentRoute } from '../agent/agent.types';
import { BUILTIN_INTENTS, Intent, TopicKey, isTopicKey } from './router.types';

/**
 * ★ command map — 의도 → 처리 방식.
 *  - agent: 등록된 스킬(봇)을 topic 채널에서 실행. 봇이 자기 파일의 route 로 선언한다
 *  - memo : 회고 메모로 저장 (라우터 기본 동작)
 *  - chat : #메인 에서 바로 답
 *  - gap  : 처리할 코드가 없음 → CapabilityGapService (2단계: 명세 카드 + 승인 코딩)
 *
 * capability 는 분류 프롬프트에 그대로 들어간다. 봇이 할 수 있는 일을 정확히 적어야
 * LLM 이 "있는 봇이지만 이 요청은 못 함(supported=false)"을 판단할 수 있다.
 */
export type Route =
  | { kind: 'agent'; agentId: string; topic: TopicKey; capability: string }
  | { kind: 'memo'; capability: string }
  | { kind: 'chat'; capability: string }
  | { kind: 'gap'; topic: TopicKey; capability: string };

export type RouteTable = Record<Intent, Route>;

/** 라우터 고정 동작. 같은 intent 를 선언한 스킬이 등록되면 스킬이 이긴다 (예: research 스킬 → 접수 카드 대신 실행) */
const BUILTIN_ROUTES: Record<(typeof BUILTIN_INTENTS)[number], Route> = {
  memo: {
    kind: 'memo',
    capability:
      '오늘 있었던 일·느낀 점을 회고용 메모로 저장. 정리·조회 요청이 아니라 기록 자체.',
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

/** 스킬 선언을 가진 봇 (Agent 의 일부만 필요 → 스크립트에서도 쓰기 쉽게) */
export interface RoutedAgentLike {
  id: string;
  route?: AgentRoute;
}

/**
 * 등록된 봇들의 route + 고정 동작 → 의도 테이블.
 * 순서: 스킬들(등록 순) → 고정 동작. chat 은 항상 마지막 (애매하면 chat).
 */
export function buildRoutes(agents: readonly RoutedAgentLike[]): RouteTable {
  const table: RouteTable = {};
  for (const a of agents) {
    if (!a.route) continue;
    const { intent, topic, capability } = a.route;
    if (!/^[a-z][a-z0-9-]*$/.test(intent))
      throw new Error(
        `${a.id}: intent 는 영어 소문자 kebab-case 여야 함 (${intent})`,
      );
    if (!isTopicKey(topic))
      throw new Error(`${a.id}: 알 수 없는 topic "${topic}"`);
    table[intent] = { kind: 'agent', agentId: a.id, topic, capability };
  }
  for (const intent of BUILTIN_INTENTS) {
    if (!table[intent]) table[intent] = BUILTIN_ROUTES[intent];
  }
  // chat 을 맨 뒤로 (프롬프트에서 "나머지는 chat" 이 자연스럽게 읽히도록)
  const { chat, ...rest } = table;
  return { ...rest, chat };
}

/** 봇 id → 결과 채널. 명령어(!회고 등)를 #메인 에서 직접 쳤을 때 사용 */
export function agentTopic(table: RouteTable, agentId: string): TopicKey {
  for (const r of Object.values(table))
    if (r.kind === 'agent' && r.agentId === agentId) return r.topic;
  return 'main';
}

/** 대화 봇에게 알려줄 "할 수 있는 일" 목록. commandsOf: 봇 id → 그 봇의 명령어 */
export function describeCapabilities(
  table: RouteTable,
  commandsOf: (agentId: string) => string[] = () => [],
): string {
  return Object.entries(table)
    .filter(([intent]) => intent !== 'chat')
    .map(([, r]) => {
      const commands = r.kind === 'agent' ? commandsOf(r.agentId) : [];
      return `- ${r.capability}${commands.length ? ` (명령어: ${commands.join(', ')})` : ''}`;
    })
    .join('\n');
}
