import { AgentContext, AgentResult } from '../../core/agent/agent.types';
import { NotionService } from '../../infra/notion/notion.service';
import {
  DailyPageSummary,
  DAILY_TEMPLATE,
} from '../../infra/notion/notion.map';
import {
  checkRange,
  defaultRange,
  hasNoDateHint,
  parseDateRange,
  shortLabel,
} from './date-range';
import { settings } from '../../config/settings';

/** 한 번에 고를 수 있는 최대 항목 수 (Discord 버튼 25개 - 취소 1개) */
export const MAX_PICK = 24;
const CANCEL = '취소';

export type PickResult =
  | { ok: true; page: DailyPageSummary }
  | { ok: false; result: AgentResult<any> };

/**
 * 수정·삭제 스킬 공통: 요청 문장 → 기간 → Notion 항목 목록 → 하나 고르기.
 *  - "어제 2번" 처럼 번호가 있으면 버튼 없이 그 항목
 *  - 기간이 없으면 최근 7일. 규칙으로 못 읽으면 사용법 (파괴적 작업이라 LLM 추측은 쓰지 않음)
 *  - 1개뿐이어도 버튼으로 한 번 고르게 한다 (다음 단계에 확인 버튼이 또 있음)
 */
export async function pickDailyPage(
  ctx: AgentContext<any>,
  notion: NotionService,
  query: string,
  verb: string, // '수정' | '삭제' — 안내 문구용
  usage: string,
): Promise<PickResult> {
  const today = ctx.day.dateString;
  const parsed =
    parseDateRange(query, today) ??
    (hasNoDateHint(query) ? defaultRange(today) : null);
  if (!parsed) {
    await ctx.channel.send(usage);
    return fail(`기간 해석 실패: ${query}`, 'BAD_INPUT');
  }
  const checked = checkRange(parsed, today);
  if ('error' in checked) {
    await ctx.channel.send(checked.error);
    return fail(checked.error, 'BAD_INPUT');
  }
  const range = checked.range;

  const pages = await notion.queryDaily(range.from, range.to); // 실패는 throw → Runner
  if (pages.length === 0) {
    await ctx.channel.send(
      `${range.label} (${range.from} ~ ${range.to}) 에 저장된 회고가 없어.`,
    );
    return {
      ok: false,
      result: { ok: true, summary: `${verb} 대상 없음 (${range.label})` },
    };
  }

  const n = /(\d+)\s*번/.exec(query);
  if (n) {
    const idx = Number(n[1]) - 1;
    if (pages[idx]) return { ok: true, page: pages[idx] };
    await ctx.channel.send(
      `${range.label} 회고는 ${pages.length}개라서 ${n[1]}번은 없어.\n${list(pages)}`,
    );
    return fail(`없는 번호 ${n[1]}`, 'BAD_INPUT');
  }

  if (pages.length > MAX_PICK) {
    await ctx.channel.send(
      `${range.label} 회고가 ${pages.length}개라 버튼으로 고르기엔 많아. 하루를 지정하거나 "12/1 2번"처럼 번호까지 써줘.`,
    );
    return fail('항목이 너무 많음', 'BAD_INPUT');
  }

  const labels = pages.map((p, i) =>
    `${i + 1}. ${p.date.slice(5)} ${p.title}`.slice(0, 80),
  );
  const a = await ctx.channel.ask({
    type: 'choice',
    question: `${verb}할 회고를 골라줘 (${range.label}):\n${list(pages)}`,
    options: [...labels, CANCEL],
    timeoutMs: settings.reflectionPick.timeoutMs,
  });
  if (a.status === 'unsupported') {
    await ctx.channel.send(
      `여기선 버튼을 못 써. "${range.label} 2번"처럼 번호까지 써줘.`,
    );
    return fail('버튼 불가 채널', 'BAD_INPUT');
  }
  if (a.status === 'timeout') {
    await ctx.channel.send('시간이 지나서 그만둘게. 아무것도 안 바꿨어.');
    return fail(`${verb} 대상 선택 타임아웃`, 'ASK_TIMEOUT');
  }
  if (a.value === CANCEL) {
    await ctx.channel.send('취소했어. 아무것도 안 바꿨어.');
    return {
      ok: false,
      result: { ok: true, summary: `${verb} 취소 (대상 선택)` },
    };
  }
  return { ok: true, page: pages[labels.indexOf(a.value)] };
}

/** 항목 1개를 사람이 읽을 모양으로 */
export function describePage(p: DailyPageSummary): string {
  const cats = p.categories
    .map((c) => DAILY_TEMPLATE.labels[c] ?? c)
    .join(', ');
  return `**${p.title}** · ${p.date ? shortLabel(p.date) : '(날짜 없음)'}${cats ? ` · ${cats}` : ''}${
    p.tags.length ? ` · #${p.tags.join(' #')}` : ''
  }`;
}

function list(pages: DailyPageSummary[]): string {
  return pages
    .map((p, i) => `${i + 1}. ${p.date.slice(5)} ${p.title}`)
    .join('\n');
}

function fail(summary: string, error: string): PickResult {
  return { ok: false, result: { ok: false, summary, error } };
}
