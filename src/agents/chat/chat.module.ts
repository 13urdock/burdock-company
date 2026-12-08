import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { ConversationModule } from '../../core/conversation/conversation.module';
import { ChatAgent } from './chat.agent';

@Module({
  imports: [LlmModule, ConversationModule],
  providers: [ChatAgent],
  exports: [ChatAgent],
})
export class ChatModule {}
