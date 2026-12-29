import { Client } from 'discord.js';
import { AskResult, Channel } from './channel.types';
import { splitMessage } from './split-message';
import { settings } from '../../config/settings';

/** Discord 단방향 채널. 크론 등에서 정해진 채널로 push만 한다. 되묻기 불가. */
export class DiscordPushChannel implements Channel {
  readonly kind = 'oneway' as const;

  constructor(
    private readonly client: Client,
    private readonly channelId: string = settings.discord.defaultChannel ?? '',
  ) {}

  get id(): string {
    return this.channelId;
  }

  async send(text: string): Promise<void> {
    if (!this.channelId) throw new Error('DISCORD_CHANNEL_ID 가 설정되지 않음');
    const channel = await this.client.channels.fetch(this.channelId);
    if (!channel || !channel.isSendable()) {
      throw new Error(`메시지를 보낼 수 없는 채널: ${this.channelId}`);
    }
    for (const chunk of splitMessage(text)) {
      await channel.send(chunk);
    }
  }

  ask(): Promise<AskResult> {
    return Promise.resolve({ status: 'unsupported' });
  }
}
