import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { RunLogService } from './runlog.service';

@Module({
  imports: [PrismaModule],
  providers: [RunLogService],
  exports: [RunLogService],
})
export class RunLogModule {}
