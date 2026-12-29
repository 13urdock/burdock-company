import { createServer, Server, ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import Anthropic from '@anthropic-ai/sdk';
import { Logger } from '@nestjs/common';
import { settings } from '../../config/settings';
import { describeSearch, extractResearch, webSearchTool } from './web-sources';
import { LlmConnectionError, LlmService } from './llm.service';

/** 진짜 SDK 를 가짜 서버에 붙인다. 요청마다 replies 를 하나씩 쓴다 */
type Reply = (res: ServerResponse) => void;
let server: Server;
let asked: { max_tokens: number; body: string }[];

const event = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const START =
  event('message_start', {
    message: {
      id: 'm',
      type: 'message',
      role: 'assistant',
      model: 'x',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 0 },
    },
  }) +
  event('content_block_start', {
    index: 0,
    content_block: { type: 'text', text: '' },
  });
const say =
  (text: string, stop = 'end_turn'): Reply =>
  (res) =>
    res.end(
      START +
        event('content_block_delta', {
          index: 0,
          delta: { type: 'text_delta', text },
        }) +
        event('content_block_stop', { index: 0 }) +
        event('message_delta', {
          delta: { stop_reason: stop, stop_sequence: null },
          usage: { output_tokens: 5 },
        }) +
        event('message_stop', {}),
    );
const drop: Reply = (res) => {
  res.write(START);
  setTimeout(() => res.destroy(), 20);
};
const hang: Reply = (res) => void res.write(START);

async function setup(replies: Reply[]): Promise<LlmService> {
  asked = [];
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      asked.push({
        max_tokens: Number(/"max_tokens":(\d+)/.exec(body)?.[1]),
        body,
      });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      (replies.length > 1 ? replies.shift()! : replies[0])(res);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const llm = new LlmService();
  const { port } = server.address() as AddressInfo;
  Object.assign(llm, {
    client: new Anthropic({
      apiKey: 'test',
      baseURL: `http://127.0.0.1:${port}`,
      maxRetries: 0,
    }),
  });
  Logger.overrideLogger(false);
  return llm;
}
afterEach(() => {
  jest.restoreAllMocks();
  server.closeAllConnections();
  server.close();
});

const asIs = (v: unknown) => v;

describe('LlmService', () => {
  it('JSON 이 한도에서 잘리면 한도를 늘려 다시 묻는다', async () => {
    const llm = await setup([say('{"a":', 'max_tokens'), say('{"a":1}')]);
    expect(await llm.completeJson('s', 'u', asIs, 0, 3000)).toEqual({ a: 1 });
    expect(asked.map((a) => a.max_tokens)).toEqual([3000, 12000]);
  });

  it('답을 받다가 끊기면 다시 보낸다', async () => {
    const llm = await setup([drop, say('ok')]);
    expect(await llm.complete('s', 'u')).toBe('ok');
    expect(asked).toHaveLength(2);
  });

  it('계속 끊기면 정한 횟수에서 그만두고 연결 문제라고 알린다', async () => {
    const llm = await setup([drop]);
    await expect(llm.completeJson('s', 'u', asIs, 3)).rejects.toBeInstanceOf(
      LlmConnectionError,
    );
    expect(asked).toHaveLength(1 + settings.llm.connectionRetries);
  });

  it('답이 멈춘 채로 있으면 제한 시간에 끊는다', async () => {
    jest.replaceProperty(settings.llm, 'requestTimeoutMs', 100);
    const llm = await setup([hang]);
    await expect(llm.complete('s', 'u')).rejects.toThrow('연결이 끊김');
    expect(asked).toHaveLength(1 + settings.llm.connectionRetries);
  });

  // 블록 모양은 공식 문서의 web search 응답 예시를 따른다
  const block = (index: number, content_block: object) =>
    event('content_block_start', { index, content_block }) +
    event('content_block_stop', { index });
  const search = (caller: object) =>
    START +
    event('content_block_stop', { index: 0 }) +
    block(1, {
      type: 'server_tool_use',
      id: 's1',
      name: 'web_search',
      input: {},
      caller,
    }) +
    block(2, {
      type: 'web_search_tool_result',
      tool_use_id: 's1',
      caller,
      content: [
        {
          type: 'web_search_result',
          url: 'https://bok.example/1',
          title: '한국은행',
          encrypted_content: 'x',
          page_age: null,
        },
      ],
    }) +
    event('content_block_start', {
      index: 3,
      content_block: { type: 'text', text: '', citations: [] },
    }) +
    event('content_block_delta', {
      index: 3,
      delta: { type: 'text_delta', text: '기준금리 인하' },
    });
  const end =
    event('content_block_stop', { index: 3 }) +
    event('message_delta', {
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: {
        output_tokens: 5,
        server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 },
      },
    }) +
    event('message_stop', {});
  const ask = async (llm: LlmService) => {
    const r = await llm.withServerTools('s', 'u', [webSearchTool(3)], 1000, 0);
    const ex = extractResearch(r.content);
    return { ex, line: describeSearch(ex, r.usage.searches, r.stopReason) };
  };

  it('검색은 모델이 직접 부르게 하고, 스트림으로 온 citation 을 출처로 읽는다', async () => {
    const llm = await setup([
      (res) =>
        res.end(
          search({ type: 'direct' }) +
            event('content_block_delta', {
              index: 3,
              delta: {
                type: 'citations_delta',
                citation: {
                  type: 'web_search_result_location',
                  url: 'https://bok.example/1',
                  title: '한국은행',
                  cited_text: '0.5%p',
                  encrypted_index: 'x',
                },
              },
            }) +
            end,
        ),
    ]);
    const { ex } = await ask(llm);
    expect(asked[0].body).toContain('"allowed_callers":["direct"]');
    expect(ex.summary).toBe('기준금리 인하[1]');
    expect(ex.sources).toMatchObject([{ url: 'https://bok.example/1' }]);
  });

  it('citation 없이 온 답은 몇 번 검색했고 몇 개를 봤는지 알려준다', async () => {
    const llm = await setup([
      (res) =>
        res.end(
          search({ type: 'code_execution_20260120', tool_id: 'c1' }) + end,
        ),
    ]);
    const { ex, line } = await ask(llm);
    expect(ex.sources).toEqual([]);
    expect(line).toBe(
      '검색 1회, 검색 결과 1개, 답에 인용된 출처 0개, 끝난 이유 end_turn',
    );
  });
});
