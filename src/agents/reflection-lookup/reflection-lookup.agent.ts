import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  CommandInput,
  Trigger,
} from '../../core/agent/agent.types';
import { EntriesService } from '../../shared/entries/entries.service';
import { LlmService } from '../../infra/llm/llm.service';
import { NotionService } from '../../infra/notion/notion.service';
import {
  DateRange,
  checkRange,
  defaultRange,
  hasNoDateHint,
  isValidDate,
  parseCategoryFilter,
  parseDateRange,
} from '../../shared/reflection/date-range';
import { buildRangeSystemPrompt } from './reflection-lookup.prompt';
import { USAGE, formatLookup } from './reflection-lookup.format';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

/** 스킬 선언: 라우터가 이 설명을 보고 "지난주 회고 보여줘" 를 이 봇에 보낸다 */
export const REFLECTION_LOOKUP_ROUTE: AgentRoute = {
  intent: 'reflection-lookup',
  topic: 'reflection',
  capability:
    'Notion 에 저장된 일간 회고를 날짜·기간으로 조회해서 보여줌 (어제, 지난주, 11월, 12/1~12/7, "배운 것만" 같은 분류 필터). 읽기 전용: 정리·수정·삭제는 안 함. 한 번에 최대 92일.',
};

export interface LookupOutput {
  from: string;
  to: string;
  count: number;
  /** 기간을 어떻게 알아냈는지 (디버깅·학습용) */
  rangeSource: 'rule' | 'default' | 'llm';
}

type Result = AgentResult<LookupOutput>;

/**
 * 회고 조회 스킬. 저장된 회고의 원본은 Notion 일간 DB 뿐이다
 * (SQLite 메모는 !회고 정리·저장 뒤 지워진다).
 *
 * 흐름: 기간 해석(규칙 → 없으면 기본 7일 → 그래도 모르면 LLM) → Notion 조회 → (적으면) 본문 → 출력
 * 읽기만 하므로 되묻지 않는다 (needs 에 interactive 없음 → oneway 채널에서도 동작).
 */
@Injectable()
export class ReflectionLookupAgent implements Agent<
  CommandInput,
  LookupOutput
> {
  readonly id = 'reflection-lookup';
  readonly name = '회고 조회';
  readonly triggers: Trigger[] = [
    {
      kind: 'command',
      name: '!회고',
      sub: '조회',
      argHint: '[어제|지난주|12/1~12/7]',
    },
  ];
  readonly route = REFLECTION_LOOKUP_ROUTE;

  constructor(
    private readonly notion: NotionService,
    private readonly entries: EntriesService,
    private readonly llm: LlmService,
  ) {}

  async run(ctx: AgentContext<CommandInput>): Promise<Result> {
    // #메인 자연어면 원문, 명령어면 인자
    const query = (ctx.input.text ?? ctx.input.args ?? '').trim();
    const today = ctx.day.dateString; // 5AM 경계 적용된 오늘

    // 1) 기간 해석
    const resolved = await this.resolveRange(ctx, query, today);
    if (!resolved) {
      await ctx.channel.send(USAGE);
      return {
        ok: false,
        summary: `기간 해석 실패: ${query}`,
        error: 'BAD_INPUT',
      };
    }
    const checked = checkRange(resolved.range, today);
    if ('error' in checked) {
      await ctx.channel.send(checked.error);
      return { ok: false, summary: checked.error, error: 'BAD_INPUT' };
    }
    const range = checked.range;
    const categories = parseCategoryFilter(query);
    ctx.log(
      `기간 ${range.from}~${range.to} (${resolved.source}) 분류=${categories.join(',') || '전부'}`,
    );

    // 2) Notion 조회 — 실패하면 throw → Runner 가 "회고 조회 오류: …" 로 알리고 #알림 으로 간다
    const all = await this.notion.queryDaily(range.from, range.to);
    const pages = categories.length
      ? all.filter((p) => p.categories.some((c) => categories.includes(c)))
      : all;

    // 3) 본문: 적을 때만. 한 페이지 실패는 그 항목만 "(본문을 못 불러왔어)" 로 (전체는 계속)
    const bodies = new Map<string, string[] | null>();
    if (
      pages.length > 0 &&
      pages.length <= settings.reflectionLookup.detailLimit
    ) {
      await Promise.all(
        pages.map(async (p) => {
          try {
            bodies.set(p.id, await this.notion.pageLines(p.id));
          } catch (e) {
            ctx.log(`본문 조회 실패 ${p.id}: ${errorMessage(e)}`);
            bodies.set(p.id, null);
          }
        }),
      );
    }

    // 4) 기간에 오늘이 있으면 아직 정리 안 된 메모 수 (부가 정보라 실패해도 무시)
    let unsavedToday: number | null = null;
    if (range.to >= today) {
      unsavedToday = await this.entries
        .findToday('reflection', ctx.day)
        .then((es) => es.length)
        .catch(() => null);
    }

    await ctx.channel.send(
      formatLookup({ range, pages, bodies, categories, unsavedToday }),
    );
    return {
      ok: true,
      summary: `${range.label} 회고 ${pages.length}개 조회`,
      data: {
        from: range.from,
        to: range.to,
        count: pages.length,
        rangeSource: resolved.source,
      },
    };
  }

  /** 규칙 → 기본값 → LLM 순. 셋 다 안 되면 null */
  private async resolveRange(
    ctx: AgentContext<CommandInput>,
    query: string,
    today: string,
  ): Promise<{ range: DateRange; source: LookupOutput['rangeSource'] } | null> {
    const rule = parseDateRange(query, today);
    if (rule) return { range: rule, source: 'rule' };
    if (hasNoDateHint(query))
      return { range: defaultRange(today), source: 'default' };

    try {
      const r = await this.llm.completeJson(
        buildRangeSystemPrompt(today),
        query,
        validateLlmRange,
        1,
        settings.reflectionLookup.maxTokens,
      );
      if ('error' in r) {
        ctx.log(`LLM 도 기간을 못 정함: ${r.error}`);
        return null;
      }
      return { range: { ...r, label: query.slice(0, 30) }, source: 'llm' };
    } catch (e) {
      ctx.log(`LLM 기간 추출 실패: ${errorMessage(e)}`);
      return null;
    }
  }
}

/** LLM JSON 검증. 형식이 틀리면 throw → completeJson 이 한 번 더 묻는다 */
export function validateLlmRange(
  v: unknown,
): { from: string; to: string } | { error: string } {
  const o = (v ?? {}) as Record<string, unknown>;
  if (typeof o.error === 'string') return { error: o.error };
  const ok = (s: unknown) => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    return isValidDate(y, m, d);
  };
  if (!ok(o.from) || !ok(o.to))
    throw new Error('from/to 가 있는 날짜(YYYY-MM-DD)가 아님');
  const [from, to] = [o.from as string, o.to as string].sort();
  return { from, to };
}
