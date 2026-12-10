import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { StateModule } from '../../core/state/state.module';
import { CodingAgent } from './coding.agent';

@Module({
  imports: [LlmModule, StateModule],
  providers: [CodingAgent],
  exports: [CodingAgent],
})
export class CodingModule {}
