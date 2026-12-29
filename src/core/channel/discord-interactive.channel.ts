import { Message } from 'discord.js';
import { AskResult, AskSpec, Channel } from './channel.types';
import { splitMessage } from './split-message';
import { askChoice, askYesNo } from '../../infra/discord/confirm-buttons';
import { settings } from '../../config/settings';

/** Discord 대화형 채널. 사용자가 보낸 메시지에 답장하는 방식. */
export class DiscordInteractiveChannel implements Channel {
  readonly kind = 'interactive' as const;

  constructor(private readonly message: Message) {}

  get id(): string {
    return this.message.channelId;
  }

  async send(text: string): Promise<void> {
    for (const chunk of splitMessage(text)) {
      await this.message.reply(chunk);
    }
  }

  async ask(spec: AskSpec): Promise<AskResult> {
    const timeoutMs = spec.timeoutMs ?? settings.discord.askTimeoutMs;

    switch (spec.type) {
      case 'yesno': {
        const r = await askYesNo(this.message, spec.question, timeoutMs);
        return r === 'timeout'
          ? { status: 'timeout' }
          : { status: 'answered', value: r };
      }
      case 'choice': {
        const v = await askChoice(
          this.message,
          spec.question,
          spec.options,
          timeoutMs,
        );
        return v === null
          ? { status: 'timeout' }
          : { status: 'answered', value: v };
      }
      case 'text': {
        const channel = this.message.channel;
        if (!('awaitMessages' in channel)) return { status: 'unsupported' };
        await this.message.reply(spec.question);
        const collected = await channel.awaitMessages({
          filter: (m) => m.author.id === this.message.author.id,
          max: 1,
          time: timeoutMs,
        });
        const answer = collected.first();
        return answer
          ? { status: 'answered', value: answer.content }
          : { status: 'timeout' };
      }
    }
  }
}
