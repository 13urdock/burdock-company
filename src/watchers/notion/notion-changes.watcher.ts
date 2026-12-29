import { Injectable } from '@nestjs/common';
import {
  EventDraft,
  Watcher,
  WatcherContext,
} from '../../core/events/event.types';
import { NotionService } from '../../infra/notion/notion.service';
import { NotionChange, selectChanges, watchTargets } from './notion-changes';

export const NOTION_TOPIC = 'notion.page-changed';

/**
 * Notion 변화 감시자. 회고·리서치 등 DB 를 몇 분마다 "마지막 확인 이후 수정된 페이지" 로 조회한다.
 * Notion 공개 API 에는 일반 통합용 웹훅이 제한적이라(설정·공개 URL 필요) 폴링으로 시작한다.
 * DB 마다 cursor(어디까지 봤나)를 저장한다. 처음 보는 DB 는 cursor 만 잡고 알리지 않는다 (과거 페이지 폭탄 방지).
 * .env: NOTION_WATCH(감시할 .env 키, 쉼표) · NOTION_WATCH_INTERVAL_MIN(기본 3) · NOTION_SETTLE_MIN(기본 5)
 *       NOTION_WATCH_DISABLED=1 이면 끔
 */
@Injectable()
export class NotionChangesWatcher implements Watcher {
  readonly id = 'notion-changes';
  readonly intervalMs =
    Number(process.env.NOTION_WATCH_INTERVAL_MIN ?? 3) * 60_000;
  private readonly settleMs =
    Number(process.env.NOTION_SETTLE_MIN ?? 5) * 60_000;

  constructor(private readonly notion: NotionService) {}

  disabledReason(): string | null {
    if (process.env.NOTION_WATCH_DISABLED === '1')
      return 'NOTION_WATCH_DISABLED=1';
    if (!process.env.NOTION_REFLECTION_TOKEN)
      return 'NOTION_REFLECTION_TOKEN 없음';
    if (watchTargets(process.env).length === 0)
      return '감시할 NOTION_DB_* 없음';
    return null;
  }

  async poll(ctx: WatcherContext): Promise<EventDraft<NotionChange>[]> {
    const botId = await this.notion.botUserId();
    const cutoffIso = new Date(
      ctx.now().getTime() - this.settleMs,
    ).toISOString();
    const drafts: EventDraft<NotionChange>[] = [];
    const targets = watchTargets(process.env);
    let failed = 0;

    for (const t of targets) {
      const cursorKey = `cursor:${t.databaseId}`;
      try {
        const cursor = await ctx.store.get<string>(cursorKey);
        if (!cursor) {
          await ctx.store.set(cursorKey, cutoffIso);
          ctx.log(`${t.label}: 감시 시작 (이전 변경은 알리지 않음)`);
          continue;
        }
        const pages = await this.notion.editedSince(
          t.databaseId,
          t.envVar,
          new Date(Date.parse(cursor) - 60_000).toISOString(),
        );
        for (const c of selectChanges(
          pages,
          t.label,
          cursor,
          cutoffIso,
          botId,
        )) {
          drafts.push({
            topic: NOTION_TOPIC,
            key: `${c.pageId}:${c.lastEditedTime}`,
            payload: c,
          });
        }
        // 다음엔 cutoff 부터. cutoff 이후 수정(아직 쓰는 중)은 다음 회차에 다시 잡힌다
        await ctx.store.set(cursorKey, cutoffIso);
      } catch (e: any) {
        failed++;
        ctx.log(`${t.label} 조회 실패: ${e?.message ?? e}`); // cursor 를 안 옮기므로 다음 회차에 다시 본다
      }
    }
    if (failed > 0 && failed === targets.length)
      throw new Error('모든 Notion DB 조회 실패');
    return drafts;
  }
}
