import { Injectable } from '@nestjs/common';
import { LlmService } from '../../infra/llm/llm.service';
import { AgentRegistry } from '../agent/agent.registry';
import { buildRouterSystemPrompt } from './router.prompt';
import { Classification } from './router.types';
import { RouteTable, buildRoutes } from './route-table';
import { TurnLike, transcript } from '../conversation/conversation.policy';
import { settings } from '../../config/settings';

/** 분류기 입력: 최근 대화(참고용) + 지금 메시지(분류 대상) */
export function formatForClassifier(history: TurnLike[], text: string): string {
  if (!history.length) return text;
  return `<최근_대화>\n${transcript(history)}\n</최근_대화>\n\n<지금_메시지>\n${text}\n</지금_메시지>`;
}

/**
 * LLM JSON → Classification. 형식이 틀리면 throw (= completeJson 재시도 신호).
 * routes 에 없는 intent 는 거절한다 → 등록 안 된 스킬 이름을 LLM 이 지어내도 통과 못 함.
 */
export function validateClassification(
  v: unknown,
  routes: RouteTable,
): Classification {
  if (!v || typeof v !== 'object') throw new Error('JSON 객체가 아님');
  const o = v as Record<string, unknown>;
  if (typeof o.intent !== 'string' || !(o.intent in routes))
    throw new Error(`알 수 없는 intent: ${String(o.intent)}`);
  const intent = o.intent;
  return {
    intent,
    // 담당 스킬이 없는 의도(gap)는 LLM 이 뭐라 하든 false
    supported: routes[intent].kind === 'gap' ? false : o.supported !== false,
    summary: typeof o.summary === 'string' ? o.summary.trim() : '',
  };
}

@Injectable()
export class IntentClassifier {
  /** 등록된 스킬로 만든 의도 테이블. 부팅 후 바뀌지 않는다 */
  readonly routes: RouteTable;
  private readonly system: string;

  constructor(
    private readonly llm: LlmService,
    registry: AgentRegistry,
  ) {
    this.routes = buildRoutes(registry.all());
    this.system = buildRouterSystemPrompt(this.routes);
  }

  /** history: 같은 채널의 최근 몇 턴 ("응 맞아" 같은 말을 맞게 분류하려고) */
  classify(text: string, history: TurnLike[] = []): Promise<Classification> {
    return this.llm.completeJson(
      this.system,
      formatForClassifier(history, text),
      (v) => validateClassification(v, this.routes),
      1,
      settings.conversation.classifierMaxTokens,
    );
  }
}
