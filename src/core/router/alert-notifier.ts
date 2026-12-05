import { Injectable, Logger } from '@nestjs/common';
import { Client } from 'discord.js';
import { loadTopicChannelIds } from './topic-channels';

/** 같은 내용은 이 시간 안에 다시 보내지 않는다 (스팸 필터, 하네스 규약 10) */
const DEDUPE_MS = 10 * 60_000;

/** #알림 채널로 오류·경고를 보낸다. 채널이 없거나 전송 실패해도 throw 하지 않는다. */
@Injectable()
export class AlertNotifier {
  private readonly logger = new Logger('Alert');
  private readonly channelId = loadTopicChannelIds().alert;
  private readonly lastSent = new Map<string, number>();

  async notify(client: Client, text: string): Promise<void> {
    const now = Date.now();
    const last = this.lastSent.get(text);
    if (last && now - last < DEDUPE_MS) {
      this.logger.debug(`중복 알림 생략: ${text.slice(0, 60)}`);
      return;
    }
    this.lastSent.set(text, now);
    this.logger.warn(text);
    if (!this.channelId) return;
    try {
      const ch = await client.channels.fetch(this.channelId);
      if (ch?.isSendable()) await ch.send(`⚠️ ${text}`.slice(0, 1900));
    } catch (e: any) {
      this.logger.error(`#알림 전송 실패: ${e?.message ?? e}`);
    }
  }
}
