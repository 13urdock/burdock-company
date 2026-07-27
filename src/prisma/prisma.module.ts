import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Module({
  providers: [PrismaService], // Add PrismaService to the providers array
  exports: [PrismaService],
})
export class PrismaModule {
  
}
