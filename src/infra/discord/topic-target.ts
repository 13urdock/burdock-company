import type { Agent } from '../../core/agent/agent.types';
import { isTopicKey, TopicKey } from '../../core/router/router.types';
import { settings } from '../../config/settings';

/** 봇의 route.topic 채널 → 없으면 #알림 → 없으면 기본 채널. 사람 없이 도는 실행(스케줄·이벤트)의 결과가 갈 곳 */
export function pushChannelIdFor(
  agent: Agent<any, any> | null,
  topicIds: Partial<Record<TopicKey, string>>,
): string {
  const topic = agent?.route?.topic ?? agent?.outputTopic;
  return (
    (topic && isTopicKey(topic) ? topicIds[topic] : undefined) ??
    topicIds.alert ??
    settings.discord.defaultChannel ??
    ''
  );
}
