jest.mock('../../infra/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
import { Logger } from '@nestjs/common';
import { settings } from '../../config/settings';
import type { AskSpec, Channel } from '../channel/channel.types';
import { wireCore } from './core.harness';
import type { IncomingMessage, Outlet } from './io.types';

/**
 * Discord 가 전혀 없는 화면으로 코어 전체를 돌린다. 이 테스트가 통과하는 한 웹 화면을 붙일 수 있다.
 * 여기 있는 FakeScreen 이 웹 어댑터가 구현해야 할 전부다.
 */
Logger.overrideLogger(false);

class FakeScreen implements Outlet {
  answers: string[] = [];
  broken = false;
  constructor(
    readonly id: string,
    private readonly log: string[],
  ) {}

  private place(name: string, kind: Channel['kind']): Channel {
    return {
      kind,
      id: `${this.id}:${name}`,
      send: (text) => {
        if (this.broken) return Promise.reject(new Error(`${this.id} 끊김`));
        this.log.push(`${this.id}/${name} ${text.slice(0, 200)}`);
        return Promise.resolve();
      },
      ask: (spec: AskSpec) => {
        this.log.push(`${this.id}/${name} ? ${spec.question}`);
        const value = this.answers.shift();
        return Promise.resolve(
          value === undefined
            ? { status: 'timeout' }
            : { status: 'answered', value },
        );
      },
    };
  }

  push(topic: string | null) {
    return this.place(topic ?? '기타', 'oneway');
  }
  alert(text: string) {
    return this.place('알림', 'oneway').send(text);
  }
  message(text: string, isMain: boolean): IncomingMessage {
    return {
      userId: 'annie',
      text,
      isMain,
      url: `${this.id}://1`,
      reply: this.place(isMain ? '대화' : '메모', 'interactive'),
      openTopic: (topic) =>
        Promise.resolve({
          ...this.place(topic, 'interactive'),
          label: `[${topic}]`,
          firstUrl: `${this.id}://${topic}`,
        }),
    };
  }
}

function setup() {
  const log: string[] = [];
  const core = wireCore(log);
  const web = new FakeScreen('웹', log);
  const say = (text: string, isMain = true, screen = web) =>
    core.inbox.receive(screen.message(text, isMain));
  return { log, web, say, ...core };
}

describe('Discord 가 아닌 화면', () => {
  it('메모 저장', async () => {
    const t = setup();
    await t.say('오늘 운동함', false);
    expect(t.log).toEqual([
      '  저장 reflection: 오늘 운동함',
      '웹/메모 Entry saved successfully!',
    ]);
  });

  it('명령어로 부른 봇이 화면에서 되묻고 답을 받는다', async () => {
    const t = setup();
    t.web.answers = ['yes', '나', '내 대답'];
    await t.say('!ask', false);
    expect(t.log.slice(1, 4)).toEqual([
      '웹/메모 ? 할까?',
      '웹/메모 ? 골라',
      '웹/메모 ? 써줘',
    ]);
    expect(t.log[4]).toContain('"value":"내 대답"');
  });

  it('자연어 요청은 라우터가 주제 자리로 옮긴다', async () => {
    const t = setup();
    t.llm.next = { intent: 'ask', supported: true, summary: '지난주 회고' };
    await t.say('지난주 회고 보여줘');
    expect(t.log).toContain('웹/reflection 📥 #메인 요청: 지난주 회고');
    expect(t.log).toContain(
      '웹/대화 ask은(는) [reflection] 에서 진행할게 → 웹://reflection',
    );
  });

  it('없는 명령어는 LLM 에 묻지 않고 등록된 명령어로 답한다', async () => {
    const t = setup();
    await t.say('!블로그 저장');
    const reply = t.log.find((l) => l.startsWith('웹/대화'));
    expect(reply).toContain('`!블로그` 는 없는 명령어야');
    expect(reply).toContain('- `!ask`');
    expect(t.log.join()).not.toContain('분류 입력');
  });

  it('두 화면의 자연어 대화는 같은 기억을 쓴다', async () => {
    const t = setup();
    const other = new FakeScreen('다른화면', t.log);
    t.llm.next = { intent: 'memo', supported: true, summary: '' };
    await t.say('웹에서 말함');
    await t.say('다른 데서 이어 말함', true, other);
    await t.say('!새대화', true, other);
    const key = settings.conversation.sharedKey;
    expect(t.log.filter((l) => /기억 (열기|비움)/.test(l))).toEqual([
      `  기억 열기 ${key}`,
      `  기억 열기 ${key}`,
      `  기억 비움 ${key}`,
    ]);
  });

  it('봇이 한 화면에서 답을 기다려도 다른 화면은 평소대로', async () => {
    const t = setup();
    t.active.begin('annie', '웹:메모', 'reflection');
    await t.say('2번 빼줘', false);
    await t.say('그냥 메모', false, new FakeScreen('다른화면', t.log));
    expect(t.log.filter((l) => l.includes('저장 '))).toEqual([
      '  저장 reflection-chat: 2번 빼줘',
      '  저장 reflection: 그냥 메모',
    ]);
  });
});

describe('출구', () => {
  it('화면이 연결돼야 감시자를 켜고, 한 번만 켠다', () => {
    const t = setup();
    t.startEvents();
    expect(t.log).toEqual([]);
    t.outlets.register(t.web);
    t.outlets.register(new FakeScreen('둘째', t.log));
    expect(t.log).toEqual(['감시자 시작']);
  });

  it('스케줄 결과는 모든 화면으로. 하나가 끊겨도 나머지는 받는다', async () => {
    const t = setup();
    const second = new FakeScreen('둘째', t.log);
    t.outlets.register(t.web);
    t.outlets.register(second);
    await t.fire();
    expect(t.log).toContain('웹/crypto 밤 (oneway, unsupported)');
    expect(t.log).toContain('둘째/crypto 밤 (oneway, unsupported)');
    t.log.length = 0;
    t.web.broken = true;
    await t.fire();
    expect(t.log).toContain('둘째/crypto 밤 (oneway, unsupported)');
    expect(t.log.at(-1)).toBe('  실행기록 night schedule:nightly "끝"');
  });

  it('전부 끊기거나 화면이 없으면 보내기가 실패로 남는다', async () => {
    const t = setup();
    await expect(t.outlets.push(null).send('x')).rejects.toThrow('화면이 없음');
    await expect(t.outlets.alert('x')).resolves.toBeUndefined();
    t.outlets.register(t.web);
    t.web.broken = true;
    await expect(t.outlets.push(null).send('x')).rejects.toThrow('웹 끊김');
  });

  it('봇 실패 알림도 화면의 알림 자리로 간다', async () => {
    const t = setup();
    t.outlets.register(t.web);
    await t.say('!boom');
    expect(t.log.some((l) => l.startsWith('웹/알림 boom 실패'))).toBe(true);
  });
});
