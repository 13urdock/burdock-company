import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { childEnv, settings } from '../../config/settings';
import { parseJsonLoose } from './json-parse';
import { LlmService } from './llm.service';
import { LlmConnectionError } from './llm.types';
import { extractResearch, webSearchTool } from './web-sources';

/** 가짜 claude 를 진짜 프로세스로 띄운다. 받은 것을 call.json 에 적고, out.jsonl 을 그대로 출력한다 */
const FAKE = `
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
fs.writeFileSync(path.join(__dirname, 'call.json'), JSON.stringify({
  args, stdin: fs.readFileSync(0, 'utf8'), env: process.env, files: fs.readdirSync('.'),
  system: fs.readFileSync(args[args.indexOf('--system-prompt-file') + 1], 'utf8'), cwd: process.cwd(),
}));
process.stdout.write(fs.readFileSync(path.join(__dirname, 'out.jsonl'), 'utf8'));
`;
interface Call {
  args: string[];
  stdin: string;
  env: Record<string, string>;
  files: string[];
  system: string;
  cwd: string;
}
const init = (apiKeySource = 'none') => ({
  type: 'system',
  subtype: 'init',
  apiKeySource,
});
const done = (result: string, more: object = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result,
  stop_reason: 'end_turn',
  usage: { input_tokens: 3, output_tokens: 5 },
  ...more,
});

let dir: string;
function setup(out: object[]) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-'));
  const win = process.platform === 'win32';
  const bin = path.join(dir, win ? 'claude.cmd' : 'claude');
  fs.writeFileSync(path.join(dir, 'claude.js'), FAKE);
  fs.writeFileSync(
    path.join(dir, 'out.jsonl'),
    out.map((o) => JSON.stringify(o) + '\n').join(''),
  );
  fs.writeFileSync(
    bin,
    win
      ? `@"${process.execPath}" "%~dp0claude.js" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${dir}/claude.js" "$@"\n`,
    { mode: 0o755 },
  );
  jest.replaceProperty(settings.coding, 'claudeBin', bin);
  jest.replaceProperty(settings.llm, 'billing', 'subscription');
  jest.replaceProperty(process, 'env', {
    ...childEnv(),
    ANTHROPIC_API_KEY: 'bot-key',
  });
  Logger.overrideLogger(false);
  const llm = new LlmService();
  // 구독이면 API 클라이언트는 어떤 경우에도 쓰이지 않아야 한다
  const api = jest.fn(() => {
    throw new Error('API 를 불렀음');
  });
  Object.assign(llm, { client: { messages: { stream: api, create: api } } });
  const call = () =>
    parseJsonLoose(
      fs.readFileSync(path.join(dir, 'call.json'), 'utf8'),
    ) as Call;
  return { llm, api, call };
}
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('구독으로 보내기', () => {
  it('도구 없이, 빈 폴더에서, 봇의 키 없이 부르고 끝나면 파일을 지운다', async () => {
    const t = setup([init(), done('{"a":1}')]);
    const system = '여러 줄\n"따옴표" %PATH% & 지시';
    expect(await t.llm.completeJson(system, '질문 "하나"', (v) => v)).toEqual({
      a: 1,
    });
    const c = t.call();
    expect(c.system).toBe(system);
    expect(c.stdin).toBe('질문 "하나"');
    expect(c.args[c.args.indexOf('--tools') + 1]).toBe('');
    expect(c.args).toEqual(
      expect.arrayContaining(['--restricted', '--safe-mode']),
    );
    expect(c.args).not.toContain('--allowedTools');
    expect(c.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(c.files).toEqual(['system.txt']);
    expect(fs.existsSync(c.cwd)).toBe(false);
  });

  it('이어지는 대화는 앞의 대화를 함께 보낸다', async () => {
    const t = setup([init(), done('응')]);
    const reply = await t.llm.chat(
      's',
      [
        { role: 'user', content: '사과 좋아해' },
        { role: 'assistant', content: '그렇구나' },
        { role: 'user', content: '내가 뭐 좋아한댔지?' },
      ],
      100,
    );
    expect(reply).toBe('응');
    expect(t.call().stdin).toContain('사용자: 사과 좋아해\n\n너: 그렇구나');
  });

  it.each([
    ['API 키로 과금될 상태', [init('ANTHROPIC_API_KEY'), done('답')], '/login'],
    [
      '한도가 끝남',
      [init(), done("You've hit your session limit", { is_error: true })],
      'session limit',
    ],
    ['답이 없음', [init()], '답을 못 받음'],
  ])('%s → 멈추고 API 로 넘어가지 않는다', async (_name, out, message) => {
    const t = setup(out);
    const p = t.llm.completeJson('s', 'u', (v) => v, 3);
    await expect(p).rejects.toBeInstanceOf(LlmConnectionError);
    await expect(p).rejects.toThrow(message);
    expect(t.api).not.toHaveBeenCalled();
  });

  it('웹 검색은 WebSearch 만 주고, 검색 결과에 있던 주소만 출처로 남긴다', async () => {
    const t = setup([
      init(),
      {
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'w1', name: 'WebSearch' }],
        },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'w1',
              content:
                'Web search results for query: "금리"\n\nLinks: [{"title":"한국은행","url":"https://bok.example/1"},{"title":"안 쓴 글","url":"https://x.example/2"}]\n\n요약',
            },
          ],
        },
      },
      done(
        '금리 0.5%p 인하 [[https://bok.example/1/]]\n지어낸 말 [[https://fake.example]]',
      ),
    ]);
    const r = await t.llm.withServerTools(
      's',
      'u',
      [webSearchTool(7)],
      1000,
      5,
    );
    const ex = extractResearch(r.content);
    expect(ex.summary).toBe('금리 0.5%p 인하[1]\n지어낸 말');
    expect(ex.sources.map((s) => s.url)).toEqual(['https://bok.example/1']);
    expect(r.usage.searches).toBe(1);
    const c = t.call();
    expect(c.args[c.args.indexOf('--tools') + 1]).toBe('WebSearch');
    expect(c.args[c.args.indexOf('--allowedTools') + 1]).toBe('WebSearch');
    expect(c.system).toContain('최대 7번');
  });
});
