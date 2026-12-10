import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { NotionModule } from '../../infra/notion/notion.module';
import { ResearchAgent } from './research.agent';

@Module({
  imports: [LlmModule, NotionModule],
  providers: [ResearchAgent],
  exports: [ResearchAgent],
})
export class ResearchModule {}
