import { Injectable } from '@nestjs/common';
import { settings } from '../../config/settings';
import type {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  Capability,
  CommandInput,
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

const USAGE =
  '`!블로그` 로 남은 글을 보고 버튼으로 골라줘. 바로 하려면 `!블로그 이미지` · `!블로그 저장` · `!블로그 이미지 저장` · `!블로그 로그인`, 한 편만 하려면 뒤에 폴더 이름.';

type Step = 'images' | 'save' | 'login';
const WORDS: Record<string, Step> = {
  이미지: 'images',
  저장: 'save',
  로그인: 'login',
};
const MENU: { label: string; steps: Step[] }[] = [
  { label: '이미지 만들고 저장', steps: ['images', 'save'] },
  { label: '이미지만', steps: ['images'] },
  { label: '저장만', steps: ['save'] },
  { label: '네이버 로그인', steps: ['login'] },
];
const CANCEL = '취소';

/**
 * !블로그 — src/blog 의 원고에 이미지를 만들고 네이버에 임시저장한다. 발행은 사람이 한다.
 * 부른 자리에서 그대로 진행한다 (topic: main). 터미널에서는 scripts/blog.ts 가 같은 봇을 부른다.
 */
@Injectable()
export class BlogAgent implements Agent<CommandInput> {
  readonly id = 'blog';
  readonly name = '블로그';
  readonly triggers: Trigger[] = [
    { kind: 'command', name: '!블로그', argHint: '[이미지] [저장] [폴더]' },
  ];
  readonly needs: Capability[] = ['interactive', 'llm', 'longRunning'];
  readonly route: AgentRoute = {
    intent: 'blog',
    topic: 'main',
    capability:
      'PC 의 원고 폴더에 있는 네이버 블로그 글의 목록 보기, 썸네일·이미지 만들기, 네이버에 임시저장, 네이버 로그인. 글을 새로 써 주거나 발행하지는 못함.',
  };

  /** 창 하나로 글을 쓰므로 한 번에 하나만 */
  private busy = false;

  constructor(
    private readonly images: BlogImages,
    private readonly naver: NaverBlogService,
  ) {}

  async run(ctx: AgentContext<CommandInput>): Promise<AgentResult> {
    if (this.busy) {
      await ctx.channel.send('앞의 블로그 작업이 아직 안 끝났어.');
      return fail('이미 작업 중', 'BAD_INPUT');
    }
    this.busy = true;
    try {
      return await this.start(ctx);
    } finally {
      this.busy = false;
    }
  }

  private async start(ctx: AgentContext<CommandInput>): Promise<AgentResult> {
    const words = ctx.input.args.split(/\s+/).filter(Boolean);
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
    if (!posts.length) {
      await ctx.channel.send(emptyMessage());
      return { ok: true, summary: '처리할 글 없음' };
    }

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
      (m) => posts.length || m.steps.includes('login'),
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

function fail(summary: string, error: string): AgentResult {
  return { ok: false, summary, error };
}

const emptyMessage = () =>
  `남은 글이 없어. \`${BLOG_DIR}\` 에 원고(.md)를 넣어줘.`;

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
