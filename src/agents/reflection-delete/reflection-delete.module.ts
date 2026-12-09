import { Module } from '@nestjs/common';
import { NotionModule } from '../../infra/notion/notion.module';
import { ReflectionDeleteAgent } from './reflection-delete.agent';

@Module({
  imports: [NotionModule],
  providers: [ReflectionDeleteAgent],
  exports: [ReflectionDeleteAgent],
})
export class ReflectionDeleteModule {}
