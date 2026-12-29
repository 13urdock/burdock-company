import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  Capability,
  CommandInput,
  Trigger,
} from '../../core/agent/agent.types';
import { LlmService } from '../../infra/llm/llm.service';
import { ActiveConversationService } from '../../core/state/active-conversation.service';
import { NotionService } from '../../infra/notion/notion.service';
import { describePage, pickDailyPage } from '../../shared/reflection/pick-page';
import {
  EDIT_SYSTEM_PROMPT,
  EditableItem,
  buildEditUserMessage,
  diffItems,
  validateEditedItem,
} from './reflection-edit.prompt';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export const REFLECTION_EDIT_ROUTE: AgentRoute = {
  intent: 'reflection-edit',
  topic: 'reflection',
  capability:
    'Notion 에 저장된 일간 회고 항목 1개를 수정 (날짜로 찾고 버튼으로 고른 뒤, 고칠 내용을 말하면 바뀐 부분을 보여주고 확인 후 저장). 제목·분류·태그·내용·해결/상황·액션.',
};

const USAGE = [
  '어느 날 회고를 고칠지 알려줘:',
  '`!회고 @수정` (최근 7일에서 고르기) · `!회고 @수정 어제` · `!회고 @수정 12/1 2번`',
].join('\n');

/**
 * 회고 수정 스킬. 고르기 → 지금 내용 → "어떻게 고칠까?" → LLM 이 항목 전체를 다시 씀
 * → 바뀐 칸만 보여주고 Yes/No → Notion 본문·속성 교체.
 * LLM 은 고친 JSON 만 만든다. Notion 에 쓰는 건 확인 버튼 뒤의 코드뿐이다.
 */
@Injectable()
export class ReflectionEditAgent implements Agent<
  CommandInput,
  { pageId: string; changed: string[] }
> {
  readonly id = 'reflection-edit';
  readonly name = '회고 수정';
  readonly triggers: Trigger[] = [
    { kind: 'command', name: '!회고', sub: '수정', argHint: '[어제|12/1 2번]' },
  ];
  readonly needs: Capability[] = ['interactive', 'llm'];
  readonly route = REFLECTION_EDIT_ROUTE;

  constructor(
    private readonly notion: NotionService,
    private readonly llm: LlmService,
    private readonly active: ActiveConversationService,
  ) {}

  async run(
    ctx: AgentContext<CommandInput>,
  ): Promise<AgentResult<{ pageId: string; changed: string[] }>> {
    const query = (ctx.input.text ?? ctx.input.args ?? '').trim();

    // 1) 고르기
    const picked = await pickDailyPage(ctx, this.notion, query, '수정', USAGE);
    if (!picked.ok) return picked.result;
    const page = picked.page;

    // 2) 지금 내용 (못 읽으면 throw → 아무것도 안 바뀐 상태로 Runner 가 알림)
    const { body, blockIds } = await this.notion.readDailyItem(page.id);
    const before: EditableItem = {
      title: page.title,
      category: page.categories[0] ?? 'learned',
      tags: page.tags,
      ...body,
    };

    // 3) 수정 지시 (텍스트로 받기). 기다리는 동안 Gateway 가 그 글을 메모·라우터로 보내지 않게 표시
    this.active.begin(ctx.userId, ctx.channel.id, this.id);
    const ask = await ctx.channel
      .ask({
        type: 'text',
        question:
          `${describePage(page)}\n${formatItem(before)}\n\n` +
          '어떻게 고칠까? 한 메시지로 써줘. (예: "분류를 문제로", "액션에 매일 10분 복습 추가", "제목을 짧게")',
        timeoutMs: settings.reflectionEdit.instructionTimeoutMs,
      })
      .finally(() => this.active.end(ctx.userId, ctx.channel.id, this.id));
    if (ask.status === 'unsupported') {
      await ctx.channel.send(
        '여기선 대답을 받을 수 없어. 회고 채널이나 #메인 에서 다시 해줘.',
      );
      return {
        ok: false,
        summary: '텍스트 입력 불가 채널',
        error: 'BAD_INPUT',
      };
    }
    if (ask.status === 'timeout') {
      await ctx.channel.send('시간이 지나서 그만둘게. 아무것도 안 바꿨어.');
      return { ok: false, summary: '수정 지시 타임아웃', error: 'ASK_TIMEOUT' };
    }
    const instruction = ask.value.trim();

    // 4) LLM 이 고친 항목 (형식이 틀리면 1번 더 묻고, 그래도 틀리면 그만둔다)
    await ctx.channel.send('고치는 중... (Claude)');
    let after: EditableItem;
    try {
      after = await this.llm.completeJson(
        EDIT_SYSTEM_PROMPT,
        buildEditUserMessage(before, instruction),
        validateEditedItem,
        1,
        settings.reflectionEdit.maxTokens,
      );
    } catch (e) {
      const error = errorMessage(e);
      ctx.log(error);
      await ctx.channel.send(
        '고친 결과를 만들지 못했어. 아무것도 안 바꿨어. 다시 해줘.',
      );
      return { ok: false, summary: '수정안 생성 실패', error };
    }

    const changes = diffItems(before, after);
    if (changes.length === 0) {
      await ctx.channel.send(
        '지시대로 해도 바뀌는 게 없어. 아무것도 안 바꿨어.',
      );
      return { ok: true, summary: '수정 사항 없음' };
    }

    // 5) 바뀐 칸만 보여주고 확인
    const a = await ctx.channel.ask({
      type: 'yesno',
      question: `이렇게 바꿀까?\n\n${changes.join('\n\n')}`,
      timeoutMs: settings.reflectionEdit.confirmTimeoutMs,
    });
    if (a.status !== 'answered') {
      await ctx.channel.send('시간이 지나서 그만둘게. 아무것도 안 바꿨어.');
      return { ok: false, summary: '수정 확인 타임아웃', error: 'ASK_TIMEOUT' };
    }
    if (a.value !== 'yes') {
      await ctx.channel.send('취소했어. 아무것도 안 바꿨어.');
      return { ok: true, summary: '수정 취소' };
    }

    // 6) 저장. 단계별 실패 메시지는 NotionService.replaceDailyItem 이 만든다 → Runner 가 그대로 알림
    await this.notion.replaceDailyItem(
      page.id,
      blockIds,
      {
        title: after.title,
        date: page.date,
        category: after.category,
        tags: after.tags,
      },
      { text: after.text, situation: after.situation, action: after.action },
    );
    await ctx.channel.send(
      `수정했어: ${after.title}${page.url ? `\n<${page.url}>` : ''}`,
    );
    const changed = changes.map((c) => c.split('**')[1]);
    return {
      ok: true,
      summary: `회고 수정: ${page.date} ${after.title} (${changed.join(', ')})`,
      data: { pageId: page.id, changed },
      artifacts: [{ kind: 'notion-page', ref: page.id }],
    };
  }
}

function formatItem(i: EditableItem): string {
  return [
    `> 내용: ${i.text}`,
    `> 해결 / 상황: ${i.situation || '(없음)'}`,
    `> 액션: ${i.action || '(없음)'}`,
  ].join('\n');
}
