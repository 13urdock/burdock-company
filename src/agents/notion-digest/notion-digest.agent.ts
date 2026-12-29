import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  Capability,
  Trigger,
} from '../../core/agent/agent.types';
import { EventInput } from '../../core/events/event.types';
import { AgentStateService } from '../../core/state/agent-state.service';
import { LlmService } from '../../infra/llm/llm.service';
import { NotionService } from '../../infra/notion/notion.service';
import { NOTION_TOPIC } from '../../watchers/notion/notion-changes.watcher';
import type { NotionChange } from '../../watchers/notion/notion-changes';
import { clip, lineDiff } from './line-diff';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

const SYSTEM = `너는 Annie 의 비서다. Notion 페이지 변화를 한국어 반말로 2~4줄 요약한다.
- 새 페이지면 무슨 내용인지, 수정이면 무엇이 바뀌었는지(추가·삭제 줄 기준)
- 마지막 줄에 이어서 하면 좋을 일 하나를 "다음:" 으로 제안 (없으면 생략)
- 주어진 줄에 없는 내용을 지어내지 않는다`;

/**
 * Notion 변경 요약 봇. 바뀐 페이지 본문을 읽고, 지난번에 저장해 둔 본문과 줄 단위로 비교해서 요약한다.
 * 처음 보는 페이지(이전 본문 없음)는 내용 요약만. 본문이 그대로면(속성만 바뀜) 조용히 끝낸다.
 */
@Injectable()
export class NotionDigestAgent implements Agent<EventInput<NotionChange>> {
  readonly id = 'notion-digest';
  readonly name = 'Notion 변경 요약';
  readonly triggers: Trigger[] = [{ kind: 'event', topic: NOTION_TOPIC }];
  readonly needs: Capability[] = ['llm'];
  readonly outputTopic = 'notify';

  constructor(
    private readonly notion: NotionService,
    private readonly state: AgentStateService,
    private readonly llm: LlmService,
  ) {}

  async run(ctx: AgentContext<EventInput<NotionChange>>): Promise<AgentResult> {
    const c = ctx.input.event.payload;
    const lines = await this.notion.pageLines(c.pageId); // 실패하면 throw → Runner 가 기록, 다음 수정 때 다시 시도
    const snapKey = `page:${c.pageId}`;
    const before = await this.state.get<string[]>(this.id, 'system', snapKey);
    await this.state.set(
      this.id,
      'system',
      snapKey,
      lines.slice(0, settings.notionWatch.snapshotMaxLines),
    );

    const diff = before ? lineDiff(before, lines) : null;
    if (diff && diff.added.length === 0 && diff.removed.length === 0) {
      return { ok: true, summary: `${c.title}: 본문 변화 없음 (알림 생략)` };
    }

    const material = diff
      ? `[수정] ${c.title}\n추가된 줄:\n${clip(diff.added, 40).join('\n') || '(없음)'}\n삭제된 줄:\n${clip(diff.removed, 40).join('\n') || '(없음)'}`
      : `[${c.kind === 'created' ? '새 페이지' : '수정 (이전 본문 기록 없음)'}] ${c.title}\n본문:\n${clip(lines, 60).join('\n') || '(비어 있음)'}`;

    let summary = '';
    try {
      summary = (
        await this.llm.complete(
          SYSTEM,
          material,
          settings.notionWatch.summaryMaxTokens,
        )
      ).trim();
    } catch (e) {
      ctx.log(`요약 실패, 원문 줄로 대신함: ${errorMessage(e)}`);
      summary = diff
        ? [
            ...clip(diff.added, 5).map((l) => `+ ${l}`),
            ...clip(diff.removed, 5).map((l) => `- ${l}`),
          ].join('\n')
        : clip(lines, 5).join('\n');
    }

    const head = `📝 **${c.title}** (${c.db} · ${c.kind === 'created' ? '새 페이지' : '수정'})`;
    await ctx.channel.send([head, summary, c.url].filter(Boolean).join('\n'));
    return {
      ok: true,
      summary: `${c.db}/${c.title} ${c.kind}${diff ? ` +${diff.added.length}/-${diff.removed.length}` : ''}`,
      artifacts: [{ kind: 'notion-page', ref: c.pageId }],
    };
  }
}
