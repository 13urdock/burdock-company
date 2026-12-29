import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Client, GatewayIntentBits, Message } from 'discord.js';
import { settings } from '../../config/settings';
import type { IncomingMessage } from '../../core/io/io.types';
import { InboxService } from '../../core/io/inbox.service';
import { OutletHub } from '../../core/io/outlet-hub';
import { missedComments } from './discord-forum';
import { isUserText, toIncoming, toMissed } from './discord-incoming';
import { DiscordOutlet } from './discord.outlet';
import { describeTopicChannels, loadTopicChannelIds } from './topic-channels';
import { errorMessage } from '../../shared/unknown';

/**
 * Discord 연결. 받은 글을 코어 모양으로 바꿔 넘기고, 연결되면 출구로 등록한다.
 * 무엇을 할지는 여기서 정하지 않는다 (core/io/inbox.service.ts).
 */
@Injectable()
export class DiscordGateway implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DiscordGateway.name);
  private readonly ids = loadTopicChannelIds();
  readonly client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  constructor(
    private readonly inbox: InboxService,
    private readonly outlets: OutletHub,
  ) {}

  async onModuleInit() {
    this.logger.log(
      this.ids.main
        ? `라우터 켜짐 — ${describeTopicChannels(this.ids)}`
        : '라우터 꺼짐 (DISCORD_CHANNEL_MAIN 없음) — 기존 동작만 사용',
    );
    this.client.once('clientReady', () => {
      this.logger.log(`Discord bot logged in as ${this.client.user?.tag}`);
      this.outlets.register(new DiscordOutlet(this.client, this.ids));
      void this.catchUp();
    });
    this.client.on('messageCreate', (message: Message) => {
      if (!isUserText(message)) return;
      this.receive(toIncoming(message, this.ids));
    });

    await this.client.login(settings.discord.botToken);
  }

  private receive(message: IncomingMessage) {
    this.inbox
      .receive(message)
      .catch((e: unknown) =>
        this.logger.error(`메시지 처리 실패: ${errorMessage(e)}`),
      );
  }

  /** 꺼져 있는 동안 포럼에 달린 댓글 처리 */
  private async catchUp() {
    try {
      const missed = await missedComments(this.client, this.ids, isUserText);
      if (missed.length)
        this.logger.log(`꺼져 있는 동안 댓글이 달린 글 ${missed.length}개`);
      for (const messages of missed) this.receive(toMissed(messages, this.ids));
    } catch (e) {
      this.logger.warn(`포럼 확인 실패: ${errorMessage(e)}`);
    }
  }

  async onModuleDestroy() {
    await this.client.destroy();
  }
}
