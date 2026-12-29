import { Injectable } from '@nestjs/common';
import { settings } from '../../config/settings';
import type { AgentContext, AskSpec } from '../../core/agent/agent.types';
import type { Source } from '../../infra/llm/web-sources';
import { renderDraft } from '../../shared/blog/draft';
import { count } from '../../shared/blog/draft-rules';
import { styleFor, WritePlan } from './blog.plan';
import {
  createWork,
  editedByHand,
  loadWork,
  nextTurn,
  saveWork,
  Work,
} from './blog.work';
import { BlogWriter, Written } from './blog.writer';

/** saveNow: Annie 가 원고를 읽고 네이버 저장까지 하라고 했다 */
export type WriteOutcome =
  | { status: 'written'; name: string; title: string; saveNow: boolean }
  | { status: 'cancelled' }
  | { status: 'rejected'; reason: string };

const GO = '이대로 쓰기';
const CHANGE = '경험·고칠 점 적기';
const CANCEL = '그만두기';
const SAVE = '이미지 만들고 네이버 저장';
const REVISE = '고쳐 쓰기';
const KEEP = '원고만 두기';

/** 게시판이 없는 화면(터미널 등)에서 쓰는 순서. 게시판이 있으면 blog.post-flow.ts
 * 주제 → 자료 → 기획 확인 → 원고 → 읽고 고치기. 네이버에는 여기서 손대지 않는다
 */
@Injectable()
export class BlogWriteFlow {
  constructor(private readonly writer: BlogWriter) {}

  async create(ctx: AgentContext, topic: string): Promise<WriteOutcome> {
    const today = ctx.day.dateString;
    await ctx.channel.send(
      `🔎 **${topic.slice(0, 100)}** 자료부터 찾아볼게. 기획이 나오면 물어볼게.`,
    );
    const research = await this.writer.research(topic, today);
    let note = '';
    let plan = await this.writer.plan({ topic, note, research, today });

    for (;;) {
      await ctx.channel.send(describePlan(plan, research.sources));
      const picked = await this.choose(ctx, '이 기획으로 쓸까?', [
        GO,
        CHANGE,
        CANCEL,
      ]);
      if (picked === CANCEL) return { status: 'cancelled' };
      if (picked !== CHANGE) {
        // 답할 수 없는 상황이면 기획대로 쓴다. 파일로만 남으니 나중에 고칠 수 있다
        if (!picked)
          await ctx.channel.send('답이 없어서 위 기획대로 원고까지 써둘게.');
        break;
      }
      const more = await this.write(
        ctx,
        '직접 겪은 일이나 바꾸고 싶은 점을 한 메시지로 적어줘. (예: "나는 하이닉스 3주 갖고 있어. 독자는 처음 산 사람으로")',
      );
      if (!more) continue;
      note = [note, more].filter(Boolean).join('\n');
      plan = await this.writer.plan({
        topic,
        note,
        research,
        today,
        previous: plan,
      });
    }

    await ctx.channel.send('✍️ 원고를 쓰고 규칙을 세어볼게. 몇 분 걸려.');
    const style = styleFor(nextTurn(), !!plan.experience);
    const written = await this.writer.write({ plan, style, today }, (m) =>
      ctx.log(m),
    );
    const work: Work = {
      today,
      plan,
      style,
      research,
      draft: written.draft,
      notes: [],
    };
    const name = createWork(work); // 보여주기 전에 저장한다. 여기서 끊겨도 원고는 남는다
    return this.readAndRevise(ctx, name, work, written);
  }

  /** 전에 쓴 원고를 다시 고친다 */
  async revise(ctx: AgentContext, name: string): Promise<WriteOutcome> {
    const work = loadWork(name);
    if (!work)
      return {
        status: 'rejected',
        reason: `\`${name}\` 은 봇이 쓴 글이 아니라서 고칠 기록이 없어.`,
      };
    if (editedByHand(name, work))
      return {
        status: 'rejected',
        reason: `\`${name}\` 의 post.md 를 직접 고쳤네. 다시 쓰면 그 내용이 사라져서 멈췄어.`,
      };
    return this.reviseOnce(ctx, name, work);
  }

  private async readAndRevise(
    ctx: AgentContext,
    name: string,
    work: Work,
    written: Written,
  ): Promise<WriteOutcome> {
    await ctx.channel.send(renderDraft(work.draft, work.style.quotes));
    await ctx.channel.send(
      `${report(work, written)}\n팩트별 출처는 \`!블로그 근거 ${name}\``,
    );
    const picked = await this.choose(ctx, '원고 읽어보고 골라줘.', [
      SAVE,
      REVISE,
      KEEP,
    ]);
    if (picked === REVISE) return this.reviseOnce(ctx, name, work);
    if (picked !== SAVE)
      await ctx.channel.send(
        `원고는 \`${name}\` 에 있어. 고치려면 \`!블로그 고치기 ${name}\`, 저장하려면 \`!블로그 이미지 저장 ${name}\`.`,
      );
    return {
      status: 'written',
      name,
      title: work.draft.title,
      saveNow: picked === SAVE,
    };
  }

  private async reviseOnce(
    ctx: AgentContext,
    name: string,
    work: Work,
  ): Promise<WriteOutcome> {
    const request = await this.write(
      ctx,
      `**${work.draft.title}** 에서 뭘 고칠까? 한 메시지로 적어줘.`,
    );
    if (!request)
      return {
        status: 'written',
        name,
        title: work.draft.title,
        saveNow: false,
      };
    await ctx.channel.send('✍️ 고치고 규칙을 다시 세어볼게.');
    const written = await this.writer.write(
      { ...work, previous: work.draft, request },
      (m) => ctx.log(m),
    );
    const next = {
      ...work,
      draft: written.draft,
      notes: [...work.notes, request],
    };
    saveWork(name, next);
    return this.readAndRevise(ctx, name, next, written);
  }

  private async choose(ctx: AgentContext, question: string, options: string[]) {
    return this.ask(ctx, { type: 'choice', question, options });
  }
  private async write(ctx: AgentContext, question: string) {
    return (await this.ask(ctx, { type: 'text', question }))?.trim();
  }
  private async ask(
    ctx: AgentContext,
    spec: AskSpec,
  ): Promise<string | undefined> {
    const timeoutMs = settings.blog.writeAskTimeoutMs;
    const r = await ctx.channel.ask({ ...spec, timeoutMs });
    return r.status === 'answered' ? r.value : undefined;
  }
}

const bullets = (title: string, items: string[]) =>
  items.length ? [`**${title}**`, ...items.map((i) => `- ${i}`)] : [];

export function describePlan(p: WritePlan, sources: Source[]): string {
  return [
    `🧭 **${p.question}**`,
    `답: ${p.answer}`,
    `키워드: ${p.keyword} · 독자: ${p.reader} (${p.emotion || '궁금증'})`,
    `금액 환산: ${p.conversion || '없음'}`,
    `댓글 질문: ${p.commentQuestion || '없음'}`,
    `직접 겪은 일: ${p.experience || '없음 (지어내지 않고 "계산해 봤다" 로 써)'}`,
    ...bullets(
      '쓸 팩트',
      p.facts.map((f) => withLinks(f, sources)),
    ),
    ...bullets('이번에 버릴 주제', p.dropped),
    ...bullets('확인 못 한 것', p.unverified),
  ].join('\n');
}

function withLinks(f: WritePlan['facts'][number], sources: Source[]): string {
  const links = sources
    .filter((s) => f.sources.includes(s.n))
    .map((s) => `<${s.url}>`);
  return `${f.text} ${links.join(' ')}`;
}

export function report(w: Work, r: Written): string {
  const chars = [...w.draft.stages.flat().flatMap((p) => p.lines)]
    .concat(w.draft.quotes)
    .reduce((n, l) => n + count(l), 0);
  return [
    r.left.length
      ? `⚠️ ${r.rewrites}번 다시 썼는데도 규칙에 안 맞는 곳이 ${r.left.length}개 있어.`
      : `✅ 규칙 검사를 통과했어 (본문 ${chars}자, 다시 쓰기 ${r.rewrites}번).`,
    ...r.left.map((v) => `- ${v.where}: ${v.problem}`),
    ...bullets(
      '환산 계산',
      w.draft.calculations.map((c) => `${c.label}: ${c.expr} → ${c.text}`),
    ),
    ...bullets('후속 글 후보', w.plan.dropped),
    ...bullets('확인이 필요해', w.plan.unverified),
    ...bullets('시점에 따라 바뀔 수 있는 수치', w.plan.changing),
    '직접 채울 곳: [링크1], [광고], 관련 글 제목 2개. 뉴스 캡처는 못 구해서 이미지1은 일반 사진이 들어가.',
  ].join('\n');
}

/** 팩트마다 어떤 출처의 어떤 문장에 기대는지 */
export function describeEvidence(w: Work): string {
  return [
    `📎 **${w.draft.title}**`,
    ...w.plan.facts.flatMap((f, i) => [
      `${i + 1}. ${f.text}`,
      ...w.research.sources
        .filter((s) => f.sources.includes(s.n))
        .flatMap((s) => [
          `   - ${s.title} <${s.url}>`,
          ...s.quotes.slice(0, 1).map((q) => `     "${q.slice(0, 200)}"`),
        ]),
    ]),
    ...bullets(
      '환산 계산',
      w.draft.calculations.map((c) => `${c.label}: ${c.expr} → ${c.text}`),
    ),
  ].join('\n');
}
