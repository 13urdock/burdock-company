import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { NotionModule } from '../../infra/notion/notion.module';
import { StateModule } from '../../core/state/state.module';
import { NotionDigestAgent } from './notion-digest.agent';

@Module({
  imports: [LlmModule, NotionModule, StateModule],
  providers: [NotionDigestAgent],
  exports: [NotionDigestAgent],
})
export class NotionDigestModule {}
