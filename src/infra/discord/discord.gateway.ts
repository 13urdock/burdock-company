import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Client, GatewayIntentBits, Message } from 'discord.js';
import { settings } from '../../config/settings';
import { InboxService } from '../../core/io/inbox.service';
import { OutletHub } from '../../core/io/outlet-hub';
import { isUserText, toIncoming } from './discord-incoming';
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
    });
    this.client.on('messageCreate', (message: Message) => {
      if (!isUserText(message)) return;
      this.inbox
        .receive(toIncoming(message, this.ids))
        .catch((e: unknown) =>
          this.logger.error(`메시지 처리 실패: ${errorMessage(e)}`),
        );
    });

    await this.client.login(settings.discord.botToken);
  }

  async onModuleDestroy() {
    await this.client.destroy();
  }
}
