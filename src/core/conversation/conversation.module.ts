import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { LlmModule } from '../../infra/llm/llm.module';
import { ConversationService } from './conversation.service';

@Module({
  imports: [PrismaModule, LlmModule],
  providers: [ConversationService],
  exports: [ConversationService],
})
export class ConversationModule {}
