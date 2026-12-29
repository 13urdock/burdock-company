import { Channel as DiscordPlace, Message } from 'discord.js';
import type { AskResult, AskSpec } from '../../core/channel/channel.types';
import type { TopicChannel } from '../../core/io/io.types';
import { settings } from '../../config/settings';
import { askChoice, askYesNo, ButtonTarget, Post } from './confirm-buttons';
import { splitMessage } from './split-message';

const answered = (value: string): AskResult => ({ status: 'answered', value });
const TIMEOUT: AskResult = { status: 'timeout' };

/**
 * Discord 대화형 채널. 받은 글에 답장(discord-incoming.ts)하거나 주제 채널에 새 글로 올린다.
 * 어떻게 올릴지(post)만 다르고 나누기·버튼·텍스트 대답은 같다. 대답은 요청한 사람 것만 받는다.
 */
export class DiscordTalkChannel implements TopicChannel {
  readonly kind = 'interactive' as const;
  private first?: Message;
  private readonly target: ButtonTarget;

  constructor(
    private readonly place: DiscordPlace,
    userId: string,
    post: (payload: Post) => Promise<Message>,
  ) {
    this.target = {
      userId,
      post: async (payload) => {
        const sent = await post(payload);
        this.first ??= sent;
        return sent;
      },
    };
  }

  get id(): string {
    return this.place.id;
  }

  get label(): string {
    return `<#${this.place.id}>`;
  }

  get firstUrl(): string | undefined {
    return this.first?.url;
  }

  async send(text: string): Promise<void> {
    for (const content of splitMessage(text))
      await this.target.post({ content });
  }

  async ask(spec: AskSpec): Promise<AskResult> {
    const time = spec.timeoutMs ?? settings.discord.askTimeoutMs;
    switch (spec.type) {
      case 'yesno': {
        const r = await askYesNo(this.target, spec.question, time);
        return r === 'timeout' ? TIMEOUT : answered(r);
      }
      case 'choice': {
        const v = await askChoice(
          this.target,
          spec.question,
          spec.options,
          time,
        );
        return v === null ? TIMEOUT : answered(v);
      }
      case 'text': {
        if (!('awaitMessages' in this.place)) return { status: 'unsupported' };
        await this.target.post({ content: spec.question });
        const collected = await this.place.awaitMessages({
          filter: (m) => m.author.id === this.target.userId,
          max: 1,
          time,
        });
        const answer = collected.first();
        return answer ? answered(answer.content) : TIMEOUT;
      }
    }
  }
}
