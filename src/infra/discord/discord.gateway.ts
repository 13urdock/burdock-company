import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Client, GatewayIntentBits, Message, MessageType } from 'discord.js';
import { EntriesService } from '../../shared/entries/entries.service';
import { AgentRegistry } from '../../core/agent/agent.registry';
import { AgentRunner } from '../../core/agent/agent.runner';
import { AgentContext, CommandInput } from '../../core/agent/agent.types';
import { DiscordInteractiveChannel } from '../../core/channel/discord-interactive.channel';
import { getDay } from '../../core/time/day-boundary';
import { RouterService } from '../../core/router/router.service';
import { ActiveConversationService } from '../../core/state/active-conversation.service';
import { settings } from '../../config/settings';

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
    private readonly conversations: ActiveConversationService,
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
      if (!isUserText(message)) return;
      this.handleMessage(message).catch((e) =>
        this.logger.error(`메시지 처리 실패: ${e?.message ?? e}`),
      );
    });

    await this.client.login(settings.discord.botToken!);
  }

  async onModuleDestroy() {
    await this.client.destroy();
  }

  // #메인 이면 라우터로. 그 외 채널은 기존 동작:
  // 명령어면 해당 에이전트 실행, 아니면 회고 메모로 저장
  private async handleMessage(message: Message) {
    // 회고 봇이 이 채널에서 대답을 기다리는 중이면, 명령어가 아닌 글은 메모가 아니라 "대화"로 저장 (F-3)
    if (
      !this.registry.matchCommand(message.content) &&
      this.conversations.get(message.author.id, message.channelId) ===
        'reflection'
    ) {
      const content = message.content.trim();
      if (!content) return;
      await this.entriesService.create(content, 'reflection-chat');
      await message.reply(
        '대화로 받았어. 「추가한 내용 반영해서 다시 정리」를 누르면 반영할게.',
      );
      return;
    }

    // 다른 봇(회고 수정 등)이 이 채널에서 텍스트 대답을 기다리는 중이면, 그 봇이 직접 받는다.
    // 여기서 메모로 저장하거나 라우터로 보내면 대답이 두 번 처리된다.
    const waiting = this.conversations.get(
      message.author.id,
      message.channelId,
    );
    if (
      waiting &&
      waiting !== 'reflection' &&
      !this.registry.matchCommand(message.content)
    )
      return;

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
    // 텍스트 없는 글(이미지만 등)은 조용히 무시. 답장으로 안내하면 시끄럽고, 답장이 안 되는 글도 있다
    const content = message.content.trim();
    if (content.length === 0) return;
    await this.entriesService.create(content, 'reflection');
    await message.reply('Entry saved successfully!');
  }
}

/**
 * 봇이 처리할 "사람이 쓴 글"인가.
 * Discord 는 고정(핀), 스레드 생성, 멤버 입장 같은 일도 messageCreate 로 보낸다 (시스템 메시지).
 * 시스템 메시지는 내용이 비어 있고 답장(reply)도 할 수 없어서, 처리하면
 * REPLIES_CANNOT_REPLY_TO_SYSTEM_MESSAGE 로 실패한다. 그래서 입구에서 거른다.
 */
export function isUserText(message: Message): boolean {
  if (message.author.bot || message.system) return false;
  return (
    message.type === MessageType.Default || message.type === MessageType.Reply
  );
}
