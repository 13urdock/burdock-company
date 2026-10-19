/**
 * LLM 공급자 추상화 (블로그 스크립트 전용, NestJS 밖에서 standalone 으로 동작)
 *
 * 호출하는 쪽은 `createLlm()` 이 돌려주는 LlmProvider.complete() 만 쓴다.
 * 어떤 API 를 쓸지는 .env 로만 결정 → 리밋 걸리면 순서만 바꾸거나 다음 공급자로 자동 전환.
 *
 *   LLM_PROVIDERS=anthropic,openai      # 왼쪽부터 시도, 실패(429·5xx 등)하면 다음 것으로
 *
 *   anthropic : ANTHROPIC_API_KEY, CLAUDE_MODEL(기본 claude-sonnet-5-5)
 *   openai    : OPENAI_API_KEY,    OPENAI_MODEL(기본 gpt-4o-mini)
 *   gemini    : GEMINI_API_KEY,    GEMINI_MODEL(기본 gemini-2.5-flash)   ※ OpenAI 호환 엔드포인트 사용
 *   custom    : CUSTOM_LLM_BASE_URL, CUSTOM_LLM_API_KEY, CUSTOM_LLM_MODEL  (Qwen·Kimi·OpenRouter 등 OpenAI 호환 API)
 *
 * 새 공급자 추가 = LlmProvider 구현 클래스 하나 + buildProvider() 에 case 하나.
 */
import Anthropic from '@anthropic-ai/sdk';

export interface LlmRequest {
  system?: string;
  prompt: string;
  maxTokens?: number;
}

export interface LlmProvider {
  readonly name: string;
  complete(req: LlmRequest): Promise<string>;
}

// ───────────── Anthropic (공식 SDK) ─────────────
class AnthropicProvider implements LlmProvider {
  readonly name: string;
  private client: Anthropic;
  constructor(apiKey: string, private model: string) {
    this.client = new Anthropic({ apiKey });
    this.name = `anthropic:${model}`;
  }
  async complete({ system, prompt, maxTokens = 4000 }: LlmRequest): Promise<string> {
    const msg = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: prompt }],
    });
    // 응답이 여러 text 조각으로 올 수 있으므로 전부 합친다
    return msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
  }
}

// ───────────── OpenAI 호환 (OpenAI·Gemini·Qwen·Kimi·OpenRouter 등) ─────────────
// 공급자마다 SDK 를 설치하지 않으려고 OpenAI 호환 REST 하나로 처리한다.
// 특정 공급자를 오래 쓸 거라면 그 공급자 SDK 로 클래스를 하나 더 만드는 게 낫다.
class OpenAICompatProvider implements LlmProvider {
  readonly name: string;
  constructor(label: string, private baseUrl: string, private apiKey: string, private model: string) {
    this.name = `${label}:${model}`;
  }
  async complete({ system, prompt, maxTokens = 4000 }: LlmRequest): Promise<string> {
    const r = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model: this.model,
        max_tokens: maxTokens,
        messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
      }),
    });
    if (!r.ok) {
      const err: any = new Error(`${this.name} HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
      err.status = r.status;
      throw err;
    }
    const j: any = await r.json();
    return j.choices?.[0]?.message?.content ?? '';
  }
}

// ───────────── 순서대로 시도하는 체인 ─────────────
class ChainProvider implements LlmProvider {
  readonly name: string;
  constructor(private providers: LlmProvider[]) {
    this.name = providers.map((p) => p.name).join(' → ');
  }
  async complete(req: LlmRequest): Promise<string> {
    let lastErr: any;
    for (const p of this.providers) {
      try {
        return await p.complete(req);
      } catch (e: any) {
        lastErr = e;
        const status = e?.status ?? e?.response?.status;
        console.log(`  [LLM] ${p.name} 실패(${status ?? 'no-status'}): ${String(e?.message ?? e).slice(0, 160)}`);
        // 인증 오류(401/403)도 다음 공급자로 넘긴다 — 키 하나 만료돼도 작업은 계속
      }
    }
    throw lastErr ?? new Error('사용 가능한 LLM 공급자가 없음');
  }
}

function buildProvider(name: string): LlmProvider | null {
  const env = process.env;
  switch (name.trim().toLowerCase()) {
    case 'anthropic':
    case 'claude':
      return env.ANTHROPIC_API_KEY
        ? new AnthropicProvider(env.ANTHROPIC_API_KEY, env.CLAUDE_MODEL || 'claude-sonnet-5-5')
        : null;
    case 'openai':
      return env.OPENAI_API_KEY
        ? new OpenAICompatProvider('openai', env.OPENAI_BASE_URL || 'https://api.openai.com/v1', env.OPENAI_API_KEY, env.OPENAI_MODEL || 'gpt-4o-mini')
        : null;
    case 'gemini':
      return env.GEMINI_API_KEY
        ? new OpenAICompatProvider('gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', env.GEMINI_API_KEY, env.GEMINI_MODEL || 'gemini-2.5-flash')
        : null;
    case 'custom':
      return env.CUSTOM_LLM_BASE_URL && env.CUSTOM_LLM_API_KEY && env.CUSTOM_LLM_MODEL
        ? new OpenAICompatProvider('custom', env.CUSTOM_LLM_BASE_URL, env.CUSTOM_LLM_API_KEY, env.CUSTOM_LLM_MODEL)
        : null;
    default:
      console.log(`  [LLM] 알 수 없는 공급자 이름: ${name}`);
      return null;
  }
}

/** .env 기준으로 LLM 을 만든다. 키가 하나도 없으면 null (호출 측이 AI 없는 대체 경로로 진행). */
export function createLlm(): LlmProvider | null {
  const order = (process.env.LLM_PROVIDERS || 'anthropic,openai,gemini,custom').split(',');
  const providers = order.map(buildProvider).filter((p): p is LlmProvider => !!p);
  if (!providers.length) return null;
  return providers.length === 1 ? providers[0] : new ChainProvider(providers);
}

/** ```lang ... ``` 블록이 있으면 그 안만, 없으면 전체를 돌려준다. */
export function extractCodeBlock(text: string, lang?: string): string {
  const re = lang ? new RegExp('```' + lang + '\\s*\\n([\\s\\S]*?)```', 'i') : /```[a-z]*\s*\n([\s\S]*?)```/i;
  const m = text.match(re);
  return (m ? m[1] : text).trim();
}
