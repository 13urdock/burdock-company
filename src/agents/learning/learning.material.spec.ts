import { collectRuns, formatSources, isEmpty } from './learning.material';

const row = (agentId: string, data: unknown, ok = true) => ({
  agentId,
  ok,
  summary: `${agentId} 요약`,
  error: null,
  startedAt: new Date(),
  data: data === undefined ? null : JSON.stringify({ data }),
});

describe('collectRuns', () => {
  it('리서치·코딩·기타로 나누고 chat 은 뺀다', () => {
    const m = collectRuns([
      row('research', {
        question: 'Q',
        title: 'T',
        restatement: 'R',
        subQuestions: ['s'],
        summary: 'S',
        sources: [{ n: 1, title: 'A', url: 'https://a' }],
      }),
      row(
        'coding',
        {
          request: 'req',
          spec: { title: 'C' },
          branch: 'bot/x',
          report: '# 보고서',
        },
        false,
      ),
      row('chat', { reply: 'hi' }),
      row('reflection', undefined),
      { ...row('research', null), data: '{깨진 json' },
    ]);
    expect(m.research).toHaveLength(1);
    expect(m.coding[0]).toMatchObject({
      title: 'C',
      branch: 'bot/x',
      ok: false,
      report: '# 보고서',
    });
    expect(m.otherRuns).toHaveLength(2); // reflection + 깨진 research
    expect(formatSources(m)).toContain('<https://a>');
  });
  it('아무것도 없으면 empty', () => {
    expect(isEmpty(collectRuns([]), '')).toBe(true);
    expect(isEmpty(collectRuns([]), 'abc123 커밋')).toBe(false);
  });
});
