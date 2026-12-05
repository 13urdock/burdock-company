import { Module } from '@nestjs/common';
import { DiscordGateway } from './discord.gateway';
import { EntriesModule } from '../../shared/entries/entries.module';
import { AgentsModule } from '../../core/agent/agents.module';
import { RouterModule } from '../../core/router/router.module';

@Module({
  imports: [EntriesModule, AgentsModule, RouterModule],
  providers: [DiscordGateway],
  exports: [DiscordGateway],
})
export class DiscordModule {}
