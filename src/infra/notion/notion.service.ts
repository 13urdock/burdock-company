import { Injectable } from '@nestjs/common';
import { Client } from '@notionhq/client';
import { DAILY, NOTION_DBS, NotionDbKey, NotionDbProps } from './notion.map';

export type { DailyReflectionPage } from './notion.map';

/** 날짜로 찾은 기존 일간 페이지 (같은 날 재실행 시 이어쓰기용) */
export interface ExistingDailyPage {
  id: string;
  title: string;
  categories: string[];
  tags: string[];
}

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
    if (children.length > 100) await this.appendBlocks(page.id, children.slice(100));
    return page.id;
  }

  /** 기존 페이지 property 덮어쓰기 */
  async updatePage<K extends NotionDbKey>(
    dbKey: K,
    pageId: string,
    props: NotionDbProps[K],
  ): Promise<void> {
    await this.notion.pages.update({
      page_id: pageId,
      properties: NOTION_DBS[dbKey].build(props) as any,
    });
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

  /** 일간 DB 에서 날짜(YYYY-MM-DD)가 같은 페이지 1개. 없으면 null. */
  async findDailyByDate(date: string): Promise<ExistingDailyPage | null> {
    const dataSourceId = await this.dataSourceOf('daily');
    const res: any = await this.notion.dataSources.query({
      data_source_id: dataSourceId,
      filter: { property: DAILY.date, date: { equals: date } } as any,
      page_size: 1,
    });
    const page = res.results?.[0];
    if (!page) return null;
    const p = page.properties ?? {};
    return {
      id: page.id,
      title: (p[DAILY.title]?.title ?? []).map((t: any) => t.plain_text).join(''),
      categories: (p[DAILY.category]?.multi_select ?? []).map((o: any) => o.name),
      tags: (p[DAILY.tags]?.multi_select ?? []).map((o: any) => o.name),
    };
  }

  private async dataSourceOf(dbKey: NotionDbKey): Promise<string> {
    const envVar = NOTION_DBS[dbKey].envVar;
    const databaseId = process.env[envVar];
    if (!databaseId) throw new Error(`${envVar} 가 설정되지 않음`);

    const cached = this.dataSourceIds.get(databaseId);
    if (cached) return cached;

    const db: any = await this.notion.databases.retrieve({
      database_id: databaseId,
    });
    const sources: { id: string }[] = db.data_sources ?? [];
    if (sources.length === 0) {
      throw new Error(
        `${envVar} 가 링크된 DB 뷰(원본 아님)를 가리킴. 원본 DB 페이지의 ID 로 바꿔줘.`,
      );
    }
    this.dataSourceIds.set(databaseId, sources[0].id);
    return sources[0].id;
  }
}
