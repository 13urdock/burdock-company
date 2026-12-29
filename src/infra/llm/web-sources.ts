import type Anthropic from '@anthropic-ai/sdk';

export interface Source {
  n: number;
  url: string;
  title: string;
  /** 요약에서 이 출처를 근거로 인용한 원문 조각 (최대 3개) */
  quotes: string[];
}

export interface ExtractedResearch {
  /** 요약 본문. citation 이 붙은 문장 뒤에 [1][2] 표시 */
  summary: string;
  /** 요약에 실제로 인용된 출처 (번호 순) */
  sources: Source[];
  /** 검색은 됐지만 인용되지 않은 결과 (참고용) */
  seenOnly: { url: string; title: string }[];
  /** 검색 도구가 오류를 돌려준 경우 그 코드들 */
  searchErrors: string[];
}

/**
 * 출처(citation)가 필요한 웹 검색 도구.
 * 이 버전의 기본값은 모델이 코드로 검색하고 걸러 낸 출력만 읽는 방식이라, 답에 citation 이 안 붙을 수 있다.
 * 'direct' 로 모델이 검색 결과를 직접 읽게 한다. 대신 입력 토큰을 더 쓴다.
 */
export function webSearchTool(
  maxUses: number,
): Anthropic.Messages.WebSearchTool20260318 {
  return {
    type: 'web_search_20260318',
    name: 'web_search',
    max_uses: maxUses,
    allowed_callers: ['direct'],
  };
}

/** 검색이 어떻게 됐는지 한 줄. 출처가 없을 때 이유를 가려내는 데 쓴다 */
export function describeSearch(
  ex: ExtractedResearch,
  searches: number,
  stopReason: string | null,
): string {
  return [
    `검색 ${searches}회`,
    `검색 결과 ${ex.sources.length + ex.seenOnly.length}개`,
    `답에 인용된 출처 ${ex.sources.length}개`,
    ex.searchErrors.length ? `검색 오류 ${ex.searchErrors.join(', ')}` : '',
    `끝난 이유 ${stopReason}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * web_search 를 쓴 응답 블록들 → 요약 + 번호 붙은 출처.
 * 출처는 LLM 이 쓴 글이 아니라 API 가 붙여 준 citation(url) 에서만 만든다 = 출처를 지어낼 수 없다.
 */
export function extractResearch(
  content: Anthropic.Messages.ContentBlock[],
): ExtractedResearch {
  const byUrl = new Map<string, Source>();
  const seen = new Map<string, string>();
  const searchErrors: string[] = [];
  let summary = '';

  for (const block of content) {
    if (block.type === 'web_search_tool_result') {
      // 성공이면 배열, 실패면 { error_code } 객체 (예외가 아니라 200 응답으로 온다)
      if (Array.isArray(block.content)) {
        for (const r of block.content) seen.set(r.url, r.title);
      } else {
        searchErrors.push(String(block.content?.error_code ?? 'unknown'));
      }
      continue;
    }
    if (block.type !== 'text') continue;

    const marks: number[] = [];
    for (const c of block.citations ?? []) {
      if (c.type !== 'web_search_result_location') continue;
      let src = byUrl.get(c.url);
      if (!src) {
        src = {
          n: byUrl.size + 1,
          url: c.url,
          title: c.title ?? c.url,
          quotes: [],
        };
        byUrl.set(c.url, src);
      }
      if (
        c.cited_text &&
        src.quotes.length < 3 &&
        !src.quotes.includes(c.cited_text)
      )
        src.quotes.push(c.cited_text);
      if (!marks.includes(src.n)) marks.push(src.n);
    }
    summary +=
      block.text + (marks.length ? marks.map((n) => `[${n}]`).join('') : '');
  }

  const sources = [...byUrl.values()];
  const seenOnly = [...seen.entries()]
    .filter(([url]) => !byUrl.has(url))
    .map(([url, title]) => ({ url, title }));
  return { summary: summary.trim(), sources, seenOnly, searchErrors };
}
