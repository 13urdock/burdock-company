import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  Capability,
  Trigger,
} from '../../core/agent/agent.types';
import { EventInput } from '../../core/events/event.types';
import { LlmService } from '../../infra/llm/llm.service';
import { CRYPTO_TOPIC } from '../../watchers/crypto/crypto-market.watcher';
import {
  CRYPTO_EXPLAIN_SYSTEM,
  CryptoPayload,
  DISCLAIMER,
  formatHeader,
} from './crypto-alert.format';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

/**
 * 코인 신호 해설 봇. crypto.signal 이벤트를 받아 숫자 요약(코드) + 해설(LLM)을 #코인(없으면 #알림)에 올린다.
 * LLM 이 실패해도 숫자 요약은 나간다 (알림 자체가 목적이라 해설은 덤).
 */
@Injectable()
export class CryptoAlertAgent implements Agent<
  EventInput<CryptoPayload>,
  CryptoPayload
> {
  readonly id = 'crypto-alert';
  readonly name = '코인 신호 해설';
  readonly triggers: Trigger[] = [{ kind: 'event', topic: CRYPTO_TOPIC }];
  readonly needs: Capability[] = ['llm'];
  readonly outputTopic = 'crypto';

  constructor(private readonly llm: LlmService) {}

  async run(
    ctx: AgentContext<EventInput<CryptoPayload>>,
  ): Promise<AgentResult<CryptoPayload>> {
    const p = ctx.input.event.payload;
    const header = formatHeader(p);
    let explain = '';
    let llmError: string | undefined;
    try {
      explain = (
        await this.llm.complete(
          CRYPTO_EXPLAIN_SYSTEM,
          JSON.stringify(p),
          settings.crypto.explainMaxTokens,
        )
      ).trim();
    } catch (e) {
      llmError = errorMessage(e);
      ctx.log(`해설 생성 실패, 숫자만 보냄: ${llmError}`);
    }
    await ctx.channel.send(
      [header, explain || '(해설 생성 실패 — 숫자만 보낼게)', DISCLAIMER].join(
        '\n\n',
      ),
    );
    return {
      ok: true,
      summary: `${p.symbol} ${p.kind} (RSI ${p.rsi}, 24h ${p.change24h}%)${llmError ? ' · 해설 실패' : ''}`,
      data: p,
      error: llmError,
    };
  }
}
