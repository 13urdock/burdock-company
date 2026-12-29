import type { WatchedPage } from '../../infra/notion/notion.service';

export interface NotionChange {
  pageId: string;
  url: string;
  title: string;
  /** 어느 DB (.env 키에서 NOTION_DB_ 를 뗀 이름: DAILY, RESEARCH_AI ...) */
  db: string;
  kind: 'created' | 'edited';
  lastEditedTime: string;
}

/**
 * 이번 회차에 알릴 변화를 고른다 (순수 함수).
 * - 봇 자신이 고친 페이지는 뺀다 (회고 저장·수정 때마다 알림이 오면 안 되니까)
 * - 휴지통 페이지는 뺀다
 * - "다 고쳤다" 고 볼 수 있게 cutoff(지금 - 안정 대기) 이전에 마지막으로 수정된 것만.
 *   쓰는 중인 페이지는 다음 회차로 미룬다 → 한 번 편집에 알림 한 번
 * - cursor 이후 생성됐으면 created, 아니면 edited
 */
export function selectChanges(
  pages: WatchedPage[],
  db: string,
  cursorIso: string,
  cutoffIso: string,
  botUserId: string,
): NotionChange[] {
  const cursor = Date.parse(cursorIso) - 60_000; // last_edited_time 이 분 단위 내림이라 1분 여유
  const cutoff = Date.parse(cutoffIso);
  return pages
    .filter((p) => !p.trashed && p.lastEditedBy !== botUserId)
    .filter((p) => {
      const t = Date.parse(p.lastEditedTime);
      return t >= cursor && t < cutoff;
    })
    .map((p) => ({
      pageId: p.id,
      url: p.url,
      title: p.title,
      db,
      kind: Date.parse(p.createdTime) >= cursor ? 'created' : 'edited',
      lastEditedTime: p.lastEditedTime,
    }));
}

/** 감시할 DB 목록: only(.env 키 이름들)가 있으면 그것만, 없으면 databases 전부 */
export function watchTargets(
  databases: Record<string, string>,
  only: string[] = [],
): { label: string; envVar: string; databaseId: string }[] {
  const names = only.length ? only : Object.keys(databases);
  return names
    .filter((k) => databases[k])
    .map((k) => ({
      envVar: k,
      label: k.replace(/^NOTION_DB_/, ''),
      databaseId: databases[k],
    }));
}
