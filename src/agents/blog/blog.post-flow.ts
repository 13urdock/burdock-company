import { Injectable } from '@nestjs/common';
import { settings } from '../../config/settings';
import type {
  AgentContext,
  BoardPost,
  Channel,
} from '../../core/agent/agent.types';
import { PostDraft, renderDraft, STAGES } from '../../shared/blog/draft';
import { errorMessage } from '../../shared/unknown';
import { styleFor } from './blog.plan';
import {
  createWork,
  editedByHand,
  isSaved,
  loadPostRecord,
  loadWork,
  nextTurn,
  savePostRecord,
  saveWork,
  Work,
} from './blog.work';
import {
  describeEvidence,
  describePlan,
  report,
  WriteOutcome,
} from './blog.write-flow';
import { BlogWriter, Comment, Written } from './blog.writer';

const GUIDE =
  '💬 댓글로 알려줘: 직접 겪은 일, 고칠 점, 궁금한 것. 다 됐으면 `저장`, 출처는 `근거`.';

/** 뜻이 하나뿐인 짧은 댓글은 AI 에 묻지 않는다 */
const SAVE = /^(네이버에? *)?저장( *(해|하자|해 *줘|해 *주세요))?[.!~\s]*$/;
const EVIDENCE = /^(근거|출처)( *(보여 *줘|알려 *줘|줘))?[.!?~\s]*$/;
/** AI 가 '저장' 이라고 읽었어도 댓글에 이런 말이 없으면 되묻는다 */
const SAVE_HINT =
  /저장|올려|올리|넣어|등록|발행|이대로|그대로|좋아|좋다|오케이|ㅇㅋ|ok/i;

/**
 * 게시판(Discord 포럼)에서 쓰기: 원고 하나 = 글 하나, 댓글 = 답이나 고칠 점.
 * 댓글을 기다리며 멈춰 있지 않는다. 댓글이 올 때마다 기록(blog.work.ts)을 읽어 이어 가므로 며칠 뒤에 달거나 봇을 껐다 켜도 된다.
 */
@Injectable()
export class BlogPostFlow {
  constructor(private readonly writer: BlogWriter) {}

  /** #메인에서 받은 주제로 글을 연다. 게시판이 없으면 null */
  async open(ctx: AgentContext, topic: string): Promise<WriteOutcome | null> {
    const post = await ctx.channel.openPost?.('blog', {
      title: topic.split('\n')[0].slice(0, 90),
      text: '🔎 자료를 찾고 원고를 쓰고 있어. 몇 분 걸려. 원고가 나오면 제목도 바꿀게.',
      tag: settings.blog.forumTag,
    });
    if (!post) return null;
    savePostRecord(post.id, { topic });
    await ctx.channel.send(`블로그 글을 열었어 → ${post.label}`);
    try {
      const r = await this.draft(ctx, post, topic);
      await ctx.channel.send(`원고가 나왔어. 읽고 댓글 달아줘 → ${post.label}`);
      return r;
    } catch (e) {
      await post
        .send(
          `원고를 못 썼어: ${errorMessage(e)}\n댓글을 달면 그 내용까지 넣어서 다시 해볼게.`,
        )
        .catch(() => {});
      throw e;
    }
  }

  /** 게시판의 새 글(= 주제) 이나 댓글 */
  async comment(
    ctx: AgentContext,
    post: BoardPost,
    text: string,
  ): Promise<WriteOutcome> {
    const id = ctx.channel.id;
    const record = loadPostRecord(id);
    if (!record && !post.isNew)
      return rejected(
        '이 글은 내가 쓴 기록이 없어. 새 글을 열면 제목과 내용을 주제로 써볼게.',
      );
    // 다른 태그의 글을 경제 글 규칙으로 쓰지 않는다
    if (!record && post.tags.length && !post.tags.some(isMine))
      return rejected(
        `지금은 "${settings.blog.forumTag}" 글만 쓸 수 있어. (이 글의 태그: ${post.tags.join(', ')})`,
      );
    if (!record?.name) {
      const topic = [record?.topic ?? post.title, text]
        .filter(Boolean)
        .join('\n');
      savePostRecord(id, { topic });
      await ctx.channel.send('🔎 자료를 찾고 원고를 쓸게. 몇 분 걸려.');
      return this.draft(ctx, ctx.channel, topic);
    }

    const { name, topic } = record;
    const work = loadWork(name);
    if (!work) return rejected(`원고 폴더 \`${name}\` 를 못 찾았어.`);
    if (!text)
      return rejected('글자로 된 댓글만 읽을 수 있어. 고칠 점을 적어줘.');
    if (EVIDENCE.test(text)) {
      await ctx.channel.send(describeEvidence(work));
      return waiting(name, work);
    }
    const c = await this.read(work, text);
    if (c.action === 'answer') {
      await ctx.channel.send(c.answer);
      return waiting(name, work);
    }
    if (isSaved(name))
      return rejected(
        '이 글은 이미 네이버에 임시저장했어. 여기서 고쳐도 네이버에는 안 들어가니 네이버 편집기에서 고쳐줘.',
      );
    if (c.action === 'save') {
      if (!SAVE_HINT.test(text))
        return rejected('네이버에 저장해도 될까? 맞으면 `저장` 이라고 달아줘.');
      return { ...waiting(name, work), saveNow: true };
    }
    if (editedByHand(name, work))
      return rejected(
        `\`${name}\` 의 post.md 를 직접 고쳤네. 다시 쓰면 그 내용이 사라져서 멈췄어. 이대로 넣으려면 \`저장\`.`,
      );
    if (c.action === 'replan') {
      const wider = `${topic}\n${text}`;
      savePostRecord(id, { topic: wider, name });
      await ctx.channel.send('🔎 자료부터 다시 찾아서 새로 쓸게. 몇 분 걸려.');
      return this.draft(ctx, ctx.channel, wider, { name, style: work.style });
    }
    await ctx.channel.send('✍️ 고치고 규칙을 다시 세어볼게.');
    const written = await this.writer.write(
      { ...work, previous: work.draft, request: text },
      (m) => ctx.log(m),
    );
    const next = {
      ...work,
      draft: written.draft,
      notes: [...work.notes, text],
    };
    saveWork(name, next);
    return this.show(ctx.channel, name, next, written, work.draft);
  }

  private read(work: Work, comment: string): Promise<Comment> {
    if (SAVE.test(comment))
      return Promise.resolve({ action: 'save', answer: '' });
    return this.writer.readComment({
      plan: work.plan,
      research: work.research.text,
      post: renderDraft(work.draft, work.style.quotes),
      comment,
    });
  }

  /** 자료 → 기획 → 원고. again 이면 있던 폴더에 다시 쓴다 */
  private async draft(
    ctx: AgentContext,
    post: Channel,
    topic: string,
    again?: { name: string; style: Work['style'] },
  ): Promise<WriteOutcome> {
    const today = ctx.day.dateString;
    // 멈추면 어디서 멈췄는지 글에 남도록, 단계가 끝날 때마다 걸린 시간을 적는다
    let mark = Date.now();
    const took = () => {
      const sec = Math.round((Date.now() - mark) / 1000);
      mark = Date.now();
      return sec < 60 ? `${sec}초` : `${Math.round(sec / 60)}분`;
    };
    const research = await step('자료 찾기', () =>
      this.writer.research(topic, today),
    );
    await post.send(
      `자료 ${research.sources.length}개를 찾았어 (${took()}). 기획을 짜고 있어.`,
    );
    const plan = await step('기획', () =>
      this.writer.plan({ topic, note: '', research, today }),
    );
    await post.send(
      `${describePlan(plan, research.sources)}\n\n✍️ 기획이 끝났어 (${took()}). 이대로 원고를 쓰고 있어.`,
    );
    const style = again?.style ?? styleFor(nextTurn(), !!plan.experience);
    const written = await step('원고 쓰기', () =>
      this.writer.write({ plan, style, today }, (m) => ctx.log(m)),
    );
    const work: Work = {
      today,
      plan,
      style,
      research,
      draft: written.draft,
      notes: [],
    };
    // 보여주기 전에 저장한다. 여기서 끊겨도 댓글로 이어 갈 수 있다
    if (again) saveWork(again.name, work);
    const name = again?.name ?? createWork(work);
    savePostRecord(post.id, { topic, name });
    return this.show(post, name, work, written);
  }

  private async show(
    post: Channel,
    name: string,
    work: Work,
    written: Written,
    before?: PostDraft,
  ): Promise<WriteOutcome> {
    post.rename?.(work.draft.title);
    await post.send(renderDraft(work.draft, work.style.quotes));
    await post.send(
      [
        before ? `바뀐 곳: ${changedParts(before, work.draft)}` : '',
        report(work, written),
        '',
        GUIDE,
      ]
        .join('\n')
        .trim(),
    );
    return waiting(name, work);
  }
}

/** 실패하면 어느 단계였는지 오류에 붙인다 */
async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw new Error(`${name} 단계에서 멈췄어. ${errorMessage(e)}`, {
      cause: e,
    });
  }
}

const isMine = (tag: string) => tag.includes(settings.blog.forumTag);

const rejected = (reason: string): WriteOutcome => ({
  status: 'rejected',
  reason,
});

const waiting = (name: string, work: Work) => ({
  status: 'written' as const,
  name,
  title: work.draft.title,
  saveNow: false,
});

function changedParts(a: PostDraft, b: PostDraft): string {
  const differs = (x: unknown, y: unknown) =>
    JSON.stringify(x) !== JSON.stringify(y);
  const parts = [
    ...(a.title !== b.title ? ['제목'] : []),
    ...STAGES.flatMap((s, i) =>
      differs(a.stages[i], b.stages[i]) ? [`${i + 1}단계(${s[0]})`] : [],
    ),
    ...(differs(a.quotes, b.quotes) ? ['인용구'] : []),
    ...(differs(a.images, b.images) ? ['이미지 자리'] : []),
    ...(differs(a.hashtags, b.hashtags) ? ['해시태그'] : []),
    ...(differs(a.relatedTitles, b.relatedTitles) ? ['관련 글 제목'] : []),
  ];
  return parts.join(', ') || '없음';
}
