import { Module } from '@nestjs/common';
import { DiscordService } from './discord.service';
import { EntriesModule } from 'src/entries/entries.module';
import { ReflectionModule } from '../reflection/reflection.module';
import { NotionModule } from '../notion/notion.module';

@Module({
  providers: [DiscordService],
  imports: [EntriesModule, ReflectionModule, NotionModule],
})

export class DiscordModule {}