import type { Channel } from '../channel/channel.types';
import type { Day } from '../time/day-boundary';

export type { Channel, AskSpec, AskResult } from '../channel/channel.types';

/** 봇을 깨우는 방법. 봇이 자기 파일에서 선언하고, Registry가 라우팅한다. */
export type Trigger =
  /** sub 가 있으면 하위 명령: '!회고 @조회 지난주' = name '!회고' + sub '조회' + args '지난주' */
  | { kind: 'command'; name: string; sub?: string; argHint?: string }
  | { kind: 'schedule'; cron: string; label?: string }
  | { kind: 'event'; topic: string }
  /** topic 게시판(포럼)의 새 글과 댓글. 입력은 PostInput */
  | { kind: 'post'; topic: string }
  | { kind: 'http'; method: 'GET' | 'POST'; path: string };

/** 하위 명령 앞에 붙는 기호. '!회고 @조회' */
export const SUB_PREFIX = '@';

export type ScheduleTrigger = Extract<Trigger, { kind: 'schedule' }>;

/** 봇이 실행 환경에 요구하는 능력. Runner가 실행 전에 검증한다. */
export type Capability = 'interactive' | 'longRunning' | 'llm';

/**
 * 스킬 선언 — 이 봇을 #메인 자연어 요청으로도 부를 수 있게 한다.
 * 라우터는 등록된 봇들의 route 를 모아 의도 목록·분류 프롬프트를 만든다 (= 스킬 레지스트리).
 * 그래서 봇을 추가해도 라우터 파일은 고치지 않는다.
 */
export interface AgentRoute {
  /** 분류기가 고를 의도 이름. 영어 kebab-case ('reflection-lookup'). 봇끼리 겹치면 부팅 실패 */
  intent: string;
  /** 결과를 올릴 주제 채널 키 (router.types 의 TopicKey: reflection | dev | research ...) */
  topic: string;
  /** 이 봇이 할 수 있는 일 / 못 하는 일. 분류 프롬프트와 대화 봇의 "할 수 있는 일" 목록에 그대로 들어간다 */
  capability: string;
}

/** 봇 실행 결과. void 대신 이것을 반환한다. */
export interface AgentResult<T = unknown> {
  ok: boolean;
  /** 한 줄 요약. 실행 로그와 학습도우미봇(F유형)이 읽는 값. */
  summary: string;
  data?: T;
  /** 외부에 생성한 것들 (Notion page id 등) */
  artifacts?: { kind: string; ref: string }[];
  error?: string;
}

export interface AgentContext<I = unknown> {
  userId: string;
  /** 트리거가 전달한 입력.
   *  command → { args } / schedule → { slot } / event → payload */
  input: I;
  channel: Channel;
  /** 5AM 경계가 적용된 '오늘' */
  day: Day;
  now(): Date;
  log(msg: string): void;
}

export interface Agent<I = unknown, O = unknown> {
  readonly id: string; // 'reflection' — 로그·상태 저장 키. 바뀌면 안 됨
  readonly name: string; // 사람이 읽는 이름
  readonly triggers: Trigger[];
  readonly needs?: Capability[];
  /** 있으면 #메인 자연어 요청으로도 실행된다. 없으면 명령어·스케줄로만 */
  readonly route?: AgentRoute;
  /** true 면 진행 중·최근 작업 목록에 안 넣는다 (대화 답변처럼 작업이 아닌 것) */
  readonly unlisted?: boolean;
  /** route 없이 사람 없이 도는 봇(이벤트·스케줄 전용)의 결과 채널 키. route.topic 이 있으면 그걸 쓴다 */
  readonly outputTopic?: string;
  run(ctx: AgentContext<I>): Promise<AgentResult<O>>;
}

/** command 트리거로 실행될 때의 입력 */
export interface CommandInput {
  args: string;
  /** #메인 자연어로 불렸을 때의 원문 ("지난주 회고 보여줘"). 명령어로 불렸으면 없음 */
  text?: string;
}

/** post 트리거로 실행될 때의 입력 */
export interface PostInput {
  text: string;
  post: BoardPost;
}

/** 게시판 글 하나. 실행할 때의 channel 이 그 글이고, channel.id 가 글의 id 다 */
export interface BoardPost {
  title: string;
  /** 글에 붙은 태그 이름들 */
  tags: string[];
  /** 사람이 글을 새로 열었다 (false 면 있던 글의 댓글) */
  isNew: boolean;
}
