import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { Agent } from './agent.types';
import { AgentRegistry } from './agent.registry';
import { AgentRunner } from './agent.runner';
import { RunLogModule } from '../runlog/runlog.module';
import { AGENT_PLUGINS } from '../../agents/index';

/**
 * 봇 목록은 src/agents/index.ts (AGENT_PLUGINS) 한 곳에서 관리한다.
 * 여기는 그 목록을 Nest DI 에 연결만 한다: 모듈 import + Agent 인스턴스 주입 → Registry.
 */
@Module({
  imports: [RunLogModule, ...AGENT_PLUGINS.map((p) => p.module)],
  providers: [
    {
      provide: AgentRegistry,
      useFactory: (...agents: Agent<any, any>[]) => new AgentRegistry(agents),
      inject: AGENT_PLUGINS.map((p) => p.agent),
    },
    AgentRunner,
  ],
  exports: [AgentRegistry, AgentRunner],
})
export class AgentsModule implements OnModuleInit {
  private readonly logger = new Logger('AgentRegistry');

  constructor(private readonly registry: AgentRegistry) {}

  onModuleInit() {
    const agents = this.registry.all();
    this.logger.log(`등록된 에이전트 ${agents.length}개`);
    for (const a of agents) {
      const triggers = a.triggers
        .map((t) =>
          t.kind === 'command'
            ? t.sub
              ? `${t.name} @${t.sub}`
              : t.name
            : t.kind === 'schedule'
              ? `cron(${t.cron})`
              : t.kind === 'event'
                ? `event(${t.topic})`
                : t.kind,
        )
        .concat(a.route ? [`intent:${a.route.intent}`] : [])
        .join(', ');
      this.logger.log(
        `  - ${a.id} (${a.name}): ${triggers || '(라우터 전용)'}`,
      );
    }
  }
}
