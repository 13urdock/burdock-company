import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { agentContext } from '../../core/agent/agent-context';
import type { AskResult } from '../../core/agent/agent.types';
import type { LlmService } from '../../infra/llm/llm.service';
import { GOOD, KNOWN } from '../../shared/blog/draft.fixture';
import type * as store from '../../shared/blog/post-store';
import { BLOG_DIR } from '../../shared/blog/post-store';
import { topicIn, wantsNewPost } from './blog.agent';
import { styleFor } from './blog.plan';
import { loadWork } from './blog.work';
import { BlogWriteFlow } from './blog.write-flow';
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
  const flow = new BlogWriteFlow(new BlogWriter(llm as LlmService));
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
  return { flow, ctx, sent, prompts, replies };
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
