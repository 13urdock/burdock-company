import { Module } from '@nestjs/common';
import { EntriesService } from './entries.service';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { EntriesController } from './entries.controller';

@Module({
  providers: [EntriesService], // 이 모듈 안에서 만들어질 것들
  imports: [PrismaModule], // 이 모듈이 import 해오는 것들
  exports: [EntriesService], // 이 모듈이 외부에 빌려줄 것들
  controllers: [EntriesController], // HTTP 요청 받을 것들
})
export class EntriesModule {}
