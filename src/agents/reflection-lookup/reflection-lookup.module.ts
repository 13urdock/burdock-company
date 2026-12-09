import { Module } from '@nestjs/common';
import { EntriesModule } from '../../shared/entries/entries.module';
import { LlmModule } from '../../infra/llm/llm.module';
import { NotionModule } from '../../infra/notion/notion.module';
import { ReflectionLookupAgent } from './reflection-lookup.agent';

@Module({
  imports: [EntriesModule, LlmModule, NotionModule],
  providers: [ReflectionLookupAgent],
  exports: [ReflectionLookupAgent], // ← AgentsModule 이 주입받을 수 있게
})
export class ReflectionLookupModule {}
