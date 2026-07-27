import { Module } from '@nestjs/common';
import { DiscordService } from './discord.service';
import { EntriesModule } from 'src/entries/entries.module';

@Module({
  providers: [DiscordService],
  imports: [EntriesModule],
})

export class DiscordModule {}
