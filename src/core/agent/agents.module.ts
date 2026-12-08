import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { Agent } from './agent.types';
import { AgentRegistry } from './agent.registry';
import { AgentRunner } from './agent.runner';
import { RunLogModule } from '../runlog/runlog.module';
import { ReflectionModule } from '../../agents/reflection/reflection.module';
import { ReflectionAgent } from '../../agents/reflection/reflection.agent';
import { ChatModule } from '../../agents/chat/chat.module';
import { ChatAgent } from '../../agents/chat/chat.agent';

/**
 * ★ 살아있는 봇 목록. 여기 없으면 죽은 코드다.
 * 봇 추가 = imports 에 모듈 1개 + inject 에 Agent 1개 (같은 순서로).
 */
@Module({
  imports: [RunLogModule, ReflectionModule, ChatModule /* 봇 추가 시 여기 */],
  providers: [
    {
      provide: AgentRegistry,
      useFactory: (...agents: Agent<any, any>[]) => new AgentRegistry(agents),
      inject: [ReflectionAgent, ChatAgent /* 위와 같은 순서로 */],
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
            ? t.name
            : t.kind === 'schedule'
              ? `cron(${t.cron})`
              : t.kind,
        )
        .join(', ');
      this.logger.log(`  - ${a.id} (${a.name}): ${triggers}`);
    }
  }
}
