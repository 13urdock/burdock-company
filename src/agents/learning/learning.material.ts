/**
 * #학습 설명의 재료 모으기 (순수 함수 부분). 재료 = 그날의 실행 로그(AgentRun) + git 커밋.
 * LLM 에는 이 재료만 준다 → 재료에 없는 디버깅 과정은 "기록 없음" 이 된다.
 */

import { asArray, isRecord, toText } from '../../shared/unknown';

export interface RunRow {
  agentId: string;
  ok: boolean;
  summary: string;
  data: string | null;
  error: string | null;
  startedAt: Date;
}

export interface ResearchItem {
  n: number;
  question: string;
  title: string;
  restatement: string;
  subQuestions: string[];
  summary: string;
  sources: { n: number; title: string; url: string }[];
}

export interface CodingItem {
  n: number;
  request: string;
  title: string;
  branch: string;
  ok: boolean;
  result: string;
  report: string | null;
  commits: string;
  diffstat: string;
}

export interface Material {
  research: ResearchItem[];
  coding: CodingItem[];
  /** 그 밖의 봇 실행 한 줄씩 (회고 저장 등) */
  otherRuns: string[];
}

function payload(r: RunRow): Record<string, unknown> | null {
  if (!r.data) return null;
  try {
    const saved: unknown = JSON.parse(r.data);
    return isRecord(saved) && isRecord(saved.data) ? saved.data : null;
  } catch {
    return null;
  }
}

/** AgentRun 행들 → 리서치·코딩·기타로 나눈다. 데이터가 깨진 행은 한 줄 요약으로만 */
export function collectRuns(rows: RunRow[]): Material {
  const m: Material = { research: [], coding: [], otherRuns: [] };
  for (const r of rows) {
    const d = payload(r);
    if (r.agentId === 'research' && d?.summary) {
      m.research.push({
        n: m.research.length + 1,
        question: toText(d.question),
        title: toText(d.title),
        restatement: toText(d.restatement),
        subQuestions: asArray(d.subQuestions).map(toText),
        summary: toText(d.summary),
        sources: asArray(d.sources)
          .filter(isRecord)
          .map((s) => ({
            n: Number(s.n),
            title: toText(s.title ?? s.url),
            url: toText(s.url),
          })),
      });
    } else if (r.agentId === 'coding' && d?.branch) {
      m.coding.push({
        n: m.coding.length + 1,
        request: toText(d.request),
        title: isRecord(d.spec) ? toText(d.spec.title) : '',
        branch: toText(d.branch),
        ok: r.ok,
        result: toText(d.result).slice(0, 2000),
        report: typeof d.report === 'string' ? d.report.slice(0, 15000) : null,
        commits: toText(d.commits),
        diffstat: toText(d.diffstat).slice(-1500),
      });
    } else if (r.agentId !== 'learning' && r.agentId !== 'chat') {
      m.otherRuns.push(
        `${r.agentId}: ${r.ok ? 'ok' : 'fail'} — ${r.summary}${r.error ? ` (${r.error.slice(0, 120)})` : ''}`,
      );
    }
  }
  return m;
}

export function isEmpty(m: Material, gitLog: string): boolean {
  return (
    !m.research.length &&
    !m.coding.length &&
    !m.otherRuns.length &&
    !gitLog.trim()
  );
}

/** LLM 입력. 커밋 로그는 길면 뒤를 자른다 */
export function formatMaterial(m: Material, gitLog: string): string {
  const parts: string[] = [];
  for (const c of m.coding)
    parts.push(
      `<코딩_봇_작업 n="${c.n}" 성공="${c.ok}">\n요청: ${c.request}\n제목: ${c.title}\n브랜치: ${c.branch}\n` +
        `마지막_메시지: ${c.result}\n커밋:\n${c.commits}\n변경:\n${c.diffstat}\n` +
        `보고서:\n${c.report ?? '(보고서 없음)'}\n</코딩_봇_작업>`,
    );
  for (const r of m.research)
    parts.push(
      `<리서치 n="${r.n}">\n원문_요청: ${r.question}\n정리된_요청: ${r.restatement}\n하위_질문: ${r.subQuestions.join(' / ')}\n` +
        `요약:\n${r.summary}\n출처_수: ${r.sources.length}\n</리서치>`,
    );
  if (m.otherRuns.length)
    parts.push(`<기타_봇_실행>\n${m.otherRuns.join('\n')}\n</기타_봇_실행>`);
  if (gitLog.trim())
    parts.push(
      `<git_커밋 설명="봇 밖(Claude Code 세션 등)에서 한 작업 포함. 커밋 메시지와 변경 파일뿐, 디버깅 과정은 없음">\n${gitLog.slice(0, 20000)}\n</git_커밋>`,
    );
  return parts.join('\n\n');
}

/** 리서치 출처는 LLM 이 빠뜨리지 않게 코드가 직접 붙인다 */
export function formatSources(m: Material): string {
  if (!m.research.length) return '';
  return [
    '**📎 리서치 출처 전체**',
    ...m.research.map(
      (r) =>
        `__리서치 ${r.n}. ${r.title}__\n` +
        (r.sources.length
          ? r.sources.map((s) => `[${s.n}] ${s.title} — <${s.url}>`).join('\n')
          : '(인용된 출처 없음)'),
    ),
  ].join('\n');
}
