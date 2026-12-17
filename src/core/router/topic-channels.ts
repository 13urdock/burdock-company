import { TopicKey } from './router.types';

/** 주제 채널 → .env 키. 채널 ID 는 코드에 넣지 않는다. */
const ENV_KEYS: Record<TopicKey, string> = {
  main: 'DISCORD_CHANNEL_MAIN',
  reflection: 'DISCORD_CHANNEL_REFLECTION',
  dev: 'DISCORD_CHANNEL_DEV',
  research: 'DISCORD_CHANNEL_RESEARCH',
  alert: 'DISCORD_CHANNEL_ALERT',
  study: 'DISCORD_CHANNEL_STUDY',
  crypto: 'DISCORD_CHANNEL_CRYPTO',
  notify: 'DISCORD_CHANNEL_NOTIFY',
};

export type TopicChannelIds = Partial<Record<TopicKey, string>>;

export function loadTopicChannelIds(
  env: NodeJS.ProcessEnv = process.env,
): TopicChannelIds {
  const ids: TopicChannelIds = {};
  for (const [topic, key] of Object.entries(ENV_KEYS) as [TopicKey, string][]) {
    const v = env[key]?.trim();
    if (v) ids[topic] = v;
  }
  return ids;
}

/** 부팅 로그용: 어떤 키가 비었는지만 (ID 값은 찍지 않음) */
export function describeTopicChannels(ids: TopicChannelIds): string {
  return (Object.keys(ENV_KEYS) as TopicKey[])
    .map((t) => `${t}=${ids[t] ? 'ok' : '없음'}`)
    .join(', ');
}
