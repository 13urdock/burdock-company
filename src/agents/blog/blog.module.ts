import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { NaverBlogModule } from '../../infra/naver/naver-blog.module';
import { BlogAgent } from './blog.agent';
import { BlogImages } from './blog.images';

@Module({
  imports: [LlmModule, NaverBlogModule],
  providers: [BlogAgent, BlogImages],
  exports: [BlogAgent],
})
export class BlogModule {}
