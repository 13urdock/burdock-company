import { Injectable } from '@nestjs/common';
import { Client } from '@notionhq/client';

export interface DailyReflectionPage {
  what: string;
  category: string; // keep | learned | problem
  tags: string[];
  date: string; // 'YYYY-MM-DD'
}

/**
 * 일간 회고를 Notion 일간 DB 에 저장. (일간만. 주간/월간은 이 패턴 복제)
 */
@Injectable()
export class NotionService {
  private notion = new Client({ auth: process.env.NOTION_REFLECTION_TOKEN });
  private dailyDbId = process.env.NOTION_DB_DAILY!;

  // ============================================================
  // property 이름 매핑.
  // ⚠️ scripts/notion-inspect.ts 실행 결과와 다르면 여기만 고치면 됨.
  //   - 특히 'what' 이 Notion 에서 title 타입이라고 가정함(밑의 createDaily 참고).
  //     inspect 결과 title 이 다른 property 면, createDaily 의 title 부분을 그쪽으로 옮길 것.
  // ============================================================

  private P = {
    what: 'what', // title 타입으로 가정
    date: '날짜', // date 타입
    tags: '태그', // multi_select 타입
    category: '분류', // select 타입 (keep/learned/problem)
  };

  async createDaily(item: DailyReflectionPage) {
    return this.notion.pages.create({
      parent: { database_id: this.dailyDbId },
      properties: {
        [this.P.what]: {
          title: [{ text: { content: item.what } }],
        },
        [this.P.date]: {
          date: { start: item.date },
        },
        [this.P.tags]: {
          multi_select: item.tags.map((name) => ({ name })),
        },
        [this.P.category]: {
          select: { name: item.category },
        },
      } as any,
    });
  }

  async createWeekly(item: any) {}

  async createMonthly(item: any) {}
}
