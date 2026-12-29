import { extractResearch } from './research.sources';

const cite = (url: string, cited_text: string) => ({
  type: 'web_search_result_location' as const,
  url,
  title: `T ${url}`,
  cited_text,
  encrypted_index: 'x',
});

describe('extractResearch', () => {
  it('citation → 번호 붙은 출처, 같은 URL 은 같은 번호', () => {
    const ex = extractResearch([
      { type: 'text', text: '서론. ', citations: null },
      {
        type: 'web_search_tool_result',
        tool_use_id: 't',
        caller: { type: 'direct' },
        content: [
          {
            type: 'web_search_result',
            url: 'https://a',
            title: 'A',
            encrypted_content: '',
            page_age: null,
          },
          {
            type: 'web_search_result',
            url: 'https://unused',
            title: 'U',
            encrypted_content: '',
            page_age: null,
          },
        ],
      },
      {
        type: 'text',
        text: '정전식이 오래간다.',
        citations: [cite('https://a', 'q1'), cite('https://b', 'q2')],
      },
      { type: 'text', text: ' 다시 A.', citations: [cite('https://a', 'q3')] },
    ] as Parameters<typeof extractResearch>[0]);
    expect(ex.summary).toBe('서론. 정전식이 오래간다.[1][2] 다시 A.[1]');
    expect(ex.sources.map((s) => [s.n, s.url])).toEqual([
      [1, 'https://a'],
      [2, 'https://b'],
    ]);
    expect(ex.sources[0].quotes).toEqual(['q1', 'q3']);
    expect(ex.seenOnly).toEqual([{ url: 'https://unused', title: 'U' }]);
  });
  it('검색 오류는 예외가 아니라 코드로 모은다', () => {
    const ex = extractResearch([
      {
        type: 'web_search_tool_result',
        tool_use_id: 't',
        caller: { type: 'direct' },
        content: {
          type: 'web_search_tool_result_error',
          error_code: 'max_uses_exceeded',
        },
      },
    ] as Parameters<typeof extractResearch>[0]);
    expect(ex.searchErrors).toEqual(['max_uses_exceeded']);
    expect(ex.summary).toBe('');
  });
});
