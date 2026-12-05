import type { Channel } from '../channel/channel.types';
import type { Day } from '../time/day-boundary';

export type { Channel, AskSpec, AskResult } from '../channel/channel.types';

/** 봇을 깨우는 방법. 봇이 자기 파일에서 선언하고, Registry가 라우팅한다. */
export type Trigger =
  | { kind: 'command'; name: string; argHint?: string }
  | { kind: 'schedule'; cron: string; label?: string }
  | { kind: 'event'; topic: string }
  | { kind: 'http'; method: 'GET' | 'POST'; path: string };

export type ScheduleTrigger = Extract<Trigger, { kind: 'schedule' }>;

/** 봇이 실행 환경에 요구하는 능력. Runner가 실행 전에 검증한다. */
export type Capability = 'interactive' | 'longRunning' | 'llm';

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
  run(ctx: AgentContext<I>): Promise<AgentResult<O>>;
}

/** command 트리거로 실행될 때의 입력 */
export interface CommandInput {
  args: string;
}
