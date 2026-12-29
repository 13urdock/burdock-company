import { settings } from '../../config/settings';
import { TOPICS, TopicKey } from '../../core/router/router.types';

export type TopicChannelIds = Partial<Record<TopicKey, string>>;

/** 주제 채널 ID (settings.discord.channels). 비어 있는 채널은 빠진다 */
export function loadTopicChannelIds(): TopicChannelIds {
  const channels: Record<TopicKey, string | undefined> =
    settings.discord.channels;
  const ids: TopicChannelIds = {};
  for (const topic of TOPICS) {
    const id = channels[topic];
    if (id) ids[topic] = id;
  }
  return ids;
}

/** 부팅 로그용: 어떤 키가 비었는지만 (ID 값은 찍지 않음) */
export function describeTopicChannels(ids: TopicChannelIds): string {
  return TOPICS.map((t) => `${t}=${ids[t] ? 'ok' : '없음'}`).join(', ');
}
