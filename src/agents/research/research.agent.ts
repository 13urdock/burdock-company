import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  Capability,
  CommandInput,
  Trigger,
} from '../../core/agent/agent.types';
import { LlmService } from '../../infra/llm/llm.service';
import { NotionService } from '../../infra/notion/notion.service';
import { buildResearchBlocks } from '../../infra/notion/notion.map';
import {
  RESTATE_SYSTEM_PROMPT,
  Restated,
  buildResearchSystemPrompt,
  buildResearchUserMessage,
  validateRestated,
} from './research.prompt';
import { Source, extractResearch } from '../../infra/llm/web-sources';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

/** 스킬 선언: 이 route 가 등록되면 라우터의 research "접수 카드" 를 대신한다 */
export const RESEARCH_ROUTE: AgentRoute = {
  intent: 'research',
  topic: 'research',
  capability:
    '웹 검색으로 조사해서 요약 (출처 URL 전부 포함) 을 #리서치 에 올리고 Notion 리서치 DB 에 저장. 조사·비교·최신 정보 확인 요청.',
};

export interface ResearchOutput extends Restated {
  question: string;
  summary: string;
  sources: Source[];
  seenOnly: { url: string; title: string }[];
  notionPageId: string | null;
  usage: { input: number; output: number; searches: number };
}

/**
 * 리서치 스킬. 요청 정리(LLM) → 웹 검색 + 요약(LLM + 서버 도구) → Discord → Notion.
 * 결과 전체를 AgentResult.data 로 돌려준다 → AgentRun 에 남아서 #학습 스킬이 읽는다.
 */
@Injectable()
export class ResearchAgent implements Agent<CommandInput, ResearchOutput> {
  readonly id = 'research';
  readonly name = '리서치';
  readonly triggers: Trigger[] = [
    { kind: 'command', name: '!리서치', argHint: '<알고 싶은 것>' },
  ];
  readonly needs: Capability[] = ['llm'];
  readonly route = RESEARCH_ROUTE;

  constructor(
    private readonly llm: LlmService,
    private readonly notion: NotionService,
  ) {}

  async run(
    ctx: AgentContext<CommandInput>,
  ): Promise<AgentResult<ResearchOutput>> {
    const question = (ctx.input.text ?? ctx.input.args ?? '').trim();
    if (!question) {
      await ctx.channel.send(
        '뭘 조사할지 써줘. 예: `!리서치 ESP32 토양 수분 센서 정전식 vs 저항식 내구성`',
      );
      return { ok: false, summary: '질문 없음', error: 'BAD_INPUT' };
    }

    // 1) 요청 정리 — 실패하면 원문 그대로 진행 (정리는 있으면 좋은 것, 없어도 조사는 가능)
    let restated: Restated;
    try {
      restated = await this.llm.completeJson(
        RESTATE_SYSTEM_PROMPT,
        question,
        validateRestated,
        1,
        settings.research.restateMaxTokens,
      );
    } catch (e) {
      ctx.log(`요청 정리 실패 → 원문으로 진행: ${errorMessage(e)}`);
      restated = {
        title: question.slice(0, 30),
        restatement: question,
        subQuestions: [question],
        outOfScope: '',
      };
    }
    await ctx.channel.send(
      `🔎 **리서치 시작: ${restated.title}**\n${restated.restatement}\n` +
        restated.subQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n') +
        (restated.outOfScope ? `\n_범위 밖: ${restated.outOfScope}_` : '') +
        '\n(검색 중... 1~3분 걸려)',
    );

    // 2) 검색 + 요약. API 오류는 throw → Runner 가 알림 (아무것도 저장 안 된 상태)
    const res = await this.llm.withServerTools(
      buildResearchSystemPrompt(ctx.day.dateString),
      buildResearchUserMessage({ question, ...restated }),
      [
        {
          type: 'web_search_20260318',
          name: 'web_search',
          max_uses: settings.research.maxSearches,
        },
      ],
      settings.research.maxTokens,
      settings.research.maxResumes,
    );
    if (res.stopReason === 'refusal')
      throw new Error('모델이 이 요청을 거절함 (stop_reason=refusal)');
    const ex = extractResearch(res.content);
    if (!ex.summary)
      throw new Error(`요약이 비어 있음 (stop_reason=${res.stopReason})`);
    if (ex.searchErrors.length)
      ctx.log(`검색 오류 코드: ${ex.searchErrors.join(', ')}`);
    const cut =
      res.stopReason === 'max_tokens' || res.stopReason === 'pause_turn';

    // 3) Discord
    await ctx.channel.send(
      [
        `📚 **${restated.title}**`,
        ex.summary,
        cut
          ? '\n_⚠️ 응답이 길이 한도에서 잘렸어. 질문을 좁혀서 다시 해줘._'
          : '',
        '',
        `**출처 (${ex.sources.length})**`,
        ...ex.sources.map((s) => `[${s.n}] ${s.title} — <${s.url}>`),
        ex.sources.length === 0
          ? '_인용된 출처가 없어. 이 요약은 근거가 약하니 그대로 믿지 마._'
          : '',
        ex.seenOnly.length
          ? `_(검색에서 본 자료 ${ex.seenOnly.length}개는 인용 안 됨 — Notion 에는 안 남김)_`
          : '',
        `_검색 ${res.usage.searches}회 · 토큰 in ${res.usage.input} / out ${res.usage.output}_`,
      ]
        .filter((l) => l !== '')
        .join('\n'),
    );

    // 4) Notion — 실패해도 Discord 결과는 이미 나갔다. ok:false 로 #알림 에 알린다
    const data: Omit<ResearchOutput, 'notionPageId'> = {
      question,
      ...restated,
      summary: ex.summary,
      sources: ex.sources,
      seenOnly: ex.seenOnly,
      usage: res.usage,
    };
    try {
      const pageId = await this.notion.createPage(
        'research',
        { title: restated.title, date: ctx.day.dateString, question },
        buildResearchBlocks({
          ...restated,
          summary: ex.summary,
          sources: ex.sources,
        }),
      );
      await ctx.channel.send('Notion 리서치 DB 에 저장했어.');
      return {
        ok: true,
        summary: `리서치: ${restated.title} (출처 ${ex.sources.length}, 검색 ${res.usage.searches})`,
        data: { ...data, notionPageId: pageId },
        artifacts: [{ kind: 'notion-page', ref: pageId }],
      };
    } catch (e) {
      const error = errorMessage(e);
      await ctx.channel.send(
        `Notion 저장 실패: ${error}\n(위 결과는 실행 기록에 남아 있어서 #학습 에서는 쓸 수 있어)`,
      );
      return {
        ok: false,
        summary: `리서치 완료, Notion 저장 실패: ${restated.title}`,
        data: { ...data, notionPageId: null },
        error,
      };
    }
  }
}
