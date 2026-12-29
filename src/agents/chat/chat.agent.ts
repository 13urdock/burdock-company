import { Injectable } from '@nestjs/common';
import { Agent, AgentContext, AgentResult } from '../../core/agent/agent.types';
import type { FinishedJob, RunningJob } from '../../core/agent/agent.runner';
import { ConversationService } from '../../core/conversation/conversation.service';
import { toApiMessages } from '../../core/conversation/conversation.policy';
import { LlmMessage, LlmService } from '../../infra/llm/llm.service';
import { buildChatSystemPrompt } from './chat.prompt';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export interface ChatInput {
  /** 대화 세션 id. null = 대화 기억을 못 불러옴 → 이번 메시지 하나로만 답한다 */
  conversationId: number | null;
  /** 이번 메시지 (기억이 없을 때의 fallback 용) */
  text: string;
  /** 봇이 할 수 있는 일 목록 (라우터가 만들어 준다) */
  capabilities: string;
  /** 지금 돌고 있는 다른 봇의 작업 */
  running: RunningJob[];
  /** 최근에 끝난 다른 봇의 작업 */
  recent: FinishedJob[];
}

export interface ChatOutput {
  reply: string;
  /** LLM 에 보낸 messages 칸 수 (맥락이 실제로 들어갔는지 확인용) */
  contextTurns: number;
}

/**
 * 대화 봇. 라우터가 chat 으로 분류한 메시지에 답한다.
 * 이전 대화는 ConversationService 에서 꺼내 messages 배열로 통째로 보낸다 (= 이어지는 대화).
 * 트리거가 없는 봇: 명령어가 아니라 라우터가 직접 부른다.
 */
@Injectable()
export class ChatAgent implements Agent<ChatInput, ChatOutput> {
  readonly id = 'chat';
  readonly name = '대화';
  readonly unlisted = true;
  readonly triggers = [];
  readonly needs = ['llm' as const];

  constructor(
    private readonly llm: LlmService,
    private readonly conversations: ConversationService,
  ) {}

  async run(ctx: AgentContext<ChatInput>): Promise<AgentResult<ChatOutput>> {
    const { conversationId, text, capabilities, running, recent } = ctx.input;

    // 1) 맥락 모으기. 기억을 못 불러오면 이번 메시지 하나로라도 답한다 (degrade, not die)
    let messages: LlmMessage[] = [{ role: 'user', content: text }];
    let carried: string | null = null;
    let summary: string | null = null;
    if (conversationId !== null) {
      const w = await this.conversations.window(conversationId);
      const fromDb = toApiMessages(w.turns);
      if (fromDb.length && fromDb[fromDb.length - 1].role === 'user')
        messages = fromDb;
      else ctx.log('저장된 대화 끝이 user 턴이 아님 → 이번 메시지만 사용');
      carried = w.carried;
      summary = w.summary;
    }

    // 2) 답변 생성 (예외는 Runner 가 잡아서 "대화 오류: ..." 로 알려준다)
    const system = buildChatSystemPrompt({
      modelId: this.llm.modelId,
      now: ctx.now(),
      capabilities,
      running,
      recent,
      carried,
      summary,
    });
    const reply = (
      await this.llm.chat(
        system,
        messages,
        settings.conversation.replyMaxTokens,
      )
    ).trim();
    if (!reply) throw new Error('LLM 이 빈 답변을 돌려줌');

    await ctx.channel.send(reply);

    // 3) 답변도 기억에 남긴다. 실패해도 이미 답은 갔으므로 로그만
    if (conversationId !== null) {
      try {
        await this.conversations.addTurn(conversationId, 'assistant', reply);
      } catch (e) {
        ctx.log(
          `답변 저장 실패 (다음 턴에 이 답을 기억 못 함): ${errorMessage(e)}`,
        );
      }
      // 압축은 기다리지 않는다 (답장 속도에 영향 X). 실패는 로그만, 다음 턴에 재시도
      void this.conversations
        .compactIfNeeded(conversationId)
        .catch((e: unknown) =>
          ctx.log(`압축 실패 (다음에 재시도): ${errorMessage(e)}`),
        );
    }

    return {
      ok: true,
      summary: `답변 ${reply.length}자 (맥락 ${messages.length}칸${summary ? ' + 요약' : ''})`,
      data: { reply, contextTurns: messages.length },
    };
  }
}
