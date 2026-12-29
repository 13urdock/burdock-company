import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type Anthropic from '@anthropic-ai/sdk';
import { settings } from '../../config/settings';
import { runProcess } from '../../shared/process/run-process';
import { asArray, isRecord, toText } from '../../shared/unknown';
import { buildCiteUrlPrompt } from './claude-cli.prompt';
import { parseJsonLoose } from './json-parse';
import { LlmConnectionError, type LlmReply } from './llm.types';

type Params = Anthropic.Messages.MessageCreateParamsNonStreaming;
type Json = Record<string, unknown>;
interface Page {
  url: string;
  title: string;
}

/** 구독 로그인일 때 claude 가 알려주는 값. 다른 값이면 API 키로 과금된다는 뜻이라 멈춘다 */
const PLAN_KEY_SOURCES = ['none', 'oauth'];

/**
 * 요청 하나를 `claude -p` 로 보낸다 = 이 PC 에 로그인된 구독 한도에서 쓴다. API 와 같은 모양으로 돌려준다.
 * - 도구는 없다. web_search 를 요청했을 때만 WebSearch 하나를 준다 (개인 기록과 웹 글을 다루므로)
 * - 빈 폴더에서 돌리고 --restricted --safe-mode 로 개인 설정·훅·CLAUDE.md·MCP 를 읽지 않는다
 * - max_tokens 는 넘길 수 없다. 답 길이는 프롬프트로만 정해진다
 */
export async function sendByCli(params: Params): Promise<LlmReply> {
  const search = params.tools?.find((t) => t.name === 'web_search');
  const maxSearches =
    search && 'max_uses' in search ? (search.max_uses ?? 5) : 5;
  const tool = search ? 'WebSearch' : '';
  const system =
    systemText(params.system) + (search ? buildCiteUrlPrompt(maxSearches) : '');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'burdock-llm-'));
  try {
    // 여러 줄 한글을 명령줄 인자로 넘기면 Windows 에서 깨진다 → 파일로
    const systemFile = path.join(dir, 'system.txt');
    fs.writeFileSync(systemFile, system, { mode: 0o600 });
    const r = await runProcess({
      bin: settings.coding.claudeBin,
      args: [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--model',
        params.model,
        '--restricted',
        '--safe-mode',
        '--strict-mcp-config',
        '--no-session-persistence',
        '--permission-mode',
        'dontAsk',
        '--tools',
        tool,
        ...(tool ? ['--allowedTools', tool] : []),
        '--system-prompt-file',
        systemFile,
      ],
      cwd: dir,
      timeoutMs: settings.llm.requestTimeoutMs,
      stdin: transcript(params.messages),
      shellOnWindows: true,
      stopWhen: (out) => wrongBilling(events(out)) !== null,
    });

    const all = events(r.stdout);
    const billing = wrongBilling(all);
    if (billing)
      throw new LlmConnectionError(
        `구독 로그인이 아니라 API 키(${billing})로 과금될 상태라서 멈췄어. 터미널에서 claude 를 켜고 /login 에서 구독 계정을 골라줘`,
      );
    if (r.spawnError)
      throw new LlmConnectionError(
        `claude 를 실행하지 못했어 (CLAUDE_CODE_BIN 확인): ${r.spawnError}`,
      );
    if (r.timedOut)
      throw new LlmConnectionError(
        `구독 요청이 ${settings.llm.requestTimeoutMs / 60_000}분 안에 안 끝남`,
      );
    const result = all.filter((e) => e.type === 'result').pop();
    if (!result || result.is_error || result.subtype !== 'success')
      throw new LlmConnectionError(
        `구독으로 답을 못 받음: ${(toText(result?.result) || toText(result?.subtype) || r.stderr.trim() || r.stdout.trim()).slice(-300)}`,
      );

    const usage = isRecord(result.usage) ? result.usage : {};
    const found = searched(all);
    return {
      content: cited(toText(result.result), found.pages),
      stop_reason: toText(result.stop_reason) || null,
      usage: {
        input_tokens: Number(usage.input_tokens ?? 0),
        output_tokens: Number(usage.output_tokens ?? 0),
        server_tool_use: { web_search_requests: found.count },
      },
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** 한 줄에 JSON 하나. 아직 덜 온 마지막 줄은 건너뛴다 */
function events(out: string): Json[] {
  return out.split('\n').flatMap((line) => {
    if (!line.startsWith('{')) return [];
    try {
      const v = parseJsonLoose(line);
      return isRecord(v) ? [v] : [];
    } catch {
      return [];
    }
  });
}

function wrongBilling(all: Json[]): string | null {
  const init = all.find((e) => e.type === 'system' && e.subtype === 'init');
  if (!init) return null;
  const source = toText(init.apiKeySource) || '알 수 없음';
  return PLAN_KEY_SOURCES.includes(source) ? null : source;
}

function systemText(system: Params['system']): string {
  if (!system) return '';
  return typeof system === 'string'
    ? system
    : system.map((b) => b.text).join('\n\n');
}

/** claude -p 는 말 하나만 받는다. 이어지는 대화는 글로 옮겨 넣는다 */
function transcript(messages: Params['messages']): string {
  const text = (m: Params['messages'][number]) =>
    typeof m.content === 'string'
      ? m.content
      : m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  if (messages.length === 1) return text(messages[0]);
  const last = messages[messages.length - 1];
  const before = messages
    .slice(0, -1)
    .map((m) => `${m.role === 'user' ? '사용자' : '너'}: ${text(m)}`)
    .join('\n\n');
  return `<앞의_대화>\n${before}\n</앞의_대화>\n\n<이번_메시지>\n${text(last)}\n</이번_메시지>\n\n이번_메시지에 이어서 답한다. 답만 쓴다.`;
}

/** 검색 결과로 실제로 받은 주소들. 모델이 쓴 글이 아니라 도구 출력에서만 모은다 */
function searched(all: Json[]): { count: number; pages: Map<string, Page> } {
  const blocks = (type: string) =>
    all
      .filter((e) => e.type === type && isRecord(e.message))
      .flatMap((e) => asArray((e.message as Json).content))
      .filter(isRecord);
  const calls = new Set(
    blocks('assistant')
      .filter((b) => b.type === 'tool_use' && b.name === 'WebSearch')
      .map((b) => b.id),
  );
  const pages = new Map<string, Page>();
  for (const b of blocks('user')) {
    if (b.type !== 'tool_result' || !calls.has(b.tool_use_id)) continue;
    const text =
      typeof b.content === 'string'
        ? b.content
        : asArray(b.content)
            .filter(isRecord)
            .map((c) => toText(c.text))
            .join('\n');
    for (const m of text.matchAll(/^Links: (\[.*\])\s*$/gm))
      for (const link of links(m[1])) pages.set(key(link.url), link);
  }
  return { count: calls.size, pages };
}

function links(json: string): Page[] {
  try {
    return asArray(parseJsonLoose(json))
      .filter(isRecord)
      .map((l) => ({ url: toText(l.url), title: toText(l.title) }))
      .filter((l) => l.url);
  } catch {
    return [];
  }
}

const key = (url: string) => url.replace(/\/$/, '');

/** [[주소]] 를 citation 으로 바꾼다. 검색 결과에 없던 주소는 버린다 */
function cited(text: string, pages: Map<string, Page>): LlmReply['content'] {
  const content: LlmReply['content'] = [];
  const mark = /((?:\s*\[\[https?:\/\/[^\s\]]+\]\])+)/;
  const parts = text.split(mark);
  for (let i = 0; i < parts.length; i += 2) {
    const urls = [...(parts[i + 1] ?? '').matchAll(/\[\[(.+?)\]\]/g)];
    const citations = urls
      .map((m) => pages.get(key(m[1])))
      .filter((p): p is Page => !!p)
      .map((p) => ({
        type: 'web_search_result_location' as const,
        url: p.url,
        title: p.title,
        cited_text: '',
        encrypted_index: '',
      }));
    if (parts[i])
      content.push({
        type: 'text',
        text: parts[i],
        citations: citations.length ? citations : null,
      });
  }
  return content;
}
