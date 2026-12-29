import type { TopicKey } from '../router/router.types';

/** 되묻기 명세. 채널이 각자의 UI로 구현한다. */
export type AskSpec =
  | { type: 'yesno'; question: string; timeoutMs?: number }
  | { type: 'choice'; question: string; options: string[]; timeoutMs?: number }
  | { type: 'text'; question: string; timeoutMs?: number };

export type AskResult =
  | { status: 'answered'; value: string } // yesno 는 'yes' | 'no'
  | { status: 'timeout' }
  | { status: 'unsupported' }; // oneway 채널

/** 출력 채널. oneway 채널의 ask 는 항상 'unsupported' 를 반환한다. */
export interface Channel {
  readonly kind: 'interactive' | 'oneway';
  /** 실제로 대화가 오가는 자리의 id (없으면 ''). 진행 중 대화 판별용 */
  readonly id: string;
  send(text: string): Promise<void>;
  ask(spec: AskSpec): Promise<AskResult>;
  /** 글마다 댓글 자리가 따로 있는 게시판(Discord 포럼)에 새 글을 연다. 게시판이 없거나 못 열면 null */
  openPost?(
    topic: TopicKey,
    /** tag: 게시판에 만들어 둔 태그 이름 */
    post: { title: string; text: string; tag: string },
  ): Promise<PostChannel | null>;
  /** 여기가 게시판 글이면 제목을 바꾼다. 화면이 늦게 바꿔도 기다리지 않는다 */
  rename?(title: string): void;
}

/** 게시판의 글 하나. id 로 댓글(IncomingMessage.post)과 이어진다 */
export interface PostChannel extends Channel {
  /** 화면에 보여줄 자리 이름 (Discord 는 <#채널ID>) */
  readonly label: string;
}
