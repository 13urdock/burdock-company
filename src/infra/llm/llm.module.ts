import { Module } from '@nestjs/common';
import { LlmService } from './llm.service';
import { TextLlm } from './text-llm.service';

@Module({
  providers: [LlmService, TextLlm],
  exports: [LlmService, TextLlm],
})
export class LlmModule {}
