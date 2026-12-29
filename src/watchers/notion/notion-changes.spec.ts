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
  it('NOTION_WATCH 가 있으면 그것만, 없으면 값 있는 NOTION_DB_* 전부', () => {
    const env = {
      NOTION_DB_DAILY: 'a',
      NOTION_DB_RESEARCH_AI: 'b',
      NOTION_DB_EMPTY: '',
    } as any;
    expect(watchTargets(env).map((t) => t.label)).toEqual([
      'DAILY',
      'RESEARCH_AI',
    ]);
    expect(
      watchTargets({ ...env, NOTION_WATCH: 'NOTION_DB_DAILY' }).map(
        (t) => t.label,
      ),
    ).toEqual(['DAILY']);
  });
});
