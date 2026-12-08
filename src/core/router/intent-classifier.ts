import { Injectable } from '@nestjs/common';
import { LlmService } from '../../infra/llm/llm.service';
import { buildRouterSystemPrompt } from './router.prompt';
import { Classification, Intent, INTENTS } from './router.types';
import { TurnLike, transcript } from '../conversation/conversation.policy';

/** 분류기 입력: 최근 대화(참고용) + 지금 메시지(분류 대상) */
export function formatForClassifier(history: TurnLike[], text: string): string {
  if (!history.length) return text;
  return `<최근_대화>\n${transcript(history)}\n</최근_대화>\n\n<지금_메시지>\n${text}\n</지금_메시지>`;
}

/** LLM JSON → Classification. 형식이 틀리면 throw (= completeJson 재시도 신호). */
export function validateClassification(v: unknown): Classification {
  if (!v || typeof v !== 'object') throw new Error('JSON 객체가 아님');
  const o = v as Record<string, unknown>;
  if (typeof o.intent !== 'string' || !INTENTS.includes(o.intent as Intent))
    throw new Error(`알 수 없는 intent: ${String(o.intent)}`);
  const intent = o.intent as Intent;
  return {
    intent,
    // 코딩/리서치는 아직 담당 봇이 없으므로 LLM 이 뭐라 하든 false
    supported:
      intent === 'code' || intent === 'research'
        ? false
        : o.supported !== false,
    summary: typeof o.summary === 'string' ? o.summary.trim() : '',
  };
}

@Injectable()
export class IntentClassifier {
  private readonly system = buildRouterSystemPrompt();

  constructor(private readonly llm: LlmService) {}

  /** history: 같은 채널의 최근 몇 턴 ("응 맞아" 같은 말을 맞게 분류하려고) */
  classify(text: string, history: TurnLike[] = []): Promise<Classification> {
    return this.llm.completeJson(
      this.system,
      formatForClassifier(history, text),
      validateClassification,
      1,
      400,
    );
  }
}
