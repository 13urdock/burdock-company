import { Module } from '@nestjs/common';
import { DiscordGateway } from './discord.gateway';
import { DiscordScheduler } from './discord.scheduler';
import { EntriesModule } from '../../shared/entries/entries.module';
import { AgentsModule } from '../../core/agent/agents.module';
import { RouterModule } from '../../core/router/router.module';
import { StateModule } from '../../core/state/state.module';

@Module({
  imports: [EntriesModule, AgentsModule, RouterModule, StateModule],
  providers: [DiscordGateway, DiscordScheduler],
  exports: [DiscordGateway],
})
export class DiscordModule {}
