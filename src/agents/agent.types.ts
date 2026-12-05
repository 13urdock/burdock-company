export type ConfirmResult = 'yes' | 'no' | 'timeout';

// 에이전트가 실행될 때 전달되는 컨텍스트 정보
export interface AgentContext {
  userId: string; 
  send(text: string): Promise<void>; // 네트워크라 비동기, 리턴값이 없어서 void
  askYesNo(question: string): Promise<ConfirmResult>; // yes/no/timeout
}

// 에이전트 인터페이스 정의
export interface Agent {
  readonly trigger: string; // 에이전트 호출어는 한 번 정하면 안바뀐다는 뜻의 readonly
  run(ctx: AgentContext): Promise<void>;
}