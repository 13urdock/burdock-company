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
import { NotionService } from '../../infra/notion/notion.service';
import { describePage, pickDailyPage } from '../../shared/reflection/pick-page';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export const REFLECTION_DELETE_ROUTE: AgentRoute = {
  intent: 'reflection-delete',
  topic: 'reflection',
  capability:
    'Notion 에 저장된 일간 회고 항목 1개를 삭제 (날짜로 찾고 버튼으로 골라 확인 후 Notion 휴지통으로). 한 번에 1개만.',
};

const USAGE = [
  '어느 날 회고를 지울지 알려줘:',
  '`!회고 @삭제` (최근 7일에서 고르기) · `!회고 @삭제 어제` · `!회고 @삭제 12/1 2번`',
].join('\n');

/**
 * 회고 삭제 스킬. 고르기 → 내용 보여주기 → Yes/No → Notion 휴지통.
 * 진짜 삭제가 아니라 휴지통으로 옮긴다 (Notion 휴지통에서 복구 가능).
 */
@Injectable()
export class ReflectionDeleteAgent implements Agent<
  CommandInput,
  { pageId: string }
> {
  readonly id = 'reflection-delete';
  readonly name = '회고 삭제';
  readonly triggers: Trigger[] = [
    { kind: 'command', name: '!회고', sub: '삭제', argHint: '[어제|12/1 2번]' },
  ];
  readonly needs: Capability[] = ['interactive'];
  readonly route = REFLECTION_DELETE_ROUTE;

  constructor(private readonly notion: NotionService) {}

  async run(
    ctx: AgentContext<CommandInput>,
  ): Promise<AgentResult<{ pageId: string }>> {
    const query = (ctx.input.text ?? ctx.input.args ?? '').trim();

    const picked = await pickDailyPage(ctx, this.notion, query, '삭제', USAGE);
    if (!picked.ok) return picked.result;
    const page = picked.page;

    // 무엇을 지우는지 본문까지 보여주고 확인 (본문을 못 읽어도 제목으로 확인은 가능)
    const lines = await this.notion.pageLines(page.id).catch((e: unknown) => {
      ctx.log(`본문 조회 실패(확인은 제목으로): ${errorMessage(e)}`);
      return null;
    });
    const a = await ctx.channel.ask({
      type: 'yesno',
      question:
        `이 회고를 삭제할까? (Notion 휴지통으로 옮겨서 거기서 복구할 수 있어)\n${describePage(page)}\n` +
        (lines
          ? lines.map((l) => `> ${l}`).join('\n')
          : '> (본문을 못 불러왔어)'),
      timeoutMs: settings.reflectionDelete.confirmTimeoutMs,
    });
    if (a.status !== 'answered') {
      await ctx.channel.send('시간이 지나서 그만둘게. 아무것도 안 지웠어.');
      return { ok: false, summary: '삭제 확인 타임아웃', error: 'ASK_TIMEOUT' };
    }
    if (a.value !== 'yes') {
      await ctx.channel.send('취소했어. 아무것도 안 지웠어.');
      return { ok: true, summary: '삭제 취소' };
    }

    await this.notion.trashPage(page.id); // 실패하면 throw → Runner 가 오류를 알림 (지워지지 않은 상태)
    await ctx.channel.send(
      `삭제했어: ${page.title}\n(Notion 휴지통에서 복구할 수 있어)`,
    );
    return {
      ok: true,
      summary: `회고 삭제: ${page.date} ${page.title}`,
      data: { pageId: page.id },
      artifacts: [{ kind: 'notion-page-trashed', ref: page.id }],
    };
  }
}
