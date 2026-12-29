/**
 * 터미널에서 블로그 봇 쓰기. Discord 의 !블로그 와 같은 봇이고, 화면만 터미널이다.
 *
 *   blog                    남은 글 보고 고르기
 *   blog write <주제>       홈판 규칙대로 새 글 쓰기
 *   blog images [폴더]      썸네일·이미지 만들기
 *   blog post   [폴더]      네이버에 임시저장
 *   blog all    [폴더]      이미지 만들고 저장
 *   blog login              네이버 로그인
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { createInterface } from 'readline/promises';
import { BlogAgent } from '../src/agents/blog/blog.agent';
import { BlogModule } from '../src/agents/blog/blog.module';
import { agentContext } from '../src/core/agent/agent-context';
import type { AskSpec, Channel } from '../src/core/agent/agent.types';
import { errorMessage } from '../src/shared/unknown';

const ARGS: Record<string, string> = {
  write: '쓰기',
  images: '이미지',
  post: '저장',
  all: '이미지 저장',
  login: '로그인',
};

const rl = createInterface({ input: process.stdin, output: process.stdout });

const terminal: Channel = {
  kind: 'interactive',
  id: 'terminal',
  send: (text) => {
    console.log(`\n${text}`);
    return Promise.resolve();
  },
  async ask(spec: AskSpec) {
    const hint =
      spec.type === 'yesno'
        ? ' (y/n)'
        : spec.type === 'choice'
          ? `\n${spec.options.map((o, i) => `  ${i + 1}. ${o}`).join('\n')}\n번호`
          : '';
    const typed = (await rl.question(`\n${spec.question}${hint}: `)).trim();
    if (spec.type === 'text') return { status: 'answered', value: typed };
    if (spec.type === 'yesno')
      return { status: 'answered', value: /^y/i.test(typed) ? 'yes' : 'no' };
    const value = spec.options[Number(typed) - 1];
    return value ? { status: 'answered', value } : { status: 'timeout' };
  },
};

async function main() {
  const [sub, ...rest] = process.argv.slice(2);
  if (sub && !ARGS[sub])
    throw new Error('blog [write|images|post|all|login] [주제나 폴더]');
  const app = await NestFactory.createApplicationContext(BlogModule, {
    logger: ['error', 'warn', 'log'],
  });
  const agent = app.get(BlogAgent);
  const result = await agent.run(
    agentContext(agent, new Logger('Blog'), {
      userId: 'terminal',
      input: { args: [sub ? ARGS[sub] : '', ...rest].join(' ').trim() },
      channel: terminal,
    }),
  );
  await app.close();
  return result.ok;
}

void main()
  .catch((e) => {
    console.error(`실패: ${errorMessage(e)}`);
    return false;
  })
  .then((ok) => {
    rl.close();
    process.exitCode = ok ? 0 : 1;
  });
