import { Logger } from '@nestjs/common';
import { ChannelFlags, ChannelType, Client, Message } from 'discord.js';
import type { Channel } from '../../core/channel/channel.types';
import type { IncomingMessage } from '../../core/io/io.types';
import { TOPICS } from '../../core/router/router.types';
import { errorMessage } from '../../shared/unknown';
import { DiscordTalkChannel, MAX_TITLE } from './discord-talk.channel';
import { splitMessage } from './split-message';
import type { TopicChannelIds } from './topic-channels';

const logger = new Logger('Discord');

/** 태그 이름은 띄어쓰기와 이모지를 빼고 비교한다 */
const sameTag = (a: string, b: string) => letters(a) === letters(b);
const letters = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '');

/** 포럼 채널에 글을 여는 함수. 포럼이 아니거나 권한이 없으면 null (이유는 로그에) */
export function forumOpener(
  client: Client,
  ids: TopicChannelIds,
  userId: string,
): NonNullable<Channel['openPost']> {
  return async (topic, { title, text, tag }) => {
    const id = ids[topic];
    if (!id) return null;
    try {
      const forum = await client.channels.fetch(id);
      if (forum?.type !== ChannelType.GuildForum) {
        logger.warn(`${topic} 채널이 포럼이 아님`);
        return null;
      }
      const found = forum.availableTags.find((t) => sameTag(t.name, tag));
      const [content, ...rest] = splitMessage(text);
      const thread = await forum.threads.create({
        name: title.slice(0, MAX_TITLE),
        message: { content },
        appliedTags: found ? [found.id] : [],
      });
      // 글에 넣어 둬야 새 말이 올라올 때 알림이 간다
      await thread.members
        .add(userId)
        .catch((e: unknown) =>
          logger.warn(`포럼 글에 사용자를 못 넣음: ${errorMessage(e)}`),
        );
      const post = new DiscordTalkChannel(thread, userId, (p) =>
        thread.send(p),
      );
      for (const chunk of rest) await post.send(chunk);
      if (!found)
        await post.send(
          `⚠️ 포럼에 "${tag}" 태그가 없어서 태그 없이 올렸어. 태그 이름을 바꿨으면 알려줘.`,
        );
      return post;
    } catch (e) {
      logger.warn(`${topic} 포럼에 글을 못 엶: ${errorMessage(e)}`);
      return null;
    }
  };
}

/** 주제 포럼의 글이나 댓글이면 어느 글인지. 아니면 undefined */
export function boardPost(
  message: Message,
  ids: TopicChannelIds,
): IncomingMessage['post'] {
  const place = message.channel;
  if (!place.isThread() || place.parent?.type !== ChannelType.GuildForum)
    return undefined;
  const topic = TOPICS.find((t) => ids[t] === place.parentId);
  // 포럼 글의 첫 메시지는 글과 id 가 같다
  if (!topic) return undefined;
  const { availableTags } = place.parent;
  const tags = availableTags
    .filter((t) => place.appliedTags.includes(t.id))
    .map((t) => t.name);
  return { topic, title: place.name, tags, isNew: message.id === place.id };
}

/**
 * 봇이 꺼져 있는 동안 달린 댓글. 글마다 봇의 마지막 말 뒤에 온 사람 메시지를 돌려준다.
 * 보관된 글도 불러와 둔다: discord.js 는 모르는 스레드의 메시지를 버린다.
 */
export async function missedComments(
  client: Client,
  ids: TopicChannelIds,
  isText: (m: Message) => boolean,
): Promise<Message[][]> {
  const missed: Message[][] = [];
  for (const topic of TOPICS) {
    const id = ids[topic];
    const forum = id ? await client.channels.fetch(id).catch(() => null) : null;
    if (forum?.type !== ChannelType.GuildForum) continue;
    await forum.threads.fetchArchived();
    const { threads } = await forum.threads.fetchActive();
    for (const thread of threads.values()) {
      if (thread.flags.has(ChannelFlags.Pinned)) continue; // 고정 글은 안내문
      const recent = [
        ...(await thread.messages.fetch({ limit: 50 })).values(),
      ].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
      const last = recent.findLastIndex((m) => m.author.bot);
      const texts = recent.slice(last + 1).filter(isText);
      if (texts.length) missed.push(texts);
    }
  }
  return missed;
}
