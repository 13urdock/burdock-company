import { Module } from '@nestjs/common';
import { ReflectionService } from './reflection.service';
import { LlmModule } from '../llm/llm.module';

@Module({
  imports: [LlmModule],
  providers: [ReflectionService],
  exports: [ReflectionService],
})
export class ReflectionModule {}
