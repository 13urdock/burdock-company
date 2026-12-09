import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { NotionModule } from '../../infra/notion/notion.module';
import { StateModule } from '../../core/state/state.module';
import { ReflectionEditAgent } from './reflection-edit.agent';

@Module({
  imports: [LlmModule, NotionModule, StateModule],
  providers: [ReflectionEditAgent],
  exports: [ReflectionEditAgent],
})
export class ReflectionEditModule {}
