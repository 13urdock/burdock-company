import {
  Agent,
  AgentContext,
  AgentResult,
  ScheduleTrigger,
  SUB_PREFIX,
} from './agent.types';

export interface CommandMatch {
  agent: Agent;
  /** 로그·트리거 라벨용: '!회고' 또는 '!회고 @조회' */
  command: string;
  args: string;
}

/**
 * 트리거 → Agent 매핑. 중복 id / 중복 명령어 / 중복 intent 는 부팅 시점에 바로 실패시킨다.
 *
 * 명령어는 두 층이다:
 *  - 주 명령   '!회고'            → byCommand
 *  - 하위 명령 '!회고 @조회 지난주' → bySub ('!회고 조회') — 하위 명령마다 다른 봇(스킬)이 맡는다
 * 주 명령 봇과 하위 명령 봇은 서로를 모른다. 묶는 건 이 레지스트리뿐이다.
 */
export class AgentRegistry {
  private byId = new Map<string, Agent>();
  private byCommand = new Map<string, Agent>();
  private bySub = new Map<string, Agent>();
  private byIntent = new Map<string, Agent>();
  private byBoard = new Map<string, Agent>();

  constructor(private readonly agents: Agent[]) {
    for (const a of agents) {
      if (this.byId.has(a.id)) throw new Error(`중복 agent id: ${a.id}`);
      this.byId.set(a.id, a);
      if (a.route) {
        if (this.byIntent.has(a.route.intent))
          throw new Error(`중복 intent: ${a.route.intent}`);
        this.byIntent.set(a.route.intent, a);
      }
      for (const t of a.triggers) {
        if (t.kind === 'post') {
          if (this.byBoard.has(t.topic))
            throw new Error(`게시판을 두 봇이 맡음: ${t.topic}`);
          this.byBoard.set(t.topic, a);
        }
        if (t.kind !== 'command') continue;
        if (t.sub !== undefined) {
          if (!t.sub || /\s/.test(t.sub) || t.sub.startsWith(SUB_PREFIX))
            throw new Error(`${a.id}: 하위 명령 이름이 이상함 "${t.sub}"`);
          const key = `${t.name} ${t.sub}`;
          if (this.bySub.has(key))
            throw new Error(`중복 하위 명령: ${t.name} ${SUB_PREFIX}${t.sub}`);
          this.bySub.set(key, a);
        } else {
          if (this.byCommand.has(t.name))
            throw new Error(`중복 명령어: ${t.name}`);
          this.byCommand.set(t.name, a);
        }
      }
    }
  }

  all(): readonly Agent[] {
    return this.agents;
  }

  get(id: string) {
    return this.byId.get(id);
  }

  /** route(스킬 선언)가 있는 봇의 의도 → 봇 */
  byIntentName(intent: string) {
    return this.byIntent.get(intent);
  }

  /** 이 게시판의 글과 댓글을 맡은 봇 */
  boardAgent(topic: string) {
    return this.byBoard.get(topic);
  }

  /** 주 명령 아래 등록된 하위 명령 이름들 */
  subsOf(name: string): string[] {
    return [...this.bySub.keys()]
      .filter((k) => k.startsWith(`${name} `))
      .map((k) => k.slice(name.length + 1));
  }

  /**
   * '!가격 BTC 4h'        → { agent, command: '!가격', args: 'BTC 4h' }
   * '!회고 @조회 지난주'   → { agent(조회 봇), command: '!회고 @조회', args: '지난주' }
   * '!회고 @없는거'       → 하위 명령 안내 봇 (주 명령 봇을 잘못 실행하지 않게)
   */
  matchCommand(text: string): CommandMatch | null {
    const [head, second, ...rest] = text.trim().split(/\s+/);
    if (second?.startsWith(SUB_PREFIX)) {
      const subs = this.subsOf(head);
      if (subs.length || this.byCommand.has(head)) {
        const sub = second.slice(SUB_PREFIX.length);
        const agent = this.bySub.get(`${head} ${sub}`);
        if (agent)
          return {
            agent,
            command: `${head} ${SUB_PREFIX}${sub}`,
            args: rest.join(' '),
          };
        return {
          agent: subHelpAgent(head, sub, subs),
          command: `${head} ${second}`,
          args: '',
        };
      }
    }
    const agent = this.byCommand.get(head);
    return agent
      ? {
          agent,
          command: head,
          args: [second, ...rest].filter(Boolean).join(' '),
        }
      : null;
  }

  /** 등록된 명령어 전부, 치는 모양 그대로. agentId 를 주면 그 봇 것만 ('!회고 @조회 [어제|지난주]') */
  commands(agentId?: string): string[] {
    return this.agents
      .filter((a) => agentId === undefined || a.id === agentId)
      .flatMap((a) =>
        a.triggers.flatMap((t) =>
          t.kind === 'command'
            ? [
                [t.name, t.sub && SUB_PREFIX + t.sub, t.argHint]
                  .filter(Boolean)
                  .join(' '),
              ]
            : [],
        ),
      );
  }

  /** topic 을 구독한 봇들 ({ kind: 'event', topic }). 'crypto.*' 처럼 끝이 .* 면 접두어 구독 */
  subscribers(topic: string): Agent[] {
    return this.agents.filter((a) =>
      a.triggers.some(
        (t) => t.kind === 'event' && topicMatches(t.topic, topic),
      ),
    );
  }

  schedules(): { agent: Agent; trigger: ScheduleTrigger }[] {
    return this.agents.flatMap((agent) =>
      agent.triggers
        .filter((t): t is ScheduleTrigger => t.kind === 'schedule')
        .map((trigger) => ({ agent, trigger })),
    );
  }
}

/** 모르는 하위 명령 → 쓸 수 있는 목록을 알려주는 일회용 봇. 사용자 실수라 BAD_INPUT */
function subHelpAgent(head: string, sub: string, subs: string[]): Agent {
  return {
    id: 'subcommand-help',
    name: '하위 명령 안내',
    triggers: [],
    async run(ctx: AgentContext): Promise<AgentResult> {
      const list = subs.length
        ? subs.map((s) => `\`${head} ${SUB_PREFIX}${s}\``).join(' · ')
        : '(없음)';
      await ctx.channel.send(
        `${sub ? `\`${SUB_PREFIX}${sub}\` 는 없는 하위 명령이야. ` : ''}쓸 수 있는 것: \`${head}\` · ${list}`,
      );
      return {
        ok: false,
        summary: `모르는 하위 명령 ${head} ${SUB_PREFIX}${sub}`,
        error: 'BAD_INPUT',
      };
    },
  };
}

export function topicMatches(pattern: string, topic: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) return topic.startsWith(pattern.slice(0, -1));
  return pattern === topic;
}
