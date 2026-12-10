import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { RunLogModule } from '../../core/runlog/runlog.module';
import { LearningAgent } from './learning.agent';

@Module({
  imports: [LlmModule, RunLogModule],
  providers: [LearningAgent],
  exports: [LearningAgent],
})
export class LearningModule {}
