import { Message, SendableChannels } from 'discord.js';
import { AskResult, AskSpec, Channel } from './channel.types';
import { splitMessage } from './split-message';
import {
  askChoice,
  askYesNo,
  ButtonTarget,
} from '../../infra/discord/confirm-buttons';
import { settings } from '../../config/settings';

/**
 * 라우터용 대화형 채널. #메인 에서 받은 요청을 주제 채널(#회고 등)에서 진행한다.
 * 답장이 아니라 그 채널에 새 메시지로 올리고, 버튼·텍스트 대답은 요청한 사람 것만 받는다.
 * 처음 올린 메시지의 링크(firstUrl)를 #메인 포인터에 쓴다.
 */
export class DiscordTopicChannel implements Channel {
  readonly kind = 'interactive' as const;
  private first?: Message;

  constructor(
    private readonly target: SendableChannels,
    private readonly userId: string,
  ) {}

  get id(): string {
    return this.target.id;
  }

  /** 이 채널에 처음 올린 메시지의 점프 링크 (아직 없으면 undefined) */
  get firstUrl(): string | undefined {
    return this.first?.url;
  }

  private async post(payload: Parameters<SendableChannels['send']>[0]) {
    const sent = await this.target.send(payload);
    this.first ??= sent;
    return sent;
  }

  async send(text: string): Promise<void> {
    for (const chunk of splitMessage(text)) await this.post(chunk);
  }

  async ask(spec: AskSpec): Promise<AskResult> {
    const timeoutMs = spec.timeoutMs ?? settings.discord.askTimeoutMs;
    const target: ButtonTarget = {
      post: (p) => this.post(p),
      userId: this.userId,
    };

    switch (spec.type) {
      case 'yesno': {
        const r = await askYesNo(target, spec.question, timeoutMs);
        return r === 'timeout'
          ? { status: 'timeout' }
          : { status: 'answered', value: r };
      }
      case 'choice': {
        const v = await askChoice(
          target,
          spec.question,
          spec.options,
          timeoutMs,
        );
        return v === null
          ? { status: 'timeout' }
          : { status: 'answered', value: v };
      }
      case 'text': {
        if (!('awaitMessages' in this.target)) return { status: 'unsupported' };
        await this.post(spec.question);
        const collected = await this.target.awaitMessages({
          filter: (m) => m.author.id === this.userId,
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
