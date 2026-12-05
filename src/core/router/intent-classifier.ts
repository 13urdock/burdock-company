import { Injectable } from '@nestjs/common';
import { LlmService } from '../../infra/llm/llm.service';
import { buildRouterSystemPrompt } from './router.prompt';
import { Classification, Intent, INTENTS } from './router.types';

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
      intent === 'code' || intent === 'research' ? false : o.supported !== false,
    summary: typeof o.summary === 'string' ? o.summary.trim() : '',
    reply: typeof o.reply === 'string' ? o.reply.trim() : '',
  };
}

@Injectable()
export class IntentClassifier {
  private readonly system = buildRouterSystemPrompt();

  constructor(private readonly llm: LlmService) {}

  classify(text: string): Promise<Classification> {
    return this.llm.completeJson(this.system, text, validateClassification, 1, 800);
  }
}
