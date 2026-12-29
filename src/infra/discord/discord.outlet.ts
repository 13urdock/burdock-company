import type { Client } from 'discord.js';
import { settings } from '../../config/settings';
import type { Outlet } from '../../core/io/io.types';
import type { TopicKey } from '../../core/router/router.types';
import { DiscordPushChannel } from './discord-push.channel';
import type { TopicChannelIds } from './topic-channels';

/** 스케줄·이벤트 결과와 오류를 Discord 채널로 내보낸다 */
export class DiscordOutlet implements Outlet {
  readonly id = 'discord';

  constructor(
    private readonly client: Client,
    private readonly ids: TopicChannelIds,
  ) {}

  /** 주제 채널 → 없으면 #알림 → 없으면 기본 채널 */
  push(topic: TopicKey | null): DiscordPushChannel {
    return new DiscordPushChannel(
      this.client,
      (topic ? this.ids[topic] : undefined) ??
        this.ids.alert ??
        settings.discord.defaultChannel ??
        '',
    );
  }

  /** #알림 에만. 채널이 없으면 조용히 넘어간다 */
  async alert(text: string): Promise<void> {
    if (!this.ids.alert) return;
    const ch = await this.client.channels.fetch(this.ids.alert);
    if (ch?.isSendable()) await ch.send(`⚠️ ${text}`.slice(0, 1900));
  }
}
