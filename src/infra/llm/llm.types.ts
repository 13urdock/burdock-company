import type Anthropic from '@anthropic-ai/sdk';

/** 다시 보내도 답을 못 받는다. 질문을 바꿔 다시 물을 일이 아니므로 부르는 쪽도 그만둔다 */
export class LlmConnectionError extends Error {}

/** API 와 구독이 함께 돌려줄 수 있는 답의 모양 */
export interface LlmReply {
  content: Anthropic.Messages.ContentBlock[];
  stop_reason: string | null;
  usage: {
    input_tokens: number;
    output_tokens: number;
    server_tool_use: { web_search_requests: number } | null;
  };
}
