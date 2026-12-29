import { Injectable } from '@nestjs/common';
import { settings } from '../../config/settings';
import { LlmConnectionError, LlmService } from '../../infra/llm/llm.service';
import {
  describeSearch,
  extractResearch,
  webSearchTool,
} from '../../infra/llm/web-sources';
import { mergeDraft, plain, PostDraft } from '../../shared/blog/draft';
import {
  checkDraft,
  RuleContext,
  Violation,
} from '../../shared/blog/draft-rules';
import { asArray, errorMessage, isRecord, toText } from '../../shared/unknown';
import { Research, validatePlan, WritePlan, WriteStyle } from './blog.plan';
import {
  COMMENT_PROMPT,
  commentMessage,
  buildFactPrompt,
  buildPlanPrompt,
  planMessage,
  REVIEW_PROMPT,
  reviewMessage,
  rewriteMessage,
  WRITER_PROMPT,
  writeMessage,
} from './writer.prompt';

type Log = (m: string) => void;

export interface Written {
  draft: PostDraft;
  /** 끝까지 못 고친 것. 숨기지 않고 원고와 함께 보여준다 */
  left: Violation[];
  rewrites: number;
}

/**
 * 자료 → 기획 → 초안 → 검사 → 어긋난 곳만 다시 쓰기.
 * 셀 수 있는 규칙은 checkDraft(코드)가, 뜻을 읽어야 아는 규칙은 review(LLM)가 본다. 둘 다 통과하면 끝난다.
 */
@Injectable()
export class BlogWriter {
  constructor(private readonly llm: LlmService) {}

  async research(topic: string, today: string): Promise<Research> {
    const { maxSearches, researchMaxTokens } = settings.blog;
    const res = await this.llm.withServerTools(
      buildFactPrompt(today),
      `<주제>\n${topic}\n</주제>`,
      [webSearchTool(maxSearches)],
      researchMaxTokens,
      settings.research.maxResumes,
    );
    const found = extractResearch(res.content);
    const { summary, sources } = found;
    // 출처 없는 사실로는 글을 쓰지 않는다
    if (!sources.length)
      throw new Error(
        `출처가 있는 자료를 못 찾음 (${describeSearch(found, res.usage.searches, res.stopReason)}). 모델의 답: "${summary.slice(0, 200)}"`,
      );
    return { text: summary, sources };
  }

  plan(o: {
    topic: string;
    note: string;
    research: Research;
    today: string;
    previous?: WritePlan;
  }): Promise<WritePlan> {
    return this.askJson(
      buildPlanPrompt(o.today),
      planMessage({ ...o, research: o.research.text }),
      (v) => validatePlan(v, o.research),
      settings.blog.planMaxTokens,
    );
  }

  /** previous 와 request 를 주면 그 원고를 고친다 */
  async write(
    o: {
      plan: WritePlan;
      style: WriteStyle;
      today: string;
      previous?: PostDraft;
      request?: string;
      /** 전에 고칠 때 적어준 말 */
      notes?: string[];
    },
    log: Log,
  ): Promise<Written> {
    const said = [...(o.notes ?? []), o.request ?? '']
      .filter(Boolean)
      .join('\n');
    const rules = ruleContext(o.plan, o.today, said);
    const base = writeMessage(o);
    let draft = o.previous
      ? await this.rewrite(base, o.previous, [], o.request)
      : await this.ask(base, null);
    // 고치다가 더 나빠질 수도 있어서 가장 나은 원고를 들고 있는다
    let best: { draft: PostDraft; counted: number; left: Violation[] } | null =
      null;
    let reviews = 0;
    let rewrites = 0;
    for (; ; rewrites++) {
      const counted = checkDraft(draft, rules);
      let left = counted;
      // 셀 수 있는 것이 다 맞은 뒤에 뜻을 본다
      if (!counted.length) {
        reviews++;
        left = await this.review(o.plan, said, draft, log);
      }
      if (
        !best ||
        counted.length < best.counted ||
        (counted.length === best.counted && left.length <= best.left.length)
      )
        best = { draft, counted: counted.length, left };
      log(`원고 검사 ${rewrites + 1}회: 어긋난 곳 ${left.length}개`);
      for (const p of left) log(`- ${p.where}: ${p.problem}`);
      if (!left.length || rewrites >= settings.blog.maxRewrites) break;
      // 여기서 또 고치면 검토를 안 받은 원고가 나간다
      if (!counted.length && reviews >= settings.blog.maxReviews) break;
      try {
        draft = await this.rewrite(base, draft, left, o.request);
      } catch (e) {
        log(`다시 쓰기 실패 → 지금까지의 원고를 쓴다: ${errorMessage(e)}`);
        break;
      }
    }
    return { draft: best.draft, left: best.left, rewrites };
  }

  /** 댓글이 무엇을 해 달라는 말인지. post 는 지금 원고 전문 */
  readComment(o: {
    plan: WritePlan;
    research: string;
    post: string;
    comment: string;
  }): Promise<Comment> {
    return this.askJson(
      COMMENT_PROMPT,
      commentMessage(o),
      validateComment,
      settings.blog.reviewMaxTokens,
    );
  }

  private rewrite(
    base: string,
    draft: PostDraft,
    problems: Violation[],
    request?: string,
  ): Promise<PostDraft> {
    return this.ask(rewriteMessage({ base, draft, problems, request }), draft);
  }

  private ask(user: string, base: PostDraft | null): Promise<PostDraft> {
    return this.askJson(
      WRITER_PROMPT,
      user,
      (v) => mergeDraft(base, v),
      settings.blog.draftMaxTokens,
    );
  }

  /** 형식이 틀리면 무엇이 틀렸는지 알려주고 다시 묻는다 */
  private async askJson<T>(
    system: string,
    user: string,
    validate: (v: unknown) => T,
    maxTokens: number,
  ): Promise<T> {
    let last: unknown;
    for (let i = 0; i < settings.blog.maxAsks; i++) {
      const again = last
        ? `\n\n<앞의_답이_거절된_이유>\n${errorMessage(last)}\n</앞의_답이_거절된_이유>`
        : '';
      try {
        return await this.llm.completeJson(
          system,
          user + again,
          validate,
          0,
          maxTokens,
        );
      } catch (e) {
        if (e instanceof LlmConnectionError) throw e;
        last = e;
      }
    }
    throw last;
  }

  /** 검토가 실패하면 통과가 아니라 '검토 못 함' 으로 남긴다 */
  private async review(
    plan: WritePlan,
    said: string,
    draft: PostDraft,
    log: Log,
  ): Promise<Violation[]> {
    const stages = draft.stages.map((s) =>
      s.map((p) => p.lines.map(plain).join('\n')).join('\n\n'),
    );
    try {
      return await this.llm.completeJson(
        REVIEW_PROMPT,
        reviewMessage({ ...draft, stages, plan, said }),
        (v) => validateReview(v, `${draft.title}\n${stages.join('\n')}`),
        1,
        settings.blog.reviewMaxTokens,
      );
    } catch (e) {
      log(`검토 실패: ${errorMessage(e)}`);
      return [
        { where: '전체', problem: '내용 검토를 못 했으니 사실을 직접 확인' },
      ];
    }
  }
}

const ACTIONS = ['change', 'replan', 'save', 'answer'] as const;
export interface Comment {
  action: (typeof ACTIONS)[number];
  answer: string;
}

function validateComment(v: unknown): Comment {
  if (!isRecord(v)) throw new Error('JSON 객체가 아님');
  const action = ACTIONS.find((a) => a === v.action);
  if (!action) throw new Error(`action 은 ${ACTIONS.join(', ')} 중 하나`);
  const answer = toText(v.answer).trim();
  if (action === 'answer' && !answer) throw new Error('answer 가 비었음');
  return { action, answer };
}

/** 원고에 없는 문장을 지적한 것은 버린다 */
export function validateReview(v: unknown, text: string): Violation[] {
  if (!isRecord(v) || !Array.isArray(v.problems))
    throw new Error('problems 배열이 없음');
  const squash = (s: string) => s.replace(/\s/g, '');
  const body = squash(text);
  return asArray(v.problems)
    .filter(isRecord)
    .filter((p) => {
      const quote = squash(plain(toText(p.quote)));
      return quote && body.includes(quote);
    })
    .map((p) => ({
      where: Number(p.stage) ? `${Number(p.stage)}단계` : '전체',
      problem: `"${toText(p.quote)}" → ${toText(p.problem)}`,
    }));
}

/** 원고에 나와도 되는 숫자: 팩트, Annie 가 확인한 기획과 준 글, 오늘 날짜 */
function ruleContext(
  plan: WritePlan,
  today: string,
  said: string,
): RuleContext {
  return {
    keyword: plan.keyword,
    investment: plan.investment,
    knownText: [
      ...plan.facts.map((f) => f.text),
      plan.question,
      plan.reader,
      plan.commentQuestion,
      plan.experience,
      said,
      today.replace(/-/g, ' '),
    ].join('\n'),
  };
}
