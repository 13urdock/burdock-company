import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { agentContext } from '../../core/agent/agent-context';
import type { AskResult, Channel } from '../../core/agent/agent.types';
import type { LlmService } from '../../infra/llm/llm.service';
import { GOOD, KNOWN } from '../../shared/blog/draft.fixture';
import type * as store from '../../shared/blog/post-store';
import { BLOG_DIR } from '../../shared/blog/post-store';
import { topicIn, wantsNewPost } from './blog.agent';
import { styleFor } from './blog.plan';
import { BlogPostFlow } from './blog.post-flow';
import { loadPostRecord, loadWork } from './blog.work';
import { BlogWriteFlow, WriteOutcome } from './blog.write-flow';
import { BlogWriter } from './blog.writer';

jest.mock('playwright', () => ({ chromium: {} }));
jest.mock('../../shared/blog/post-store', () => {
  const os = jest.requireActual<typeof import('os')>('os');
  const dir = jest
    .requireActual<typeof fs>('fs')
    .mkdtempSync(`${os.tmpdir()}/write-`);
  return {
    ...jest.requireActual<typeof store>('../../shared/blog/post-store'),
    BLOG_DIR: dir,
    DONE_DIR: `${dir}/_done`,
  };
});
afterEach(() => fs.rmSync(BLOG_DIR, { recursive: true, force: true }));

const PLAN = {
  question: '왜 이 은행만 먼저 내렸나',
  answer: '짧은 만기 비중',
  keyword: '예금금리',
  reader: '예금 만기가 가까운 사람',
  investment: true,
  facts: KNOWN.split('\n').map((text) => ({ text, sources: [1] })),
  dropped: ['자동 재예치 끄는 법'],
  slug: 'Deposit Rate!',
};
PLAN.facts.push({ text: '가나은행은 0.5%p 내렸다', sources: [1] });
const BAD = { ...GOOD, title: '짧은 제목' };
const FIXED = { title: GOOD.title };
const NO_PROBLEMS = { problems: [] };

/** 답을 순서대로 돌려주는 가짜 LLM. 진짜처럼 검증 함수를 거친다 */
function setup(replies: unknown[], answers: AskResult[] = []) {
  const prompts: string[] = [];
  const llm: Pick<LlmService, 'completeJson' | 'withServerTools'> = {
    withServerTools: () =>
      Promise.resolve({
        content: [
          {
            type: 'text',
            text: KNOWN,
            citations: [
              {
                type: 'web_search_result_location',
                url: 'https://bank.example/1',
                title: '공시',
                cited_text: KNOWN,
                encrypted_index: '',
              },
            ],
          },
        ],
        stopReason: 'end_turn',
        usage: { input: 0, output: 0, searches: 1 },
      }),
    completeJson: (_system, user, validate) => {
      prompts.push(user);
      if (!replies.length) return Promise.reject(new Error('답이 더 없음'));
      const reply = replies.shift();
      return Promise.resolve().then(() => validate(reply));
    },
  };
  const writer = new BlogWriter(llm as LlmService);
  const flow = new BlogWriteFlow(writer);
  const posts = new BlogPostFlow(writer);
  const sent: string[] = [];
  const ctx = agentContext({ id: 'blog' } as never, new Logger('test'), {
    userId: 'u',
    input: {},
    channel: {
      kind: 'interactive',
      id: 'main',
      send: (t) => {
        sent.push(t);
        return Promise.resolve();
      },
      ask: () => Promise.resolve(answers.shift() ?? { status: 'timeout' }),
    },
  });
  Logger.overrideLogger(false);
  return { flow, posts, ctx, sent, prompts, replies };
}
const answer = (value: string): AskResult => ({ status: 'answered', value });
const postMd = (name: string) =>
  fs.readFileSync(path.join(BLOG_DIR, name, 'post.md'), 'utf8');

describe('BlogWriteFlow', () => {
  it('어긋난 곳만 다시 받고, 통과한 원고를 저장한 뒤 보여준다', async () => {
    const t = setup(
      [PLAN, BAD, FIXED, NO_PROBLEMS],
      [answer('이대로 쓰기'), answer('이미지 만들고 네이버 저장')],
    );
    const r = await t.flow.create(t.ctx, '예금금리');
    expect(r).toMatchObject({ status: 'written', saveNow: true });
    expect(t.prompts[2]).toContain('제목: 5자. 공백 포함 20~28자로');
    expect(t.sent.join('\n')).toContain('규칙 검사를 통과했어');
    const name = fs.readdirSync(BLOG_DIR).find((f) => !f.startsWith('_'))!;
    expect(name).toMatch(/^\d{4}-\d\d-\d\d-deposit-rate$/);
    expect(postMd(name)).toContain(GOOD.title);
  });

  it('그만두면 아무것도 쓰지 않는다', async () => {
    const t = setup([PLAN], [answer('그만두기')]);
    expect(await t.flow.create(t.ctx, 'x')).toEqual({ status: 'cancelled' });
    expect(t.prompts).toHaveLength(1);
  });

  it('메모를 적으면 기획을 다시 짜고, 답이 없으면 기획대로 쓰되 저장은 안 한다', async () => {
    const t = setup(
      [PLAN, PLAN, GOOD, NO_PROBLEMS],
      [answer('경험·고칠 점 적기'), answer('만기가 4월이야')],
    );
    const r = await t.flow.create(t.ctx, '예금금리');
    expect(t.prompts[1]).toContain('만기가 4월이야');
    expect(r).toMatchObject({ saveNow: false });
  });

  it('자료에 없는 숫자나 출처를 쓴 기획은 이유를 알려주고 다시 받는다', async () => {
    const facts = [...PLAN.facts.slice(1), { text: '금리 9.9%', sources: [1] }];
    const t = setup(
      [
        { ...PLAN, facts },
        { ...PLAN, facts: PLAN.facts.map((f) => ({ ...f, sources: [7] })) },
        PLAN,
      ],
      [answer('그만두기')],
    );
    await t.flow.create(t.ctx, 'x');
    expect(t.prompts[1]).toContain('자료에 없는 숫자 9.9');
    expect(t.prompts[2]).toContain('출처 번호가 자료에 없음');
  });

  it('끝까지 못 고치면 가장 나은 원고와 남은 문제를 보여준다', async () => {
    const worse = { hashtags: [] };
    const t = setup([PLAN, BAD, ...Array.from({ length: 5 }, () => worse)]);
    const r = await t.flow.create(t.ctx, 'x');
    expect(r.status).toBe('written');
    const text = t.sent.join('\n');
    expect(text).toContain('규칙에 안 맞는 곳이');
    expect(text).toContain('제목: 5자');
    expect(text).not.toContain('해시태그: 0개');
  });

  it('내용 검토의 지적도 고치게 하고, 원고에 없는 문장의 지적은 버린다', async () => {
    const t = setup([
      PLAN,
      GOOD,
      {
        problems: [
          { stage: 1, quote: '한참 쳐다봤습니다', problem: '지어낸 경험' },
          { stage: 2, quote: '원고에 없는 말', problem: '무시할 것' },
        ],
      },
      FIXED,
      NO_PROBLEMS,
    ]);
    await t.flow.create(t.ctx, 'x');
    expect(t.prompts[3]).toContain('지어낸 경험');
    expect(t.prompts[3]).not.toContain('무시할 것');
    expect(t.sent.join('\n')).toContain('규칙 검사를 통과했어');
  });

  it('검토를 못 하면 통과로 치지 않는다', async () => {
    const t = setup([PLAN, GOOD]);
    await t.flow.create(t.ctx, 'x');
    expect(t.sent.join('\n')).toContain('내용 검토를 못 했으니');
  });

  it('나중에 고칠 수 있고, 손으로 고친 원고는 덮어쓰지 않는다', async () => {
    const t = setup([PLAN, GOOD, NO_PROBLEMS]);
    const made = await t.flow.create(t.ctx, 'x');
    const name = made.status === 'written' ? made.name : '';
    fs.writeFileSync(path.join(BLOG_DIR, name, 'thumbnail.png'), 'x');
    fs.writeFileSync(
      path.join(BLOG_DIR, name, 'images.json'),
      '{"thumbnail":{"file":"thumbnail.png"},"slots":{}}',
    );

    const again = setup(
      [{ relatedTitles: ['새 제목', '또 하나'] }, NO_PROBLEMS],
      [answer('관련 글 제목 바꿔줘')],
    );
    await again.flow.revise(again.ctx, name);
    expect(again.prompts[0]).toContain('관련 글 제목 바꿔줘');
    expect(postMd(name)).toContain('또 하나');
    expect(loadWork(name)?.notes).toEqual(['관련 글 제목 바꿔줘']);
    // 옛 원고로 만든 썸네일은 다시 만들게 옮겨 둔다
    expect(fs.readdirSync(path.join(BLOG_DIR, name)).sort()).toEqual([
      '_before',
      'post.md',
      'work.json',
    ]);

    fs.appendFileSync(path.join(BLOG_DIR, name, 'post.md'), '내가 덧붙인 줄');
    expect(await again.flow.revise(again.ctx, name)).toMatchObject({
      status: 'rejected',
    });
  });
});

describe('BlogPostFlow (포럼)', () => {
  /** #메인 과 글 하나짜리 포럼. 댓글마다 새 BlogPostFlow 를 쓴다 = 봇을 껐다 켠 것과 같다 */
  function board() {
    const post: string[] = [];
    const titles: string[] = [];
    const main: string[] = [];
    const place: Channel = {
      kind: 'interactive',
      id: '111',
      send: (t) => {
        post.push(t);
        return Promise.resolve();
      },
      ask: () => Promise.reject(new Error('포럼에서는 기다리지 않는다')),
      rename: (t) => titles.push(t),
    };
    const open = async (replies: unknown[], hasBoard = true) => {
      const t = setup(replies);
      const channel: Channel = {
        ...place,
        id: 'main',
        send: (x) => {
          main.push(x);
          return Promise.resolve();
        },
        openPost: (_topic, p) => {
          if (!hasBoard) return Promise.resolve(null);
          titles.push(`${p.title} [${p.tag}]`);
          return Promise.resolve({ ...place, label: '<#111>' });
        },
      };
      return t.posts.open({ ...t.ctx, channel }, '예금금리');
    };
    const comment = async (
      text: string,
      replies: unknown[] = [],
      over = {},
    ) => {
      const t = setup(replies);
      const r = await t.posts.comment(
        { ...t.ctx, channel: place },
        { title: '새 글', tags: [], isNew: false, ...over },
        text,
      );
      return { r, prompts: t.prompts };
    };
    return { post, titles, main, open, comment };
  }
  const WRITTEN = [PLAN, GOOD, NO_PROBLEMS];
  const reason = (r: WriteOutcome) => (r.status === 'rejected' ? r.reason : '');

  it('태그를 붙여 글을 열고, 기획·원고·남은 문제를 올린 뒤 #메인 에 알린다', async () => {
    const b = board();
    const r = await b.open([...WRITTEN]);
    expect(r).toMatchObject({ status: 'written', saveNow: false });
    expect(b.titles).toEqual(['예금금리 [경제 블로그]', GOOD.title]);
    const text = b.post.join('\n');
    expect(text).toContain('왜 이 은행만 먼저 내렸나');
    expect(text).toContain('제목:');
    expect(text).toContain('댓글로 알려줘');
    expect(b.main.at(-1)).toContain('<#111>');
  });

  it('포럼이 없으면 null 이고 AI 를 부르지 않는다', async () => {
    expect(await board().open([], false)).toBeNull();
  });

  it('댓글로 고치고, 적어준 숫자를 근거로 기억하고, `저장` 이면 넘긴다', async () => {
    const b = board();
    await b.open([...WRITTEN]);
    const { prompts } = await b.comment('내 만기는 4월이야. 7단계에 넣어줘', [
      { action: 'change' },
      { relatedTitles: ['새 제목', '또 하나'] },
      NO_PROBLEMS,
    ]);
    expect(prompts[1]).toContain('내 만기는 4월이야');
    expect(b.post.at(-1)).toContain('바뀐 곳: 관련 글 제목');
    const name = loadPostRecord('111')!.name!;
    expect(loadWork(name)?.notes).toEqual([
      '내 만기는 4월이야. 7단계에 넣어줘',
    ]);
    const saved = await b.comment('저장해줘');
    expect(saved.r).toMatchObject({ name, saveNow: true });
    expect(saved.prompts).toEqual([]);
  });

  it('질문에는 답만 하고 원고를 그대로 둔다', async () => {
    const b = board();
    await b.open([...WRITTEN]);
    const before = postMd(loadPostRecord('111')!.name!);
    await b.comment('48조원 맞아?', [
      { action: 'answer', answer: '공시에 있어' },
    ]);
    expect(b.post.at(-1)).toBe('공시에 있어');
    await b.comment('근거');
    expect(b.post.at(-1)).toContain('https://bank.example/1');
    expect(postMd(loadPostRecord('111')!.name!)).toBe(before);
  });

  it('저장하라는 말이 없는데 AI 가 저장이라고 읽으면 되묻는다', async () => {
    const b = board();
    await b.open([...WRITTEN]);
    const { r } = await b.comment('수고했어', [{ action: 'save' }]);
    expect(reason(r)).toContain('네이버에 저장해도 될까');
  });

  it('주제를 바꾸라면 같은 폴더에 처음부터 다시 쓴다', async () => {
    const b = board();
    await b.open([...WRITTEN]);
    const name = loadPostRecord('111')!.name;
    await b.comment('질문을 바꾸자', [{ action: 'replan' }, ...WRITTEN]);
    expect(loadPostRecord('111')).toEqual({
      topic: '예금금리\n질문을 바꾸자',
      name,
    });
  });

  it('원고를 못 썼으면 글에 이유를 남기고, 댓글을 달면 다시 쓴다', async () => {
    const b = board();
    await expect(b.open([])).rejects.toThrow();
    expect(b.post.at(-1)).toContain('원고를 못 썼어');
    const { r } = await b.comment('다시', [...WRITTEN]);
    expect(r.status).toBe('written');
  });

  it('직접 연 글은 제목을 주제로 쓰고, 다른 태그나 모르는 글의 댓글은 쓰지 않는다', async () => {
    const b = board();
    const tags = ['차 블로그'];
    const car = await b.comment('', [], { isNew: true, tags });
    expect(reason(car.r)).toContain('지금은 "경제 블로그" 글만');
    expect(reason((await b.comment('안녕')).r)).toContain('기록이 없어');
    const mine = await b.comment('내용', [...WRITTEN], { isNew: true });
    expect(mine.prompts[0]).toContain('새 글\n내용');
  });

  it('네이버에 저장한 글과 손으로 고친 글은 다시 쓰지 않는다', async () => {
    const b = board();
    await b.open([...WRITTEN]);
    const dir = path.join(BLOG_DIR, loadPostRecord('111')!.name!);
    fs.appendFileSync(path.join(dir, 'post.md'), '내가 덧붙인 줄');
    const edited = await b.comment('더 짧게', [{ action: 'change' }]);
    expect(reason(edited.r)).toContain('직접 고쳤네');
    fs.mkdirSync(path.join(BLOG_DIR, '_done'));
    fs.renameSync(dir, path.join(BLOG_DIR, '_done', path.basename(dir)));
    const saved = await b.comment('더 짧게', [{ action: 'change' }]);
    expect(reason(saved.r)).toContain('이미 네이버에 임시저장');
  });
});

describe('말로 부르기', () => {
  it.each([
    [
      '금리 인하로 블로그 글 하나 써줘',
      true,
      '금리 인하로 블로그 글 하나 써줘',
    ],
    ['블로그 글 좀 써줘', true, ''],
    ['블로그 글 저장해줘', false, null],
    ['써둔 블로그 글 보여줘', false, null],
    ['내가 쓰고 있는 블로그 글 어디까지 했지', false, null],
    ['써둔 블로그 글 저장해줘', false, null],
  ])('%s', (text, write, topic) => {
    expect(wantsNewPost(text)).toBe(write);
    if (topic !== null) expect(topicIn(text)).toBe(topic);
  });
});

it('글마다 첫 단락과 인용구 모양이 바뀐다', () => {
  for (let i = 0; i < 20; i++) {
    const [a, b] = [styleFor(i, false), styleFor(i + 1, false)];
    expect(a.opening).not.toBe(b.opening);
    expect(a.title).not.toBe(b.title);
    expect(a.quotes).not.toEqual(b.quotes);
    expect(new Set(a.quotes).size).toBe(2);
  }
});
