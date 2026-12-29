import { Module } from '@nestjs/common';
import { IoModule } from '../../core/io/io.module';
import { DiscordGateway } from './discord.gateway';

@Module({
  imports: [IoModule],
  providers: [DiscordGateway],
})
export class DiscordModule {}
