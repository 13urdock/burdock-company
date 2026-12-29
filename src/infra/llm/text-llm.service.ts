import { Injectable, Logger } from '@nestjs/common';
import { settings } from '../../config/settings';
import { asArray, errorMessage, isRecord, toText } from '../../shared/unknown';
import { LlmService } from './llm.service';

type Call = (system: string, user: string, max: number) => Promise<string>;

/**
 * 글 한 덩어리를 받는 호출. Claude 가 실패하면 .env 의 LLM_PROVIDERS 순서대로 다음 회사에 묻는다.
 * 블로그처럼 공개할 글에만 쓴다. 회고·대화 같은 개인 기록은 다른 회사로 보내지 않게 LlmService 를 쓴다.
 * 잘린 응답은 성공으로 보지 않는다.
 */
@Injectable()
export class TextLlm {
  private readonly logger = new Logger('TextLlm');

  constructor(private readonly llm: LlmService) {}

  async complete(system: string, user: string, max: number): Promise<string> {
    let last: unknown = new Error('LLM_PROVIDERS 에 쓸 수 있는 공급자가 없음');
    for (const name of settings.llm.textProviders) {
      const call = this.provider(name);
      if (!call) continue;
      try {
        return await call(system, user, max);
      } catch (e) {
        last = e;
        this.logger.warn(`${name} 실패: ${errorMessage(e).slice(0, 200)}`);
      }
    }
    throw last;
  }

  private provider(name: string): Call | null {
    if (name === 'anthropic')
      return (s, u, m) => this.llm.completeWhole(s, u, m);
    const p = settings.llm.compatible[name];
    if (!p) this.logger.warn(`LLM_PROVIDERS 의 "${name}" 은 모르는 이름`);
    if (!p?.apiKey || !p.baseUrl || !p.model) return null;
    const { apiKey, baseUrl, model } = p;
    return (s, u, m) => openAiCompatible({ apiKey, baseUrl, model }, s, u, m);
  }
}

/** OpenAI 호환 REST (OpenAI·Gemini·Qwen·Kimi·OpenRouter). 회사마다 SDK 를 설치하지 않으려고 하나로 처리한다 */
async function openAiCompatible(
  p: { apiKey: string; baseUrl: string; model: string },
  system: string,
  user: string,
  max: number,
): Promise<string> {
  const r = await fetch(`${p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${p.apiKey}`,
    },
    body: JSON.stringify({
      model: p.model,
      max_tokens: max,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(settings.llm.compatibleTimeoutMs),
  });
  if (!r.ok)
    throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const body: unknown = await r.json();
  const choice = asArray(isRecord(body) ? body.choices : null).find(isRecord);
  if (choice?.finish_reason === 'length')
    throw new Error(`응답이 ${max} 토큰에서 잘림`);
  const text = isRecord(choice?.message) ? toText(choice.message.content) : '';
  if (!text) throw new Error('응답이 비어 있음');
  return text;
}
