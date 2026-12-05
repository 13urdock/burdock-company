import { Injectable } from '@nestjs/common';

/**
 * 지금 어떤 봇이 (사용자, 채널) 에서 대답을 기다리는 중인지 기억한다 (메모리, 재시작하면 사라짐).
 * Gateway 가 이걸 보고, 대기 중에 들어온 글을 메모가 아니라 "그 봇과의 대화"로 저장한다 (F-3).
 */
@Injectable()
export class ActiveConversationService {
  private readonly active = new Map<string, string>(); // key → agentId

  begin(userId: string, channelId: string, agentId: string): void {
    if (channelId) this.active.set(this.key(userId, channelId), agentId);
  }

  /** agentId 가 다르면 지우지 않는다 (다른 봇이 이어받은 경우 보호) */
  end(userId: string, channelId: string, agentId: string): void {
    const k = this.key(userId, channelId);
    if (this.active.get(k) === agentId) this.active.delete(k);
  }

  get(userId: string, channelId: string): string | undefined {
    return this.active.get(this.key(userId, channelId));
  }

  private key(userId: string, channelId: string) {
    return `${userId}:${channelId}`;
  }
}
