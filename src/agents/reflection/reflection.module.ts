import { Module } from '@nestjs/common';
import { EntriesModule } from '../../shared/entries/entries.module';
import { LlmModule } from '../../infra/llm/llm.module';
import { NotionModule } from '../../infra/notion/notion.module';
import { ReflectionOrganizer } from './reflection.organizer';
import { ReflectionAgent } from './reflection.agent';

@Module({
  imports: [EntriesModule, LlmModule, NotionModule],
  providers: [ReflectionOrganizer, ReflectionAgent],
  exports: [ReflectionAgent], // ← AgentsModule 이 주입받을 수 있게
})
export class ReflectionModule {}
