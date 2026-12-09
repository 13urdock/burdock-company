import { Agent, ScheduleTrigger } from './agent.types';

/** 트리거 → Agent 매핑. 중복 id / 중복 명령어는 부팅 시점에 바로 실패시킨다. */
export class AgentRegistry {
  private byId = new Map<string, Agent<any, any>>();
  private byCommand = new Map<string, Agent<any, any>>();
  private byIntent = new Map<string, Agent<any, any>>();

  constructor(private readonly agents: Agent<any, any>[]) {
    for (const a of agents) {
      if (this.byId.has(a.id)) throw new Error(`중복 agent id: ${a.id}`);
      this.byId.set(a.id, a);
      if (a.route) {
        if (this.byIntent.has(a.route.intent))
          throw new Error(`중복 intent: ${a.route.intent}`);
        this.byIntent.set(a.route.intent, a);
      }
      for (const t of a.triggers) {
        if (t.kind === 'command') {
          if (this.byCommand.has(t.name))
            throw new Error(`중복 명령어: ${t.name}`);
          this.byCommand.set(t.name, a);
        }
      }
    }
  }

  all(): readonly Agent<any, any>[] {
    return this.agents;
  }

  get(id: string) {
    return this.byId.get(id);
  }

  /** route(스킬 선언)가 있는 봇의 의도 → 봇 */
  byIntentName(intent: string) {
    return this.byIntent.get(intent);
  }

  /** '!가격 BTC 4h' → { agent, command: '!가격', args: 'BTC 4h' } */
  matchCommand(text: string) {
    const [head, ...rest] = text.trim().split(/\s+/);
    const agent = this.byCommand.get(head);
    return agent ? { agent, command: head, args: rest.join(' ') } : null;
  }

  schedules(): { agent: Agent<any, any>; trigger: ScheduleTrigger }[] {
    return this.agents.flatMap((agent) =>
      agent.triggers
        .filter((t): t is ScheduleTrigger => t.kind === 'schedule')
        .map((trigger) => ({ agent, trigger })),
    );
  }
}
