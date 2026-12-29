import type { Channel } from '../channel/channel.types';
import type { BoardPost } from '../agent/agent.types';
import type { TopicKey } from '../router/router.types';

/**
 * 코어와 화면(Discord, 나중에 웹 대시보드) 사이의 약속.
 * 코어는 이 파일의 모양만 안다. 화면을 하나 붙이려면 어댑터가 두 가지를 하면 된다:
 *  1) 들어온 글을 IncomingMessage 로 바꿔 InboxService.receive() 에 넘긴다
 *  2) 연결이 끝나면 Outlet 을 OutletHub.register() 로 등록한다
 * 예: src/infra/discord (discord-incoming.ts, discord.outlet.ts)
 */

/** 사람이 보낸 글 하나 */
export interface IncomingMessage {
  /** 쓴 사람. 같은 사람이면 어느 화면에서든 같은 값이어야 이어서 정리하기 등이 된다 (지금은 Discord 사용자 ID) */
  userId: string;
  text: string;
  /** 자연어 입력창(#메인)인가. true 면 라우터가 의도를 나누고, 대화 기억을 모든 화면과 함께 쓴다 */
  isMain: boolean;
  /** 글이 올라온 자리로 돌아가는 링크 */
  url: string;
  /** 그 자리에서 답하고 되묻기. reply.id 는 화면끼리 겹치지 않아야 한다 */
  reply: Channel;
  /** 게시판(포럼) 글이나 그 댓글이면. topic 은 어느 게시판인지 */
  post?: BoardPost & { topic: TopicKey };
  /** 요청을 주제별 자리로 옮겨 진행한다. 그 자리가 없거나 여기와 같으면 null */
  openTopic(topic: TopicKey): Promise<TopicChannel | null>;
}

/** 주제별 자리에서 이어 가는 대화 */
export interface TopicChannel extends Channel {
  /** 화면에 보여줄 자리 이름 (Discord 는 <#채널ID>) */
  readonly label: string;
  /** 여기 처음 올린 글의 링크 */
  readonly firstUrl: string | undefined;
}

/** 사람이 부르지 않은 결과(스케줄·이벤트·오류)를 내보내는 출구 */
export interface Outlet {
  /** 로그용 이름 ('discord') */
  readonly id: string;
  /** topic 자리로 보내는 단방향 채널. 자리가 없으면 화면이 알아서 대신할 곳을 고른다 */
  push(topic: TopicKey | null): Channel;
  /** 오류·경고 자리에 한 줄. 그런 자리가 없으면 아무것도 안 한다 */
  alert(text: string): Promise<void>;
}
