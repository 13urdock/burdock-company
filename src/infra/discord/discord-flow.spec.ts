jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { Logger } from '@nestjs/common';
import type { Message } from 'discord.js';
import { settings } from '../../config/settings';
import { AlertNotifier } from '../../core/router/alert-notifier';
import { CapabilityGapService } from '../../core/router/capability-gap.service';
import { IntentClassifier } from '../../core/router/intent-classifier';
import { RouterService } from '../../core/router/router.service';
import { ActiveConversationService } from '../../core/state/active-conversation.service';
import { DiscordEventDispatcher } from './discord.event-dispatcher';
import { DiscordGateway } from './discord.gateway';
import { DiscordScheduler } from './discord.scheduler';
import { FakeDiscord, fakeCore } from './discord-flow.harness';

/**
 * Discord 에서 보이는 동작 전체의 기록. 스냅숏은 입출력을 분리하기 전 코드로 만들었다.
 * 내부 구조를 바꿔도 이 기록은 그대로여야 한다.
 */
Logger.overrideLogger(false);
Object.assign(settings.discord, { defaultChannel: 'basic' });
Object.assign(settings.discord.channels, {
  main: 'main',
  reflection: 'reflection',
  dev: 'dev',
  research: 'research',
  alert: 'alert',
});

function setup(broken: string[] = []) {
  const discord = new FakeDiscord(broken);
  const { log } = discord;
  const core = fakeCore(log);
  const active = new ActiveConversationService();
  const router = new RouterService(
    core.registry,
    core.runner,
    new IntentClassifier(core.llm as never, core.registry),
    core.entries as never,
    new CapabilityGapService(),
    new AlertNotifier(),
    core.conversations as never,
  );
  const gateway = new DiscordGateway(
    core.entries as never,
    core.registry,
    core.runner,
    router,
    active,
  );
  Object.defineProperty(gateway, 'client', { value: discord.client });
  const receive = (m: Message) =>
    (
      gateway as unknown as { handleMessage(m: Message): Promise<void> }
    ).handleMessage(m);
  let publish: (e: object, dropped: number) => Promise<void>;
  const dispatcher = new DiscordEventDispatcher(
    core.registry,
    core.runner,
    gateway,
    { subscribe: (fn: typeof publish) => (publish = fn) } as never,
    { start: () => log.push('감시자 시작') } as never,
  );
  const scheduler = new DiscordScheduler(core.registry, core.runner, gateway);
  return {
    discord,
    log,
    active,
    ...core,
    say: (channel: string, text: string) =>
      receive(discord.message(channel, text)),
    startEvents: () => dispatcher.onApplicationBootstrap(),
    publish: (e: object, dropped = 0) =>
      publish({ key: 'k', source: 't', at: new Date(), ...e }, dropped),
    fire: () => {
      const { agent, trigger } = core.registry.schedules()[0];
      return (
        scheduler as unknown as {
          fire(a: unknown, t: unknown): Promise<void>;
        }
      ).fire(agent, trigger);
    },
  };
}

const intent = (name: string, supported = true) => ({
  intent: name,
  supported,
  summary: `${name} 요약`,
});

describe('#메인 이 아닌 채널', () => {
  it('글은 메모로, 빈 글은 무시', async () => {
    const t = setup();
    await t.say('etc', ' 오늘 운동함 ');
    await t.say('etc', '  ');
    expect(t.log).toMatchSnapshot();
  });
  it('명령어는 그 자리에서 답장·버튼·텍스트로 진행', async () => {
    const t = setup();
    t.discord.buttons = ['yes', 'choice:1'];
    t.discord.texts = ['내 대답'];
    await t.say('etc', '!ask 인자 둘');
    await t.say('etc', '!ask');
    expect(t.log).toMatchSnapshot();
  });
  it('봇이 터지면 그 자리에 오류를 알린다', async () => {
    const t = setup();
    await t.say('etc', '!boom');
    expect(t.log).toMatchSnapshot();
  });
  it('봇이 대답을 기다리는 중', async () => {
    const t = setup();
    t.active.begin('annie', 'etc', 'reflection');
    await t.say('etc', '2번 빼줘');
    await t.say('etc', ' ');
    await t.say('etc', '!timeout');
    t.active.begin('annie', 'etc', 'coding');
    await t.say('etc', '이렇게 고쳐줘');
    t.active.begin('annie', 'main', 'reflection');
    await t.say('main', '메인에서도 대화로');
    expect(t.log).toMatchSnapshot();
  });
});

describe('#메인', () => {
  it('메모 / 대화 / 대화 비우기', async () => {
    const t = setup();
    t.llm.next = intent('memo');
    await t.say('main', '운동했다');
    t.llm.next = intent('chat');
    await t.say('main', '안녕');
    await t.say('main', '!새대화');
    expect(t.log).toMatchSnapshot();
  });
  it('담당 봇은 주제 채널에서 진행하고 #메인 에는 링크', async () => {
    const t = setup();
    t.discord.buttons = ['no', 'choice:0'];
    t.discord.texts = ['대답'];
    t.llm.next = intent('ask');
    await t.say('main', '지난주 회고');
    await t.say('main', '!ask 직접');
    expect(t.log).toMatchSnapshot();
  });
  it('봇 실패는 #알림 (같은 내용은 한 번), 시간 초과는 알리지 않음', async () => {
    const t = setup();
    await t.say('main', '!boom');
    await t.say('main', '!boom');
    await t.say('main', '!timeout');
    expect(t.log).toMatchSnapshot();
  });
  it('못 하는 요청은 접수 카드', async () => {
    const t = setup();
    t.llm.next = intent('research');
    await t.say('main', '이거 조사해줘');
    t.llm.next = intent('ask', false);
    await t.say('main', '못 하는 회고');
    expect(t.log).toMatchSnapshot();
  });
  it('주제 채널이 없거나 고장나면 #메인 에서', async () => {
    const t = setup(['dev', 'research']);
    await t.say('main', '!lost');
    await t.say('main', '!boom');
    t.llm.next = intent('research');
    await t.say('main', '이거 조사해줘');
    expect(t.log).toMatchSnapshot();
  });
  it('분류 실패, 기억 고장', async () => {
    const t = setup();
    await t.say('main', '???');
    t.conversations.fail = true;
    t.llm.next = intent('chat');
    await t.say('main', '안녕');
    expect(t.log).toMatchSnapshot();
  });
  it('#알림 이 고장나도 답은 나간다', async () => {
    const t = setup(['alert']);
    await t.say('main', '???');
    expect(t.log).toMatchSnapshot();
  });
});

describe('사람 없이 도는 실행', () => {
  it('스케줄·이벤트는 주제 채널로, 없으면 #알림', async () => {
    const t = setup();
    t.startEvents();
    await t.fire();
    await t.publish({ topic: 'crypto.signal', payload: 1 }, 3);
    await t.publish({ topic: 'system.watcher-failed', payload: { a: 1 } }, 2);
    await t.publish({ topic: 'nobody', payload: 1 });
    const { log } = t;
    // event 입력에는 지금 시각이 들어 있어 지운다
    expect(
      log.map((l) => l.replace(/"at":"[^"]+"/, '"at":…')),
    ).toMatchSnapshot();
  });
  it('보낼 채널이 고장나도 던지지 않는다', async () => {
    const t = setup(['alert']);
    t.startEvents();
    await t.fire();
    await t.publish({ topic: 'crypto.signal', payload: 1 });
    expect(
      t.log.map((l) => l.replace(/"at":"[^"]+"/, '"at":…')),
    ).toMatchSnapshot();
  });
});
