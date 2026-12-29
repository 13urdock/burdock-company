import { Logger } from '@nestjs/common';
import { buildChatSystemPrompt } from '../../agents/chat/chat.prompt';
import { agentContext } from './agent-context';
import { AgentRunner } from './agent.runner';
import type { Agent, Channel } from './agent.types';

jest.mock('../../infra/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

const channel: Channel = {
  kind: 'interactive',
  id: 'c',
  send: () => Promise.resolve(),
  ask: () => Promise.resolve({ status: 'timeout' }),
};

describe('AgentRunner.running', () => {
  it('도는 동안만 목록에 있고, 실패해도 빠진다', async () => {
    Logger.overrideLogger(false);
    const runner = new AgentRunner({ save: () => Promise.resolve() } as never);
    let fail: (e: Error) => void = () => {};
    const agent: Agent = {
      id: 'blog',
      name: '블로그',
      triggers: [],
      run: () => new Promise((_, no) => (fail = no)),
    };
    const ctx = agentContext(agent, new Logger('t'), {
      userId: 'u',
      input: { args: '쓰기 경제' },
      channel,
    });
    const done = runner.run(agent, ctx, 'test');
    const running = runner.running();
    expect(running).toMatchObject([{ name: '블로그', request: '쓰기 경제' }]);

    const prompt = (jobs: typeof running) =>
      buildChatSystemPrompt({
        modelId: 'm',
        now: new Date(running[0].startedAt.getTime() + 5 * 60_000),
        capabilities: '',
        running: jobs,
        recent: runner.recent(),
        carried: null,
        summary: null,
      });
    expect(prompt(running)).toContain(
      '- 블로그 "쓰기 경제": 5분 전 시작, 아직 안 끝남',
    );

    fail(new Error('출처가 없음'));
    await done;
    expect(runner.running()).toEqual([]);
    expect(prompt([])).toMatch(
      /- 블로그 "쓰기 경제": \d분 전 실패\. 출처가 없음/,
    );
  });
});
