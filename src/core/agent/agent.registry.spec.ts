import { AgentRegistry } from './agent.registry';
import { Agent, Trigger } from './agent.types';

const agent = (id: string, triggers: Trigger[]): Agent => ({
  id,
  name: id,
  triggers,
  run: () => Promise.resolve({ ok: true, summary: '' }),
});

describe('AgentRegistry 하위 명령', () => {
  const reg = new AgentRegistry([
    agent('reflection', [{ kind: 'command', name: '!회고' }]),
    agent('lookup', [{ kind: 'command', name: '!회고', sub: '조회' }]),
    agent('delete', [{ kind: 'command', name: '!회고', sub: '삭제' }]),
  ]);

  it('명령어 목록은 등록된 것 그대로', () => {
    expect(reg.commands()).toEqual(['!회고', '!회고 @조회', '!회고 @삭제']);
    expect(reg.commands('lookup')).toEqual(['!회고 @조회']);
  });

  it('주 명령', () => {
    expect(reg.matchCommand('!회고')).toMatchObject({
      command: '!회고',
      args: '',
    });
    expect(reg.matchCommand('!회고')!.agent.id).toBe('reflection');
  });
  it('하위 명령 + 인자', () => {
    const m = reg.matchCommand('!회고 @조회 지난주 배운 것')!;
    expect(m.agent.id).toBe('lookup');
    expect(m.command).toBe('!회고 @조회');
    expect(m.args).toBe('지난주 배운 것');
  });
  it('모르는 하위 명령 → 안내 봇 (주 명령을 실행하지 않음)', () => {
    expect(reg.matchCommand('!회고 @수정')!.agent.id).toBe('subcommand-help');
    expect(reg.subsOf('!회고').sort()).toEqual(['삭제', '조회']);
  });
  it('@ 없는 인자는 주 명령의 인자', () => {
    expect(reg.matchCommand('!회고 조회')).toMatchObject({
      command: '!회고',
      args: '조회',
    });
  });
  it('명령어 아님', () => {
    expect(reg.matchCommand('오늘 좋았다')).toBeNull();
    expect(reg.matchCommand('@조회')).toBeNull();
  });
  it('중복 하위 명령은 부팅 실패', () => {
    expect(
      () =>
        new AgentRegistry([
          agent('a', [{ kind: 'command', name: '!회고', sub: '조회' }]),
          agent('b', [{ kind: 'command', name: '!회고', sub: '조회' }]),
        ]),
    ).toThrow();
  });
});
