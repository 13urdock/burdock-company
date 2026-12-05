import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { AgentStateService } from './agent-state.service';
import { ActiveConversationService } from './active-conversation.service';

@Module({
  imports: [PrismaModule],
  providers: [AgentStateService, ActiveConversationService],
  exports: [AgentStateService, ActiveConversationService],
})
export class StateModule {}
