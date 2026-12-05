import { Module } from '@nestjs/common';
import { EntriesModule } from './entries/entries.module';
import { PrismaService } from './prisma/prisma.service';
import { PrismaModule } from './prisma/prisma.module';
import { DiscordModule } from './discord/discord.module';
import { ConfigModule } from '@nestjs/config';
import { ReflectionModule } from './reflection/reflection.module';

@Module({
  imports: [EntriesModule, PrismaModule, DiscordModule, ReflectionModule, ConfigModule.forRoot()],
  controllers: [],
  providers: [PrismaService],
})
export class AppModule {}