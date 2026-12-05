import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { AgentStateService } from './agent-state.service';

@Module({
  imports: [PrismaModule],
  providers: [AgentStateService],
  exports: [AgentStateService],
})
export class StateModule {}
