import { selectChanges, watchTargets } from './notion-changes';

const page = (over: Partial<any> = {}) => ({
  id: 'p1',
  url: 'https://notion.so/p1',
  title: '제목',
  createdTime: '2026-12-01T00:00:00.000Z',
  lastEditedTime: '2026-12-17T10:00:00.000Z',
  lastEditedBy: 'annie',
  trashed: false,
  ...over,
});

describe('selectChanges', () => {
  const cursor = '2026-12-17T09:55:30.000Z';
  const cutoff = '2026-12-17T10:05:00.000Z';
  it('cursor~cutoff 사이에 사람이 고친 페이지만', () => {
    const r = selectChanges(
      [
        page(),
        page({ id: 'bot', lastEditedBy: 'bot' }),
        page({ id: 'trash', trashed: true }),
        page({ id: 'writing', lastEditedTime: '2026-12-17T10:06:00.000Z' }),
        page({ id: 'old', lastEditedTime: '2026-12-17T09:50:00.000Z' }),
      ],
      'DAILY',
      cursor,
      cutoff,
      'bot',
    );
    expect(r.map((c) => c.pageId)).toEqual(['p1']);
    expect(r[0]).toMatchObject({ kind: 'edited', db: 'DAILY' });
  });
  it('분 단위 내림 때문에 cursor 1분 전 수정도 잡는다', () => {
    const r = selectChanges(
      [page({ lastEditedTime: '2026-12-17T09:55:00.000Z' })],
      'D',
      cursor,
      cutoff,
      'bot',
    );
    expect(r).toHaveLength(1);
  });
  it('cursor 이후 생성이면 created', () => {
    const r = selectChanges(
      [page({ createdTime: '2026-12-17T09:58:00.000Z' })],
      'D',
      cursor,
      cutoff,
      'bot',
    );
    expect(r[0].kind).toBe('created');
  });
});

describe('watchTargets', () => {
  const databases = { NOTION_DB_DAILY: 'a', NOTION_DB_RESEARCH_AI: 'b' };
  it('고른 게 없으면 전부, 있으면 그것만', () => {
    expect(watchTargets(databases).map((t) => t.label)).toEqual([
      'DAILY',
      'RESEARCH_AI',
    ]);
    expect(
      watchTargets(databases, ['NOTION_DB_DAILY']).map((t) => t.label),
    ).toEqual(['DAILY']);
  });
  it('값이 없는 키를 고르면 건너뛴다', () => {
    expect(watchTargets(databases, ['NOTION_DB_NONE'])).toEqual([]);
  });
});
