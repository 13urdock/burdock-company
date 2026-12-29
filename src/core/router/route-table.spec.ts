import { agentTopic, buildRoutes, describeCapabilities } from './route-table';

describe('buildRoutes (스킬 레지스트리 → 의도 테이블)', () => {
  const table = buildRoutes([
    {
      id: 'reflection',
      route: { intent: 'reflection', topic: 'reflection', capability: 'R' },
    },
    {
      id: 'researcher',
      route: { intent: 'research', topic: 'research', capability: 'RS' },
    },
    { id: 'chat' }, // route 없음 → 테이블에 안 들어감
  ]);

  it('스킬 → 고정 동작 순, chat 은 마지막', () => {
    expect(Object.keys(table)).toEqual([
      'reflection',
      'research',
      'memo',
      'code',
      'chat',
    ]);
  });
  it('같은 intent 를 선언한 스킬이 고정 gap 을 대체', () => {
    expect(table.research).toMatchObject({
      kind: 'agent',
      agentId: 'researcher',
    });
    expect(table.code.kind).toBe('gap');
  });
  it('명령어 결과 채널', () => {
    expect(agentTopic(table, 'reflection')).toBe('reflection');
    expect(agentTopic(table, 'chat')).toBe('main');
  });
  it('잘못된 선언은 부팅 때 실패', () => {
    expect(() =>
      buildRoutes([
        { id: 'x', route: { intent: 'x', topic: 'nope', capability: '' } },
      ]),
    ).toThrow();
    expect(() =>
      buildRoutes([
        {
          id: 'x',
          route: { intent: 'Bad Intent', topic: 'main', capability: '' },
        },
      ]),
    ).toThrow();
  });
  it('대화 봇용 능력 목록엔 chat 자신이 없음', () => {
    expect(describeCapabilities(table)).not.toContain('잡담');
  });
  it('능력 목록에 그 봇의 명령어를 붙인다', () => {
    const one = buildRoutes([
      {
        id: 'blog',
        route: { intent: 'blog', topic: 'main', capability: '블로그 저장' },
      },
    ]);
    expect(describeCapabilities(one, (id) => [`!${id}`])).toContain(
      '- 블로그 저장 (명령어: !blog)',
    );
  });
});
