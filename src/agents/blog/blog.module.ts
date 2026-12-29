import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { NaverBlogModule } from '../../infra/naver/naver-blog.module';
import { BlogAgent } from './blog.agent';
import { BlogImages } from './blog.images';
import { BlogPostFlow } from './blog.post-flow';
import { BlogWriteFlow } from './blog.write-flow';
import { BlogWriter } from './blog.writer';

@Module({
  imports: [LlmModule, NaverBlogModule],
  providers: [BlogAgent, BlogImages, BlogWriter, BlogWriteFlow, BlogPostFlow],
  exports: [BlogAgent],
})
export class BlogModule {}
