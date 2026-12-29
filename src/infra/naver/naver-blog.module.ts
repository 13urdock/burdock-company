import { Module } from '@nestjs/common';
import { NaverBlogService } from './naver-blog.service';

@Module({ providers: [NaverBlogService], exports: [NaverBlogService] })
export class NaverBlogModule {}
