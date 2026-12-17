/**
 * 이벤트 비서의 공통 타입. "무언가 바뀌었다"를 어디서 알아냈든(감시자 폴링 / 웹훅) 같은 모양으로 만든다.
 * 그래서 봇은 출처를 모르고 topic 만 구독한다 ({ kind: 'event', topic }).
 */
export interface AgentEvent<P = unknown> {
  /** 구독 키. 'crypto.price' 처럼 출처.종류 */
  topic: string;
  /** 같은 변화를 두 번 알리지 않기 위한 키. 'BTC:rsi>70:2026-12-17' 처럼 "무엇이 언제" 를 담는다 */
  key: string;
  payload: P;
  /** 누가 알아냈나 (감시자 id / 'webhook:github') — 로그·학습 채널용 */
  source: string;
  at: Date;
}

/** 이벤트 트리거로 실행될 때 봇이 받는 입력 */
export interface EventInput<P = unknown> {
  args: '';
  event: AgentEvent<P>;
}

/** 감시자가 쓰는 작은 저장소. 재시작해도 "마지막으로 본 값" 을 기억해야 변화를 알 수 있다 */
export interface WatcherStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
}

export interface WatcherContext {
  store: WatcherStore;
  now(): Date;
  log(msg: string): void;
}

/** 이벤트 초안: 감시자가 만들고, 실행기가 source·at 을 채운다 */
export type EventDraft<P = unknown> = Omit<AgentEvent<P>, 'source' | 'at'>;

/**
 * 감시자 = 폴링 방식 이벤트 출처. intervalMs 마다 poll() 을 불러 "지난번과 달라진 것" 만 돌려준다.
 * 비교 기준(마지막 값)은 ctx.store 에 저장한다. 변화가 없으면 [] 를 돌려준다.
 */
export interface Watcher {
  readonly id: string;
  readonly intervalMs: number;
  /** 켜져 있지 않으면(API 키 없음 등) 이유 문자열. 실행기는 건너뛰고 로그만 남긴다 */
  disabledReason?(): string | null;
  poll(ctx: WatcherContext): Promise<EventDraft[]>;
}
