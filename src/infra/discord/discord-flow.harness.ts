import { Message, MessageType } from 'discord.js';
import type { Agent, AgentContext } from '../../core/agent/agent.types';
import { AgentRegistry } from '../../core/agent/agent.registry';
import { AgentRunner } from '../../core/agent/agent.runner';

/** 테스트용 가짜 Discord. 오간 말을 순서대로 log 에 적는다. 진짜 서버에는 접속하지 않는다 */
export class FakeDiscord {
  readonly log: string[] = [];
  /** 버튼 질문에 차례로 누를 customId. 없으면 시간 초과 */
  buttons: string[] = [];
  /** 텍스트 질문에 차례로 쓸 대답. 없으면 시간 초과 */
  texts: string[] = [];
  private seq = 0;

  constructor(private readonly broken: string[] = []) {}

  readonly client = {
    isReady: () => true,
    once: () => undefined,
    on: () => undefined,
    channels: {
      fetch: (id: string) =>
        this.broken.includes(id)
          ? Promise.reject(new Error(`없는 채널 ${id}`))
          : Promise.resolve(this.channel(id)),
    },
  };

  channel(id: string) {
    return {
      id,
      isSendable: () => true,
      send: (p: unknown) => this.post(`#${id}`, p),
      awaitMessages: ({ time }: { time: number }) => {
        const t = this.texts.shift();
        this.log.push(`  (텍스트 대기 ${time}ms → ${t ?? '시간 초과'})`);
        return Promise.resolve({
          first: () => (t === undefined ? undefined : { content: t }),
        });
      },
    };
  }

  private post(where: string, payload: unknown) {
    const p =
      typeof payload === 'string'
        ? { content: payload }
        : (payload as {
            content: string;
            components: { toJSON(): { components: { label: string }[] } }[];
          });
    const buttons = ('components' in p ? p.components : []).flatMap((r) =>
      r.toJSON().components.map((b) => b.label),
    );
    this.log.push(
      `${where} ${p.content}${buttons.length ? ` [${buttons.join(' | ')}]` : ''}`,
    );
    return Promise.resolve({
      url: `link/${++this.seq}`,
      edit: () => Promise.resolve(),
      awaitMessageComponent: ({ time }: { time: number }) => {
        const customId = this.buttons.shift();
        this.log.push(`  (버튼 대기 ${time}ms → ${customId ?? '시간 초과'})`);
        return customId === undefined
          ? Promise.reject(new Error('time'))
          : Promise.resolve({ customId, update: () => Promise.resolve() });
      },
    });
  }

  message(channelId: string, content: string, over: object = {}): Message {
    this.log.push(`> ${channelId}: ${content}`);
    const fields = {
      author: { id: 'annie', bot: false },
      system: false,
      type: MessageType.Default,
      content,
      channelId,
      channel: this.channel(channelId),
      client: this.client,
      url: `link/${++this.seq}`,
      reply: (p: unknown) => this.post(`↩${channelId}`, p),
      ...over,
    };
    const m = Object.create(Message.prototype) as Message;
    for (const [key, value] of Object.entries(fields))
      Object.defineProperty(m, key, { value });
    return m;
  }
}

type Run = (ctx: AgentContext<any>) => ReturnType<Agent['run']>;
const agent = (id: string, run: Run, over: Partial<Agent> = {}): Agent => ({
  id,
  name: id,
  triggers: [{ kind: 'command', name: `!${id}` }],
  run,
  ...over,
});
const route = (intent: string, topic: string) => ({
  intent,
  topic,
  capability: intent,
});

export const testAgents = (log: string[]): Agent[] => [
  agent(
    'ask',
    async (ctx) => {
      log.push(`  입력 ${JSON.stringify(ctx.input)} user=${ctx.userId}`);
      const asked = [
        await ctx.channel.ask({ type: 'yesno', question: '할까?' }),
        await ctx.channel.ask({
          type: 'choice',
          question: '골라',
          options: ['가', '나'],
          timeoutMs: 5000,
        }),
        await ctx.channel.ask({ type: 'text', question: '써줘' }),
      ];
      await ctx.channel.send(`대답 ${JSON.stringify(asked)}`);
      return { ok: true, summary: '끝' };
    },
    { needs: ['interactive'], route: route('ask', 'reflection') },
  ),
  agent('boom', () => Promise.reject(new Error('터짐')), {
    route: route('boom', 'dev'),
  }),
  agent(
    'timeout',
    () => Promise.resolve({ ok: false, summary: '시간', error: 'ASK_TIMEOUT' }),
    { route: route('timeout', 'dev') },
  ),
  agent(
    'lost',
    async (ctx) => {
      await ctx.channel.send('채널이 없으면 여기로');
      return { ok: true, summary: '끝' };
    },
    { route: route('lost', 'study') },
  ),
  agent(
    'chat',
    async (ctx) => {
      log.push(`  대화 입력 ${JSON.stringify(ctx.input)}`);
      await ctx.channel.send('가'.repeat(2000));
      return { ok: true, summary: '답변' };
    },
    { triggers: [] },
  ),
  agent(
    'night',
    async (ctx) => {
      log.push(`  입력 ${JSON.stringify(ctx.input)} user=${ctx.userId}`);
      const r = await ctx.channel.ask({ type: 'text', question: '?' });
      await ctx.channel.send(`밤 (${ctx.channel.kind}, ${r.status})`);
      return { ok: true, summary: '끝' };
    },
    {
      triggers: [
        { kind: 'schedule', cron: '0 0 * * *', label: 'nightly' },
        { kind: 'event', topic: 'crypto.*' },
      ],
      outputTopic: 'crypto',
    },
  ),
];

/** DB·LLM 자리에 끼우는 가짜들. 부른 내용을 log 에 적는다 */
export function fakeCore(log: string[]) {
  const registry = new AgentRegistry(testAgents(log));
  const runlog = {
    save: (a: Agent, _c: unknown, trigger: string, r: { summary: string }) => {
      log.push(`  실행기록 ${a.id} ${trigger} "${r.summary}"`);
      return Promise.resolve();
    },
  };
  const entries = {
    create: (content: string, kind: string) => {
      log.push(`  저장 ${kind}: ${content}`);
      return Promise.resolve();
    },
  };
  const conversations = {
    fail: false,
    current(channelId: string) {
      if (this.fail) return Promise.reject(new Error('DB 없음'));
      log.push(`  기억 열기 ${channelId}`);
      return Promise.resolve({ id: 7 });
    },
    window: () =>
      Promise.resolve({ turns: [{ role: 'user', content: '전에 한 말' }] }),
    addTurn: (_id: number, role: string, text: string) => {
      log.push(`  기억 ${role}: ${text}`);
      return Promise.resolve({ id: 1 });
    },
    setIntent: (_id: number, intent: string) => {
      log.push(`  기억 의도=${intent}`);
      return Promise.resolve();
    },
    reset: (channelId: string) => {
      log.push(`  기억 비움 ${channelId}`);
      return Promise.resolve(true);
    },
  };
  const llm = {
    next: undefined as object | undefined,
    completeJson(_s: string, user: string, validate: (v: unknown) => unknown) {
      log.push(`  분류 입력 ${user.replace(/\n/g, '⏎')}`);
      return this.next
        ? Promise.resolve(validate(this.next))
        : Promise.reject(new Error('LLM 응답 없음'));
    },
  };
  return {
    registry,
    runner: new AgentRunner(runlog as never),
    entries,
    conversations,
    llm,
  };
}
