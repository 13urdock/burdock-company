import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './infra/prisma/prisma.module';
import { EntriesModule } from './shared/entries/entries.module';
import { AgentsModule } from './core/agent/agents.module';
import { DiscordModule } from './infra/discord/discord.module';

@Module({
  imports: [
    ConfigModule.forRoot(),
    PrismaModule,
    EntriesModule,
    AgentsModule,
    DiscordModule,
  ],
})
export class AppModule {}
