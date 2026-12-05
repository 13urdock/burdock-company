import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Client, GatewayIntentBits, Message } from 'discord.js';
import { EntriesService } from '../../shared/entries/entries.service';
import { AgentRegistry } from '../../core/agent/agent.registry';
import { AgentRunner } from '../../core/agent/agent.runner';
import { AgentContext, CommandInput } from '../../core/agent/agent.types';
import { DiscordInteractiveChannel } from '../../core/channel/discord-interactive.channel';
import { getDay } from '../../core/time/day-boundary';
import { RouterService } from '../../core/router/router.service';

/**
 * Discord 클라이언트 연결 + 메시지 수신 → Registry 라우팅만 한다.
 * 봇 로직은 여기 두지 않는다. (agents/ 아래 Agent 구현으로)
 */
@Injectable()
export class DiscordGateway implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DiscordGateway.name);
  readonly client: Client;

  constructor(
    private readonly entriesService: EntriesService,
    private readonly registry: AgentRegistry,
    private readonly runner: AgentRunner,
    private readonly router: RouterService,
  ) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      ],
    });
  }

  async onModuleInit() {
    this.client.on('clientReady', () => {
      this.logger.log(`Discord bot logged in as ${this.client.user?.tag}`);
    });

    this.client.on('messageCreate', (message: Message) => {
      if (message.author.bot) return;
      this.handleMessage(message).catch((e) =>
        this.logger.error(`메시지 처리 실패: ${e?.message ?? e}`),
      );
    });

    await this.client.login(process.env.DISCORD_BOT_TOKEN!);
  }

  async onModuleDestroy() {
    await this.client.destroy();
  }

  // #메인 이면 라우터로. 그 외 채널은 기존 동작:
  // 명령어면 해당 에이전트 실행, 아니면 회고 메모로 저장
  private async handleMessage(message: Message) {
    if (this.router.isMain(message.channelId))
      return this.router.handle(message);

    const matched = this.registry.matchCommand(message.content);
    if (!matched) return this.saveEntry(message);

    const { agent, command, args } = matched;
    const ctx: AgentContext<CommandInput> = {
      userId: message.author.id,
      input: { args },
      channel: new DiscordInteractiveChannel(message),
      day: getDay(new Date()),
      now: () => new Date(),
      log: (m) => this.logger.log(`[${agent.id}] ${m}`),
    };
    await this.runner.run(agent, ctx, `command:${command}`);
  }

  private async saveEntry(message: Message) {
    const content = message.content.trim();
    if (content.length === 0) {
      await message.reply('Please enter some content to save.');
      return;
    }
    await this.entriesService.create(content, 'reflection');
    await message.reply('Entry saved successfully!');
  }
}
