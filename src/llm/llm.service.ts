import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';

/**
 * LLM 래퍼. 지금은 Claude 하나만.
 * 나중에 qwen/kimi 를 붙일 때, 이 서비스에 tier('cheap'|'smart') 분기를 추가해
 * 라우터로 확장하면 됨. 호출하는 쪽(ReflectionService 등)은 안 바뀜.
 */
@Injectable()
export class LlmService {
  private client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  // 모델은 .env 의 CLAUDE_MODEL 로 바꿀 수 있음. 기본은 sonnet(정리 작업엔 충분·저렴).
  // 더 높은 품질이 필요하면 'claude-opus-5' 로.
  private model = process.env.CLAUDE_MODEL ?? 'claude-sonnet-5';

  async complete(system: string, user: string, maxTokens = 2000): Promise<string> {
    const msg = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    });
    // msg.content 는 여러 조각으로 나뉘어 올 수 있음. 첫 번째 조각만 반환.
    // 왜 첫번째 조각만?
    // 1. 지금은 Claude만 쓰고, Claude는 한 번에 하나의 응답만 반환함.
    // 2. 나중에 다른 LLM을 붙일 때, 여러 조각으로 나오는 경우가 있을 수 있음.
    //    그때는 이 부분을 바꿔서 모든 조각을 합쳐서 반환하도록 하면 됨.
    // 나중에 return 타입은 string[] 로 바꿔야 할 수도 있음.
    const first = msg.content[0];
    return first && first.type === 'text' ? first.text : '';
  }
}
