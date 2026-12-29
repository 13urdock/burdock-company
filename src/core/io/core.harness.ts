import { AgentRegistry } from '../agent/agent.registry';
import { AgentRunner } from '../agent/agent.runner';
import type { Agent, AgentContext } from '../agent/agent.types';
import { AlertNotifier } from '../router/alert-notifier';
import { CapabilityGapService } from '../router/capability-gap.service';
import { IntentClassifier } from '../router/intent-classifier';
import { RouterService } from '../router/router.service';
import { ActiveConversationService } from '../state/active-conversation.service';
import { AgentScheduler } from './agent-scheduler.service';
import { EventDispatcher } from './event-dispatcher.service';
import { InboxService } from './inbox.service';
import { OutletHub } from './outlet-hub';

/** 테스트용 코어: 진짜 접수·라우터·스케줄러에 가짜 봇·DB·LLM 을 끼운다. 화면은 테스트가 붙인다 */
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

export function wireCore(log: string[]) {
  const core = fakeCore(log);
  const active = new ActiveConversationService();
  const outlets = new OutletHub();
  const router = new RouterService(
    core.registry,
    core.runner,
    new IntentClassifier(core.llm as never, core.registry),
    core.entries as never,
    new CapabilityGapService(),
    new AlertNotifier(outlets),
    core.conversations as never,
  );
  const inbox = new InboxService(
    core.entries as never,
    core.registry,
    core.runner,
    router,
    active,
  );
  type Publish = (e: object, dropped: number) => Promise<void>;
  let publish: Publish;
  const dispatcher = new EventDispatcher(
    core.registry,
    core.runner,
    outlets,
    { subscribe: (fn: Publish) => (publish = fn) } as never,
    { start: () => log.push('감시자 시작') } as never,
  );
  const scheduler = new AgentScheduler(core.registry, core.runner, outlets);
  return {
    ...core,
    active,
    outlets,
    inbox,
    startEvents: () => dispatcher.onApplicationBootstrap(),
    publish: (e: object, dropped = 0) =>
      publish({ key: 'k', source: 't', at: new Date(), ...e }, dropped),
    fire: () => {
      const { agent, trigger } = core.registry.schedules()[0];
      return (
        scheduler as unknown as {
          fire(a: unknown, t: unknown): Promise<void>;
        }
      ).fire(agent, trigger);
    },
  };
}
