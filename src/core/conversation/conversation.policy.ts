import { getDay } from '../time/day-boundary';
import { settings } from '../../config/settings';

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

const policy = settings.conversation;

/**
 * 세션이 끝났는가: 2시간 무응답이거나, 5AM 하루 경계를 넘었으면 true.
 * (예: 새벽 4:50 대화 → 5:10 메시지 = 다른 하루 → 새 세션)
 */
export function isSessionExpired(lastAt: Date, now: Date): boolean {
  if (now.getTime() - lastAt.getTime() >= policy.idleMs) return true;
  return getDay(lastAt).dateString !== getDay(now).dateString;
}

/**
 * 압축할 턴 고르기. 원문 턴이 compactAt 이상이면 최근 keepRaw 개만 남기고
 * 나머지(오래된 쪽)를 돌려준다. 압축할 게 없으면 [].
 */
export function selectForCompaction<T>(rawTurns: T[]): T[] {
  if (rawTurns.length < policy.compactAt) return [];
  return rawTurns.slice(0, rawTurns.length - policy.keepRaw);
}

export function clipTurn(text: string): string {
  const t = text.trim();
  const max = policy.maxTurnChars;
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
