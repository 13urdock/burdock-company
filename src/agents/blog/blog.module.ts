import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { NaverBlogModule } from '../../infra/naver/naver-blog.module';
import { BlogAgent } from './blog.agent';
import { BlogImages } from './blog.images';
import { BlogWriteFlow } from './blog.write-flow';
import { BlogWriter } from './blog.writer';

@Module({
  imports: [LlmModule, NaverBlogModule],
  providers: [BlogAgent, BlogImages, BlogWriter, BlogWriteFlow],
  exports: [BlogAgent],
})
export class BlogModule {}
