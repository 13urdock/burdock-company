jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));
import { Logger } from '@nestjs/common';
import { ChannelFlags, ChannelType, Message, MessageType } from 'discord.js';
import { AgentRegistry } from '../../core/agent/agent.registry';
import { AgentRunner } from '../../core/agent/agent.runner';
import type { Agent } from '../../core/agent/agent.types';
import { InboxService } from '../../core/io/inbox.service';
import { ActiveConversationService } from '../../core/state/active-conversation.service';
import { forumOpener, missedComments } from './discord-forum';
import { isUserText, toIncoming, toMissed } from './discord-incoming';

Logger.overrideLogger(false);
const ids = { main: 'main', blog: 'forum' };

/** 포럼 하나. 글의 첫 메시지는 진짜처럼 글과 id 가 같다 */
function fakeForum(over: object = {}) {
  const log: string[] = [];
  const parent = {
    type: ChannelType.GuildForum,
    availableTags: [
      { id: 't1', name: '차 블로그' },
      { id: 't2', name: '👀 경제블로그' },
    ],
  };
  const thread = (id: string, name: string, messages: Message[] = []) => ({
    id,
    name,
    parent,
    parentId: 'forum',
    appliedTags: ['t2'],
    flags: {
      has: (f: ChannelFlags) => name === '고정' && f === ChannelFlags.Pinned,
    },
    isThread: () => true,
    setName: (n: string) => Promise.resolve(void log.push(`제목 ${n}`)),
    members: {
      add: (u: string) => Promise.resolve(void log.push(`넣기 ${u}`)),
    },
    messages: {
      fetch: () =>
        Promise.resolve(new Map([...messages].reverse().map((m) => [m.id, m]))),
    },
    send: (p: { content: string }) =>
      Promise.resolve(void log.push(`글 ${p.content.slice(0, 40)}`)),
  });
  const active = new Map<string, unknown>();
  const forum = {
    ...parent,
    threads: {
      create: (p: {
        name: string;
        message: { content: string };
        appliedTags: string[];
      }) => {
        log.push(`열기 ${p.name} ${p.appliedTags.join()} ${p.message.content}`);
        return Promise.resolve(thread('10', p.name));
      },
      fetchArchived: () => Promise.resolve(void log.push('보관된 글 불러오기')),
      fetchActive: () => Promise.resolve({ threads: active }),
    },
    ...over,
  };
  const client = {
    channels: {
      fetch: (id: string) =>
        id === 'forum'
          ? Promise.resolve(forum)
          : Promise.reject(new Error('없는 채널')),
    },
  };
  const message = (
    id: string,
    place: { id: string },
    content: string,
    bot = false,
  ) => {
    const m = Object.create(Message.prototype) as Message;
    const fields = {
      id,
      content,
      author: { id: bot ? 'bot' : 'annie', bot },
      system: false,
      type: MessageType.Default,
      channel: place,
      channelId: place.id,
      createdTimestamp: Number(id),
      client,
      url: '',
      reply: (p: { content: string }) =>
        Promise.resolve(void log.push(`답 ${p.content}`)),
    };
    for (const [k, value] of Object.entries(fields))
      Object.defineProperty(m, k, { value });
    return m;
  };
  return { log, client: client as never, thread, message, active };
}

describe('포럼에 글 열기', () => {
  const post = { title: 'ㄱ'.repeat(150), text: '첫 글', tag: '경제 블로그' };

  it('이름이 맞는 태그를 붙이고 사용자를 넣는다', async () => {
    const f = fakeForum();
    const opened = await forumOpener(f.client, ids, 'annie')('blog', post);
    expect(opened).toMatchObject({ id: '10', label: '<#10>' });
    expect(f.log).toEqual([`열기 ${'ㄱ'.repeat(100)} t2 첫 글`, '넣기 annie']);
    opened?.rename?.('새 제목');
    expect(f.log.at(-1)).toBe('제목 새 제목');
  });

  it('태그가 없으면 태그 없이 올리고 말해준다', async () => {
    const f = fakeForum();
    await forumOpener(
      f.client,
      ids,
      'annie',
    )('blog', { ...post, tag: '없는것' });
    expect(f.log.at(-1)).toContain('"없는것" 태그가 없어서');
  });

  it('포럼이 아니거나 못 읽으면 null', async () => {
    const text = fakeForum({ type: ChannelType.GuildText });
    expect(await forumOpener(text.client, ids, 'a')('blog', post)).toBeNull();
    const wrong = { blog: '없는채널' };
    expect(await forumOpener(text.client, wrong, 'a')('blog', post)).toBeNull();
    expect(await forumOpener(text.client, {}, 'a')('blog', post)).toBeNull();
  });
});

describe('포럼의 댓글', () => {
  it('글을 맡은 봇에게 간다. 메모로 저장하지 않는다', async () => {
    const f = fakeForum();
    const inputs: unknown[] = [];
    const agent: Agent = {
      id: 'blog',
      name: '블로그',
      triggers: [{ kind: 'post', topic: 'blog' }],
      run: async (ctx) => {
        inputs.push([ctx.channel.id, ctx.input]);
        await ctx.channel.send('봤어');
        return { ok: true, summary: '' };
      },
    };
    const none = null as never;
    const inbox = new InboxService(
      none,
      new AgentRegistry([agent]),
      new AgentRunner({ save: () => Promise.resolve() } as never),
      none,
      new ActiveConversationService(),
    );
    const place = f.thread('10', '제목');
    await inbox.receive(toIncoming(f.message('10', place, '첫 글'), ids));
    await inbox.receive(toIncoming(f.message('11', place, ' 고쳐줘 '), ids));
    const tags = ['👀 경제블로그'];
    expect(inputs).toEqual([
      ['10', { text: '첫 글', post: { title: '제목', tags, isNew: true } }],
      ['10', { text: '고쳐줘', post: { title: '제목', tags, isNew: false } }],
    ]);
    expect(f.log).toEqual(['답 봤어', '답 봤어']);
  });

  it('꺼져 있는 동안 달린 댓글만, 글마다 하나로 모은다', async () => {
    const f = fakeForum();
    const add = (
      id: string,
      name: string,
      texts: [string, string, boolean][],
    ) => {
      const place = f.thread(id, name);
      const ms = texts.map(([i, t, bot]) => f.message(i, place, t, bot));
      f.active.set(id, f.thread(id, name, ms));
    };
    add('20', '놓친 글', [
      ['21', '전에 한 말', false],
      ['22', '봇 답', true],
      ['23', '하나', false],
      ['24', '둘', false],
    ]);
    add('30', '다 본 글', [['31', '봇 답', true]]);
    add('40', '고정', [['40', '안내문', false]]);
    const missed = await missedComments(f.client, ids, isUserText);
    expect(missed.map((m) => toMissed(m, ids).text)).toEqual(['하나\n\n둘']);
    expect(f.log).toContain('보관된 글 불러오기');
  });
});
