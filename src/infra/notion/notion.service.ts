import { Injectable } from '@nestjs/common';
import { Client } from '@notionhq/client';
import {
  DAILY,
  DailyItemBody,
  DailyPageSummary,
  DailyReflectionPage,
  NOTION_DBS,
  NotionDbKey,
  NotionDbProps,
  blocksToLines,
  buildItemBlocks,
  parseDailyPage,
  parseItemBlocks,
} from './notion.map';

export type { DailyReflectionPage, DailyPageSummary } from './notion.map';

/** 조회 한 번에 가져올 페이지 상한 (무한 페이지네이션 방지) */
const MAX_QUERY_PAGES = 500;

/**
 * Notion I/O 만 담당. DB 별 property 매핑·블록 모양은 notion.map.ts 에 있다.
 *
 * Notion API 2025-09-03 부터 페이지는 database 가 아니라 그 안의 data source 에 만든다.
 * .env 에는 database id 를 넣고, 여기서 data source id 로 풀어서 캐시한다.
 */
@Injectable()
export class NotionService {
  private notion = new Client({ auth: process.env.NOTION_REFLECTION_TOKEN });
  private dataSourceIds = new Map<string, string>();
  private botId: string | undefined;

  /** dbKey 의 DB 에 페이지를 만들고 page id 를 반환. children 은 본문 블록 (최대 100개). */
  async createPage<K extends NotionDbKey>(
    dbKey: K,
    props: NotionDbProps[K],
    children: any[] = [],
  ): Promise<string> {
    const dataSourceId = await this.dataSourceOf(dbKey);
    const page = await this.notion.pages.create({
      parent: { type: 'data_source_id', data_source_id: dataSourceId },
      properties: NOTION_DBS[dbKey].build(props) as any,
      children: children.slice(0, 100) as any,
    });
    // 블록이 100개를 넘으면 나머지는 append 로 (API 1회 100개 제한)
    if (children.length > 100)
      await this.appendBlocks(page.id, children.slice(100));
    return page.id;
  }

  /** 페이지 본문 끝에 블록 추가 (100개씩 나눠서) */
  async appendBlocks(pageId: string, children: any[]): Promise<void> {
    for (let i = 0; i < children.length; i += 100) {
      await this.notion.blocks.children.append({
        block_id: pageId,
        children: children.slice(i, i + 100) as any,
      });
    }
  }

  /**
   * 일간 회고 DB 에서 날짜 property 가 from~to(포함)인 페이지들. 날짜 → 만든 순서로 정렬.
   * Notion 은 한 번에 최대 100개만 주므로 next_cursor 로 이어 받는다.
   */
  async queryDaily(from: string, to: string): Promise<DailyPageSummary[]> {
    const dataSourceId = await this.dataSourceOf('daily');
    const pages: DailyPageSummary[] = [];
    let cursor: string | undefined;
    do {
      const res: any = await this.notion.dataSources.query({
        data_source_id: dataSourceId,
        filter: {
          and: [
            { property: DAILY.date, date: { on_or_after: from } },
            { property: DAILY.date, date: { on_or_before: to } },
          ],
        } as any,
        sorts: [
          { property: DAILY.date, direction: 'ascending' },
          { timestamp: 'created_time', direction: 'ascending' },
        ] as any,
        page_size: 100,
        start_cursor: cursor,
      });
      for (const r of res.results ?? [])
        if (r?.object === 'page' && 'properties' in r)
          pages.push(parseDailyPage(r));
      cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
    } while (cursor && pages.length < MAX_QUERY_PAGES);
    return pages;
  }

  /** 페이지 본문을 줄 단위 텍스트로 (첫 100블록만 — 회고 항목 1개는 보통 5블록 안팎) */
  async pageLines(pageId: string): Promise<string[]> {
    const res: any = await this.notion.blocks.children.list({
      block_id: pageId,
      page_size: 100,
    });
    return blocksToLines(res.results ?? []);
  }

  /** 페이지 본문을 구조화해서 + 지금 블록 id 들 (수정 시 옛 블록을 지우려고) */
  async readDailyItem(
    pageId: string,
  ): Promise<{ body: DailyItemBody; blockIds: string[] }> {
    const res: any = await this.notion.blocks.children.list({
      block_id: pageId,
      page_size: 100,
    });
    const blocks: any[] = res.results ?? [];
    if (res.has_more)
      throw new Error(
        '본문 블록이 100개를 넘어서 안전하게 수정할 수 없어. Notion 에서 직접 고쳐줘.',
      );
    return { body: parseItemBlocks(blocks), blockIds: blocks.map((b) => b.id) };
  }

  /**
   * 회고 항목 1개를 통째로 바꾼다. 순서가 곧 오류 처리다:
   *  1) 새 본문을 아래에 추가 — 실패하면 아무것도 안 바뀜
   *  2) 옛 본문 블록 삭제     — 실패하면 새 본문 위에 옛 본문이 남음 (내용 손실 없음)
   *  3) 제목·분류·태그 갱신   — 실패하면 본문만 바뀜
   * 단계마다 실패하면 어느 단계인지 담아 throw 한다 (Notion 은 트랜잭션이 없어서 되돌릴 수 없음).
   */
  async replaceDailyItem(
    pageId: string,
    oldBlockIds: string[],
    props: DailyReflectionPage,
    body: DailyItemBody,
  ): Promise<void> {
    const blocks = buildItemBlocks({
      category: props.category,
      tags: props.tags,
      ...body,
    });
    await this.stage('1/3 새 본문 추가 (아무것도 안 바뀜)', () =>
      this.appendBlocks(pageId, blocks),
    );
    await this.stage(
      '2/3 옛 본문 삭제 (새 본문 위에 옛 본문이 남아 있음, Notion 에서 지워줘)',
      async () => {
        for (const id of oldBlockIds)
          await this.notion.blocks.delete({ block_id: id });
      },
    );
    await this.stage('3/3 제목·분류·태그 갱신 (본문만 바뀜)', () =>
      this.notion.pages.update({
        page_id: pageId,
        properties: NOTION_DBS.daily.build(props) as any,
      }),
    );
  }

  /** 페이지를 휴지통으로 (Notion 휴지통에서 복구 가능) */
  async trashPage(pageId: string): Promise<void> {
    await this.notion.pages.update({ page_id: pageId, in_trash: true });
  }

  private async stage(label: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (e: any) {
      throw new Error(`Notion 수정 실패 [${label}]: ${e?.message ?? e}`);
    }
  }

  private async dataSourceOf(dbKey: NotionDbKey): Promise<string> {
    const envVar = NOTION_DBS[dbKey].envVar;
    const databaseId = process.env[envVar];
    if (!databaseId) throw new Error(`${envVar} 가 설정되지 않음`);
    return this.dataSourceOfDatabase(databaseId, envVar);
  }

  private async dataSourceOfDatabase(
    databaseId: string,
    label: string,
  ): Promise<string> {
    const cached = this.dataSourceIds.get(databaseId);
    if (cached) return cached;

    const db: any = await this.notion.databases.retrieve({
      database_id: databaseId,
    });
    const sources: { id: string }[] = db.data_sources ?? [];
    if (sources.length === 0) {
      throw new Error(
        `${label} 가 링크된 DB 뷰(원본 아님)를 가리킴. 원본 DB 페이지의 ID 로 바꿔줘.`,
      );
    }
    this.dataSourceIds.set(databaseId, sources[0].id);
    return sources[0].id;
  }

  // ── 변화 감시 (이벤트 비서) ──────────────────────────────

  /** 이 통합(봇)의 Notion 사용자 id. 봇이 직접 고친 페이지를 알림에서 빼려고 */
  async botUserId(): Promise<string> {
    this.botId ??= ((await this.notion.users.me({})) as any).id as string;
    return this.botId;
  }

  /**
   * databaseId 의 DB 에서 sinceIso 이후 수정된 페이지들 (오래된 순, 최대 100개).
   * Notion 의 last_edited_time 은 분 단위로 내림된 값이라, 호출 쪽이 1분 여유를 두고 부른다.
   */
  async editedSince(
    databaseId: string,
    label: string,
    sinceIso: string,
  ): Promise<WatchedPage[]> {
    const dataSourceId = await this.dataSourceOfDatabase(databaseId, label);
    const res: any = await this.notion.dataSources.query({
      data_source_id: dataSourceId,
      filter: {
        timestamp: 'last_edited_time',
        last_edited_time: { on_or_after: sinceIso },
      } as any,
      sorts: [{ timestamp: 'last_edited_time', direction: 'ascending' }] as any,
      page_size: 100,
    });
    return (res.results ?? []).map((p: any) => ({
      id: p.id,
      url: p.url ?? '',
      title: titleOf(p.properties),
      createdTime: p.created_time,
      lastEditedTime: p.last_edited_time,
      lastEditedBy: p.last_edited_by?.id ?? '',
      trashed: Boolean(p.in_trash ?? p.archived),
    }));
  }
}

export interface WatchedPage {
  id: string;
  url: string;
  title: string;
  createdTime: string;
  lastEditedTime: string;
  lastEditedBy: string;
  trashed: boolean;
}

/** 어떤 DB 든 type 이 title 인 속성이 제목 */
function titleOf(props: Record<string, any> | undefined): string {
  const t = Object.values(props ?? {}).find(
    (v: any) => v?.type === 'title',
  ) as any;
  return (
    (t?.title ?? [])
      .map((r: any) => r.plain_text ?? '')
      .join('')
      .trim() || '(제목 없음)'
  );
}
