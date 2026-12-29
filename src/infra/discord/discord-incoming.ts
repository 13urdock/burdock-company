import { Logger } from '@nestjs/common';
import { Message, MessageType } from 'discord.js';
import type { IncomingMessage } from '../../core/io/io.types';
import { DiscordTalkChannel } from './discord-talk.channel';
import { boardPost, forumOpener } from './discord-forum';
import type { TopicChannelIds } from './topic-channels';
import { errorMessage } from '../../shared/unknown';

const logger = new Logger('Discord');

/** Discord 메시지 → 코어가 아는 모양 */
export function toIncoming(
  message: Message,
  ids: TopicChannelIds,
): IncomingMessage {
  const userId = message.author.id;
  const openPost = forumOpener(message.client, ids, userId);
  return {
    userId,
    text: message.content,
    isMain: !!ids.main && message.channelId === ids.main,
    url: message.url,
    post: boardPost(message, ids),
    reply: new DiscordTalkChannel(
      message.channel,
      userId,
      (p) => message.reply(p),
      openPost,
    ),
    async openTopic(topic) {
      const id = ids[topic];
      if (!id || id === message.channelId) return null;
      try {
        const ch = await message.client.channels.fetch(id);
        if (ch?.isSendable())
          return new DiscordTalkChannel(
            ch,
            userId,
            (p) => ch.send(p),
            openPost,
          );
        logger.warn(`${topic} 채널에 보낼 수 없음 (권한/종류 확인)`);
      } catch (e) {
        logger.warn(`${topic} 채널 조회 실패: ${errorMessage(e)}`);
      }
      return null;
    },
  };
}

/** 꺼져 있는 동안 한 글에 달린 댓글 여러 개를 하나로 */
export function toMissed(
  messages: Message[],
  ids: TopicChannelIds,
): IncomingMessage {
  const all = messages.map((m) => toIncoming(m, ids));
  const last = all[all.length - 1];
  return {
    ...last,
    text: all.map((m) => m.text).join('\n\n'),
    post: last.post && {
      ...last.post,
      isNew: all.some((m) => m.post?.isNew),
    },
  };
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
