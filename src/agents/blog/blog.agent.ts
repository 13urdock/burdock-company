import { Injectable } from '@nestjs/common';
import { settings } from '../../config/settings';
import type {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  Capability,
  CommandInput,
  PostInput,
  Trigger,
} from '../../core/agent/agent.types';
import type { Draft } from '../../infra/naver/naver-editor';
import { NaverBlogService } from '../../infra/naver/naver-blog.service';
import {
  archivePost,
  BLOG_DIR,
  BlogPost,
  imageFile,
  loadPosts,
  readPost,
  thumbnailFile,
} from '../../shared/blog/post-store';
import { errorMessage } from '../../shared/unknown';
import { BlogImages } from './blog.images';
import { loadWork } from './blog.work';
import { BlogPostFlow } from './blog.post-flow';
import {
  BlogWriteFlow,
  describeEvidence,
  WriteOutcome,
} from './blog.write-flow';

const USAGE =
  '새 글은 `!블로그 쓰기 <주제>`, 봇이 쓴 글은 `!블로그 고치기 <폴더>` · `!블로그 근거 <폴더>`. `!블로그` 로 남은 글을 보고 버튼으로 골라줘. 바로 하려면 `!블로그 이미지` · `!블로그 저장` · `!블로그 이미지 저장` · `!블로그 로그인`, 한 편만 하려면 뒤에 폴더 이름.';

type Step = 'write' | 'images' | 'save' | 'login';
const WORDS: Record<string, Step> = {
  이미지: 'images',
  저장: 'save',
  로그인: 'login',
};
const MENU: { label: string; steps: Step[] }[] = [
  { label: '새 글 쓰기', steps: ['write'] },
  { label: '이미지 만들고 저장', steps: ['images', 'save'] },
  { label: '이미지만', steps: ['images'] },
  { label: '저장만', steps: ['save'] },
  { label: '네이버 로그인', steps: ['login'] },
];
const NEEDS_POSTS: Step[] = ['images', 'save'];
const CANCEL = '취소';

/**
 * !블로그 — 홈판 규칙대로 원고를 쓰고(blog.post-flow.ts, 게시판이 없으면 blog.write-flow.ts), src/blog 의 원고에 이미지를 만들고 네이버에 임시저장한다. 발행은 사람이 한다.
 * 새 글은 #블로그 포럼에서 댓글로 주고받고, 나머지는 부른 자리에서 진행한다 (topic: main). 터미널에서는 scripts/blog.ts 가 같은 봇을 부른다.
 */
@Injectable()
export class BlogAgent implements Agent<CommandInput | PostInput> {
  readonly id = 'blog';
  readonly name = '블로그';
  readonly triggers: Trigger[] = [
    {
      kind: 'command',
      name: '!블로그',
      argHint:
        '[쓰기 <주제> | 이미지 저장 | 고치기 <폴더> | 근거 <폴더> | 로그인]',
    },
    { kind: 'post', topic: 'blog' },
  ];
  readonly needs: Capability[] = ['interactive', 'llm', 'longRunning'];
  readonly route: AgentRoute = {
    intent: 'blog',
    topic: 'main',
    capability:
      '주제를 받아 네이버 블로그 글 원고 쓰기 (웹 검색으로 팩트 확인, 홈판 규칙 검사). 원고는 #블로그 포럼에 글로 올리고 댓글로 고침, 목록 보기, 썸네일·이미지 만들기, 네이버에 임시저장, 네이버 로그인. 발행은 못 함.',
  };

  /** 창 하나로 글을 쓰므로 한 번에 하나만. 명령은 거절하고, 댓글은 줄을 세운다 */
  private running = 0;
  private last: Promise<unknown> = Promise.resolve();
  /** 게시판 글 id → 아직 못 본 댓글 */
  private readonly comments = new Map<string, string[]>();

  constructor(
    private readonly images: BlogImages,
    private readonly naver: NaverBlogService,
    private readonly writing: BlogWriteFlow,
    private readonly posts: BlogPostFlow,
  ) {}

  async run(ctx: AgentContext<CommandInput | PostInput>): Promise<AgentResult> {
    const { input } = ctx;
    if ('post' in input) return this.comment(ctx, input);
    if (this.running) {
      await ctx.channel.send('앞의 블로그 작업이 아직 안 끝났어.');
      return fail('이미 작업 중', 'BAD_INPUT');
    }
    return this.inTurn(() => this.start({ ...ctx, input }));
  }

  private async inTurn<T>(work: () => Promise<T>): Promise<T> {
    this.running++;
    const turn = this.last.then(work);
    this.last = turn.catch(() => {}); // 앞 작업이 실패해도 다음은 한다
    try {
      return await turn;
    } finally {
      this.running--;
    }
  }

  /** 기다리는 동안 같은 글에 달린 댓글은 모아서 한 번에 본다 */
  private async comment(
    ctx: AgentContext,
    { post, text }: PostInput,
  ): Promise<AgentResult> {
    const id = ctx.channel.id;
    this.comments.set(id, [...(this.comments.get(id) ?? []), text]);
    const busy = this.running > 0;
    const done = this.inTurn(async () => {
      const texts = this.comments.get(id);
      if (!texts) return { ok: true, summary: '앞 댓글과 함께 처리함' };
      this.comments.delete(id);
      const all = texts.filter(Boolean).join('\n\n');
      return this.afterWriting(ctx, await this.posts.comment(ctx, post, all));
    });
    if (busy)
      await ctx.channel
        .send('댓글 봤어. 지금 하는 블로그 작업이 끝나면 이어서 할게.')
        .catch(() => {});
    return done;
  }

  private async start(ctx: AgentContext<CommandInput>): Promise<AgentResult> {
    const words = ctx.input.args.split(/\s+/).filter(Boolean);
    const rest = words.slice(1).join(' ');
    if (words[0] === '쓰기') return this.write(ctx, rest);
    if (words[0] === '고치기') return this.revise(ctx, rest);
    if (words[0] === '근거') return this.evidence(ctx, rest);
    if (!words.length && wantsNewPost(ctx.input.text ?? ''))
      return this.write(ctx, topicIn(ctx.input.text ?? ''));
    let steps = words.flatMap((w) => WORDS[w] ?? []);
    const names = words.filter((w) => !WORDS[w]);
    const all = loadPosts();
    const posts = names.length
      ? all.filter((p) => names.includes(p.name))
      : all;
    if (names.length && posts.length !== new Set(names).size) {
      await ctx.channel.send(
        `그런 글 폴더가 없어: ${names.join(', ')}\n${USAGE}`,
      );
      return fail('모르는 글', 'BAD_INPUT');
    }

    if (!steps.length) {
      // 자연어로 불렀을 때도 여기로 온다: 말을 짐작해서 바로 저장하지 않고 고르게 한다
      const picked = await this.menu(ctx, posts);
      if (!picked) return fail('고르지 않음', 'ASK_TIMEOUT');
      steps = picked;
      if (!steps.length) return { ok: true, summary: '블로그 목록만 봄' };
    }
    if (steps.includes('login')) return this.login(ctx);
    if (steps.includes('write')) return this.write(ctx, '');
    if (!posts.length) {
      await ctx.channel.send(emptyMessage());
      return { ok: true, summary: '처리할 글 없음' };
    }

    return this.prepare(ctx, posts, steps);
  }

  private async write(
    ctx: AgentContext<CommandInput>,
    topic: string,
  ): Promise<AgentResult> {
    if (!topic) {
      const r = await ctx.channel.ask({
        type: 'text',
        question:
          '무슨 주제로 쓸까? 자료 링크나 직접 겪은 일이 있으면 같이 적어줘.',
        timeoutMs: settings.blog.writeAskTimeoutMs,
      });
      topic = r.status === 'answered' ? r.value.trim() : '';
      if (!topic) return fail('주제 없음', 'ASK_TIMEOUT');
    }
    const r =
      (await this.posts.open(ctx, topic)) ??
      (await this.writing.create(ctx, topic));
    return this.afterWriting(ctx, r);
  }

  private async revise(
    ctx: AgentContext<CommandInput>,
    name: string,
  ): Promise<AgentResult> {
    if (!loadPosts().some((p) => p.name === name))
      return this.unknownPost(ctx, name);
    return this.afterWriting(ctx, await this.writing.revise(ctx, name));
  }

  private async evidence(
    ctx: AgentContext,
    name: string,
  ): Promise<AgentResult> {
    const work = name ? loadWork(name) : null;
    if (!work) return this.unknownPost(ctx, name);
    await ctx.channel.send(describeEvidence(work));
    return { ok: true, summary: `근거 보기: ${work.draft.title}` };
  }

  private async unknownPost(
    ctx: AgentContext,
    name: string,
  ): Promise<AgentResult> {
    await ctx.channel.send(
      `그런 글을 못 찾았어: ${name || '(폴더 이름 없음)'}\n${USAGE}`,
    );
    return fail('모르는 글', 'BAD_INPUT');
  }

  private async afterWriting(
    ctx: AgentContext,
    r: WriteOutcome,
  ): Promise<AgentResult> {
    if (r.status === 'cancelled') {
      await ctx.channel.send('그만뒀어. 저장한 건 없어.');
      return { ok: true, summary: '블로그 글쓰기 그만둠' };
    }
    if (r.status === 'rejected') {
      await ctx.channel.send(r.reason);
      return fail(r.reason, 'BAD_INPUT');
    }
    if (!r.saveNow) return { ok: true, summary: `블로그 원고: ${r.title}` };
    const posts = loadPosts().filter((p) => p.name === r.name);
    return this.prepare(ctx, posts, ['images', 'save']);
  }

  /** 이미지와 네이버 저장 */
  private async prepare(
    ctx: AgentContext,
    posts: BlogPost[],
    steps: Step[],
  ): Promise<AgentResult> {
    const imagesFailed = steps.includes('images')
      ? await this.makeImages(ctx, posts)
      : 0;
    if (!steps.includes('save'))
      return imagesFailed
        ? fail(`이미지 ${imagesFailed}장 실패`, 'IMAGE_FAILED')
        : { ok: true, summary: `블로그 이미지 ${posts.length}편 준비` };
    return this.save(
      ctx,
      posts.map((p) => readPost(p.dir)),
    );
  }

  /** null = 시간 초과, [] = 취소 */
  private async menu(
    ctx: AgentContext,
    posts: BlogPost[],
  ): Promise<Step[] | null> {
    const list = posts.map((p) => `- ${p.post.title || p.name} — ${state(p)}`);
    const choices = MENU.filter(
      (m) => posts.length || !NEEDS_POSTS.some((s) => m.steps.includes(s)),
    );
    const r = await ctx.channel.ask({
      type: 'choice',
      question: posts.length
        ? `📝 **남은 글 ${posts.length}편**\n${clip(list)}\n\n뭐 할까?`
        : emptyMessage(),
      options: [...choices.map((c) => c.label), CANCEL],
      timeoutMs: settings.blog.askTimeoutMs,
    });
    if (r.status !== 'answered') return null;
    return choices.find((c) => c.label === r.value)?.steps ?? [];
  }

  private async login(ctx: AgentContext): Promise<AgentResult> {
    const done = await this.naver.login(async () => {
      const r = await ctx.channel.ask({
        type: 'yesno',
        question:
          'PC 에 뜬 창에서 네이버에 직접 로그인하고(2차 인증까지) Yes 를 눌러줘.',
        timeoutMs: settings.blog.loginTimeoutMs,
      });
      return r.status === 'answered' && r.value === 'yes';
    });
    await ctx.channel.send(
      done
        ? '로그인 정보를 저장했어. 이제 임시저장할 수 있어.'
        : '로그인을 그만뒀어. 전에 저장한 로그인 정보는 그대로야.',
    );
    return done
      ? { ok: true, summary: '네이버 로그인 저장' }
      : fail('로그인 안 함', 'ASK_TIMEOUT');
  }

  /** 돌려주는 값 = 실패한 장수 */
  private async makeImages(
    ctx: AgentContext,
    posts: BlogPost[],
  ): Promise<number> {
    const todo = posts.filter((p) => !p.errors.length && p.missing.length);
    if (!todo.length) {
      await ctx.channel.send('만들 이미지가 없어. 다 준비돼 있어.');
      return 0;
    }
    const count = todo.reduce((n, p) => n + p.missing.length, 0);
    await ctx.channel.send(
      `🖼️ 이미지 ${count}장을 만들게 (글 ${todo.length}편).`,
    );
    const lines: string[] = [];
    let failed = 0;
    for (const p of todo) {
      const r = await this.images.fill(p, (m) => ctx.log(m));
      failed += r.failed.length;
      const icon = r.failed.length ? '⚠️' : '✅';
      lines.push(
        [`${icon} ${p.post.title}: ${r.made.length}장 완성`, ...r.failed].join(
          '\n   - ',
        ),
      );
    }
    await ctx.channel.send(
      `**이미지 결과** (${BLOG_DIR} 에서 볼 수 있어)\n${lines.join('\n')}`,
    );
    return failed;
  }

  private async save(
    ctx: AgentContext,
    posts: BlogPost[],
  ): Promise<AgentResult> {
    if (!this.naver.hasSession()) {
      await ctx.channel.send(
        '저장된 네이버 로그인이 없어. `!블로그 로그인` 부터 해줘.',
      );
      return fail('네이버 로그인 없음', 'BAD_INPUT');
    }
    let targets = posts.filter((p) => !p.errors.length);
    const lines = posts
      .filter((p) => p.errors.length)
      .map((p) => `⚠️ \`${p.name}\` 저장 안 함: ${p.errors.join(', ')}`);

    const lacking = targets.filter((p) => p.missing.length);
    if (lacking.length) {
      const r = await ctx.channel.ask({
        type: 'yesno',
        question: `이미지가 빠진 글이 ${lacking.length}편 있어. 이미지 없이 저장할까? (No 면 그 글은 건너뛰어)\n${clip(lacking.map((p) => `- ${p.post.title}: ${p.missing.join(', ')}`))}`,
        timeoutMs: settings.blog.askTimeoutMs,
      });
      if (r.status !== 'answered' || r.value !== 'yes') {
        targets = targets.filter((p) => !p.missing.length);
        lines.push(
          ...lacking.map((p) => `⏭️ ${p.post.title}: 이미지가 없어서 건너뜀`),
        );
      }
    }

    let saved = 0;
    let failed = 0;
    let expired = false;
    if (targets.length) {
      await ctx.channel.send(
        `✍️ ${targets.length}편을 네이버에 임시저장할게. PC 에 뜨는 창은 건드리지 말아줘.`,
      );
      const items = targets.map((p) => ({
        name: p.name,
        post: p,
        draft: toDraft(p),
      }));
      await this.naver.saveDrafts(items, ({ post: p }, r) => {
        if (!r.ok) {
          failed++;
          expired ||= r.loginExpired;
          lines.push(`❌ ${p.post.title}: ${r.error}`);
          return;
        }
        saved++;
        let line = `✅ ${p.post.title}`;
        if (r.problems.length)
          line += `\n   - 확인 필요: ${r.problems.join(' / ')}`;
        try {
          archivePost(p);
        } catch (e) {
          line += `\n   - 원고를 _done 으로 못 옮김: ${errorMessage(e)}. 다시 저장하면 같은 글이 두 번 생겨`;
        }
        lines.push(line);
      });
    }
    const untouched = targets.length - saved - failed;
    if (untouched) lines.push(`⏭️ 나머지 ${untouched}편은 시작하지 않았어`);
    await ctx.channel.send(
      [
        `📝 **네이버 임시저장 결과**: 성공 ${saved}편, 실패 ${failed}편`,
        ...lines,
        saved ? '저장한 원고는 `src/blog/_done` 으로 옮겼어.' : '',
        expired ? '`!블로그 로그인` 을 하고 다시 해줘.' : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
    const summary = `네이버 임시저장 성공 ${saved}, 실패 ${failed}`;
    if (expired) return fail(summary, 'BAD_INPUT'); // 할 일을 이미 답했다
    return failed ? fail(summary, 'NAVER_SAVE_FAILED') : { ok: true, summary };
  }
}

/** "금리 인하로 블로그 글 써줘" 는 새 글, "블로그 글 저장해줘" 는 아니다 */
export const wantsNewPost = (text: string) =>
  /써|쓰(기|자|고 ?싶)|쓸래|작성/.test(text) &&
  !/저장|이미지|로그인|목록|보여|써(둔|놓)|작성한/.test(text);

/** 주제가 될 말이 없으면 '' (= 되묻는다). 있으면 뜻이 상하지 않게 원문 그대로 */
export function topicIn(text: string): string {
  const left = text.replace(
    /네이버|홈판|블로그|포스팅|포스트|원고|새로운|새|글|하나|한 ?편|좀|써\S*|쓰\S*|작성\S*|[을를에로의은는이가?!.~\s]/g,
    '',
  );
  return left ? text.trim() : '';
}

function fail(summary: string, error: string): AgentResult {
  return { ok: false, summary, error };
}

const emptyMessage = () =>
  `남은 글이 없어. \`${BLOG_DIR}\` 에 원고(.md)를 넣거나 새로 쓰면 돼.`;

/** Discord 버튼 질문은 한 메시지(2000자)라 긴 목록은 줄인다 */
function clip(lines: string[], max = 15): string {
  const shown = lines.slice(0, max).map((l) => l.slice(0, 100));
  const more = lines.length - shown.length;
  return [...shown, ...(more > 0 ? [`… 외 ${more}편`] : [])].join('\n');
}

function state(p: BlogPost): string {
  if (p.errors.length) return `⚠️ ${p.errors.join(', ')}`;
  return p.missing.length
    ? `이미지 ${p.missing.length}장 필요`
    : '저장할 준비 됨';
}

/** 원고 + 폴더의 이미지 → 편집기에 넣을 모양. 이미지가 없는 자리는 글자로 남겨 직접 바꾸게 한다 */
export function toDraft(p: BlogPost): Draft {
  const line = (text: string, isTags = false) => ({
    type: 'line' as const,
    segs: text ? [{ text }] : [],
    plain: text,
    isTags,
  });
  const blocks: Draft['blocks'] = p.post.blocks.map((b) => {
    if (b.type !== 'image') return b;
    const file = imageFile(p.dir, b.slot);
    return file
      ? { type: 'image', file }
      : line(`[이미지${b.slot} - ${b.keyword || b.memo}]`);
  });
  if (p.post.tags.length)
    blocks.push(line(''), line(p.post.tags.join(' '), true));
  return { title: p.post.title, thumbnail: thumbnailFile(p.dir), blocks };
}
