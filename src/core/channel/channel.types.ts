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
  /** 실제로 대화가 오가는 Discord 채널 id (없으면 ''). 진행 중 대화 판별용 */
  readonly id: string;
  send(text: string): Promise<void>;
  ask(spec: AskSpec): Promise<AskResult>;
}
