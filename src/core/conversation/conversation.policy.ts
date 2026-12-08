import { getDay } from '../time/day-boundary';

/**
 * 대화 기억의 "규칙"만 모아 둔 순수 함수들 (DB·LLM 없음 → 단위 테스트 가능).
 * ConversationService 가 이 규칙을 써서 저장소(Prisma)와 LLM 을 다룬다.
 */

export type TurnRole = 'user' | 'assistant';

export interface TurnLike {
  role: string;
  content: string;
}

/** Anthropic messages 배열의 한 칸 */
export interface ChatMessage {
  role: TurnRole;
  content: string;
}

export const CONVERSATION_POLICY = {
  /** 이만큼 아무 말이 없으면 새 세션 */
  IDLE_MS: 2 * 60 * 60 * 1000,
  /** 하루 경계(5AM) 시각 */
  DAY_START_HOUR: 5,
  /** 원문(요약 안 된) 턴이 이만큼 쌓이면 압축 시작 */
  COMPACT_AT: 24,
  /** 압축 후에도 원문으로 남겨 둘 최근 턴 수 */
  KEEP_RAW: 12,
  /** LLM 에 원문으로 보내는 턴 상한 (압축이 실패해도 이 이상은 안 보냄) */
  MAX_RAW_SENT: 30,
  /** 한 턴 저장 상한 (아주 긴 붙여넣기로 토큰이 폭발하지 않게) */
  MAX_TURN_CHARS: 4000,
  /** 분류기에 참고로 보내는 최근 턴 수 */
  CLASSIFIER_TURNS: 6,
} as const;

/**
 * 세션이 끝났는가: 2시간 무응답이거나, 5AM 하루 경계를 넘었으면 true.
 * (예: 새벽 4:50 대화 → 5:10 메시지 = 다른 하루 → 새 세션)
 */
export function isSessionExpired(lastAt: Date, now: Date): boolean {
  if (now.getTime() - lastAt.getTime() >= CONVERSATION_POLICY.IDLE_MS)
    return true;
  const h = CONVERSATION_POLICY.DAY_START_HOUR;
  return getDay(lastAt, h).dateString !== getDay(now, h).dateString;
}

/**
 * 압축할 턴 고르기. 원문 턴이 COMPACT_AT 이상이면 최근 KEEP_RAW 개만 남기고
 * 나머지(오래된 쪽)를 돌려준다. 압축할 게 없으면 [].
 */
export function selectForCompaction<T>(rawTurns: T[]): T[] {
  if (rawTurns.length < CONVERSATION_POLICY.COMPACT_AT) return [];
  return rawTurns.slice(0, rawTurns.length - CONVERSATION_POLICY.KEEP_RAW);
}

export function clipTurn(text: string): string {
  const t = text.trim();
  const max = CONVERSATION_POLICY.MAX_TURN_CHARS;
  return t.length > max ? t.slice(0, max) + '…(잘림)' : t;
}

/**
 * DB 턴 → API messages 배열.
 * API 규칙에 맞춘다: 첫 메시지는 user, user/assistant 가 번갈아 나와야 깔끔하다.
 * - 같은 role 이 연달아 나오면 한 칸으로 합친다 (봇이 두 번 답한 경우 등)
 * - 맨 앞의 assistant 턴은 버린다
 */
export function toApiMessages(turns: TurnLike[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const t of turns) {
    const role: TurnRole = t.role === 'assistant' ? 'assistant' : 'user';
    const content = t.content.trim();
    if (!content) continue;
    if (out.length === 0 && role === 'assistant') continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += `\n\n${content}`;
    else out.push({ role, content });
  }
  return out;
}

/** 압축용 프롬프트에 넣을 대화 텍스트 */
export function transcript(turns: TurnLike[]): string {
  return turns
    .map((t) => `${t.role === 'assistant' ? '봇' : 'Annie'}: ${t.content}`)
    .join('\n');
}
