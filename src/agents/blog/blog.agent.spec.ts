import { Logger } from '@nestjs/common';
import { agentContext } from '../../core/agent/agent-context';
import type { AskResult, AskSpec } from '../../core/agent/agent.types';
import type {
  DraftResult,
  NaverBlogService,
} from '../../infra/naver/naver-blog.service';
import type { BlogPost } from '../../shared/blog/post-store';
import * as store from '../../shared/blog/post-store';
import { parsePostMd } from '../../shared/blog/post-md';
import { BlogAgent, toDraft } from './blog.agent';
import { type BlogImages, extractHtml } from './blog.images';
import { BlogPostFlow } from './blog.post-flow';
import { BlogWriteFlow } from './blog.write-flow';

jest.mock('../../shared/blog/post-store', () => ({
  ...jest.requireActual<typeof store>('../../shared/blog/post-store'),
  loadPosts: jest.fn(),
  readPost: jest.fn(),
  archivePost: jest.fn(),
  imageFile: jest.fn(),
  thumbnailFile: jest.fn(),
}));
jest.mock('playwright', () => ({ chromium: {} }));

const post = (name: string, over: Partial<BlogPost> = {}): BlogPost => ({
  name,
  dir: `/blog/${name}`,
  post: parsePostMd(`제목:\n${name} 제목\n\n본문:\n가\n`),
  images: [],
  errors: [],
  missing: [],
  ...over,
});

function setup(
  posts: BlogPost[],
  opts: {
    answers?: AskResult[];
    result?: (name: string) => DraftResult;
    session?: boolean;
  } = {},
) {
  jest.mocked(store.loadPosts).mockReturnValue(posts);
  jest
    .mocked(store.readPost)
    .mockImplementation((dir) => posts.find((p) => p.dir === dir)!);
  const archived: string[] = [];
  jest.mocked(store.archivePost).mockImplementation((p) => {
    archived.push(p.name);
    return '';
  });
  const saved: string[] = [];
  const filled: string[] = [];
  const naver: Pick<NaverBlogService, 'hasSession' | 'login' | 'saveDrafts'> = {
    hasSession: () => opts.session ?? true,
    login: (wait) => wait(),
    saveDrafts: (items, onResult) => {
      for (const item of items) {
        saved.push(item.name);
        onResult(item, opts.result?.(item.name) ?? { ok: true, problems: [] });
      }
      return Promise.resolve();
    },
  };
  const images: Pick<BlogImages, 'fill'> = {
    fill: (p) => {
      filled.push(p.name);
      return Promise.resolve({ made: ['썸네일'], failed: [] });
    },
  };
  const agent = new BlogAgent(
    images as BlogImages,
    naver as NaverBlogService,
    new BlogWriteFlow(null as never),
    new BlogPostFlow(null as never),
  );
  const sent: string[] = [];
  const asked: AskSpec[] = [];
  const answers = [...(opts.answers ?? [])];
  const run = (args = '') =>
    agent.run(
      agentContext(agent, new Logger('test'), {
        userId: 'u',
        input: { args },
        channel: {
          kind: 'interactive',
          id: 'main',
          send: (t) => {
            sent.push(t);
            return Promise.resolve();
          },
          ask: (spec) => {
            asked.push(spec);
            return Promise.resolve(answers.shift() ?? { status: 'timeout' });
          },
        },
      }),
    );
  return { run, sent, asked, saved, filled, archived };
}
const answer = (value: string): AskResult => ({ status: 'answered', value });

describe('댓글 차례', () => {
  it('일하는 동안 달린 댓글은 버리지 않고 모아서 한 번에 처리한다', async () => {
    const seen: string[] = [];
    let release = () => {};
    const posts: Pick<BlogPostFlow, 'comment'> = {
      comment: async (_ctx, _post, text) => {
        seen.push(text);
        await new Promise<void>((r) => (release = r));
        return { status: 'written', name: 'a', title: 'a', saveNow: false };
      },
    };
    const none = null as never;
    const agent = new BlogAgent(none, none, none, posts as BlogPostFlow);
    const sent: string[] = [];
    const say = (text: string) =>
      agent.run(
        agentContext(agent, new Logger('test'), {
          userId: 'u',
          input: { text, post: { title: 't', tags: [], isNew: false } },
          channel: {
            kind: 'interactive',
            id: '1',
            send: (t) => Promise.resolve(void sent.push(t)),
            ask: () => Promise.resolve({ status: 'timeout' }),
          },
        }),
      );
    const settle = () => new Promise((r) => setImmediate(r));
    const all = [say('하나')];
    await settle();
    all.push(say('둘'), say('셋'));
    await settle();
    expect(seen).toEqual(['하나']);
    expect(sent).toHaveLength(2);
    release();
    await settle();
    expect(seen).toEqual(['하나', '둘\n\n셋']);
    release();
    expect((await Promise.all(all)).every((r) => r.ok)).toBe(true);
  });
});

describe('BlogAgent', () => {
  it('인자가 없으면 고를 때까지 아무것도 하지 않는다', async () => {
    const t = setup([post('a')], { answers: [answer('취소')] });
    expect((await t.run()).ok).toBe(true);
    expect((await t.run()).error).toBe('ASK_TIMEOUT');
    expect([...t.saved, ...t.filled]).toEqual([]);
  });

  it('이미지를 만들고 저장한 뒤 원고를 옮긴다', async () => {
    const t = setup([post('a', { missing: ['썸네일'] })], {
      answers: [answer('이미지 만들고 저장'), answer('yes')],
    });
    expect((await t.run()).ok).toBe(true);
    expect([t.filled, t.saved, t.archived]).toEqual([['a'], ['a'], ['a']]);
  });

  it('이미지가 빠진 글은 No 면 건너뛴다', async () => {
    const t = setup([post('a'), post('b', { missing: ['이미지1'] })], {
      answers: [answer('no')],
    });
    await t.run('저장');
    expect(t.saved).toEqual(['a']);
    expect(t.sent.at(-1)).toContain('b 제목: 이미지가 없어서 건너뜀');
  });

  it('실패한 글은 옮기지 않고, 확인할 것은 결과에 적는다', async () => {
    const t = setup([post('a'), post('b')], {
      result: (n) =>
        n === 'a'
          ? { ok: true, problems: ['인용구 실패'] }
          : { ok: false, error: '제목', loginExpired: false },
    });
    expect(await t.run('저장')).toMatchObject({
      ok: false,
      error: 'NAVER_SAVE_FAILED',
    });
    expect(t.archived).toEqual(['a']);
    expect(t.sent.at(-1)).toContain('확인 필요: 인용구 실패');
  });

  it('원고 오류, 모르는 폴더, 로그인 없음은 저장하지 않는다', async () => {
    const t = setup([post('a', { errors: ['제목이 비어 있음'] })]);
    await t.run('저장');
    expect((await t.run('저장 없는글')).error).toBe('BAD_INPUT');
    expect(t.saved).toEqual([]);
    const u = setup([post('a')], { session: false });
    expect((await u.run('저장')).error).toBe('BAD_INPUT');
    expect(u.sent.at(-1)).toContain('!블로그 로그인');
  });

  it('폴더 이름을 주면 그 글만', async () => {
    const t = setup([post('a'), post('b')]);
    await t.run('저장 b');
    expect(t.saved).toEqual(['b']);
  });

  it('일하는 중에 또 부르면 거절한다', async () => {
    const t = setup([post('a')]);
    const [first, second] = await Promise.all([t.run('저장'), t.run('저장')]);
    expect([first.ok, second.ok]).toEqual([true, false]);
    expect(t.saved).toEqual(['a']);
  });

  it('메뉴 질문은 글이 많아도 Discord 한 메시지에 들어간다', async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      post(`${i}-${'긴이름'.repeat(40)}`),
    );
    const t = setup(many);
    await t.run();
    expect(t.asked[0].question.length).toBeLessThan(2000);
  });
});

describe('toDraft / extractHtml', () => {
  it('이미지가 없는 자리는 글자로, 태그는 맨 뒤에', () => {
    const p = post('a', {
      post: parsePostMd(
        '제목:\n글\n\n본문:\n가\n[이미지1]\n검색 키워드: 산\n\n태그:\n#하나',
      ),
    });
    const { blocks } = toDraft(p);
    expect(blocks.map((b) => b.type === 'line' && b.plain)).toEqual([
      '가',
      '[이미지1 - 산]',
      '',
      '#하나',
    ]);
  });

  it('잘린 HTML 은 거절한다', () => {
    const html = '<!DOCTYPE html><html><body>표</body></html>';
    expect(extractHtml('```html\n' + html + '\n```')).toBe(html);
    expect(extractHtml(html)).toBe(html);
    expect(() => extractHtml('```html\n<!DOCTYPE html><html><body>')).toThrow();
    expect(() => extractHtml('죄송하지만')).toThrow();
  });
});
