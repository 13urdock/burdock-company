import { Message, MessageType } from 'discord.js';

/** 테스트용 가짜 Discord. 오간 말을 순서대로 log 에 적는다. 진짜 서버에는 접속하지 않는다 */
export class FakeDiscord {
  readonly log: string[] = [];
  /** 버튼 질문에 차례로 누를 customId. 없으면 시간 초과 */
  buttons: string[] = [];
  /** 텍스트 질문에 차례로 쓸 대답. 없으면 시간 초과 */
  texts: string[] = [];
  private seq = 0;

  constructor(private readonly broken: string[] = []) {}

  readonly client = {
    isReady: () => true,
    once: () => undefined,
    on: () => undefined,
    channels: {
      fetch: (id: string) =>
        this.broken.includes(id)
          ? Promise.reject(new Error(`없는 채널 ${id}`))
          : Promise.resolve(this.channel(id)),
    },
  };

  channel(id: string) {
    return {
      id,
      isThread: () => false,
      isSendable: () => true,
      send: (p: unknown) => this.post(`#${id}`, p),
      awaitMessages: ({ time }: { time: number }) => {
        const t = this.texts.shift();
        this.log.push(`  (텍스트 대기 ${time}ms → ${t ?? '시간 초과'})`);
        return Promise.resolve({
          first: () => (t === undefined ? undefined : { content: t }),
        });
      },
    };
  }

  private post(where: string, payload: unknown) {
    const p =
      typeof payload === 'string'
        ? { content: payload }
        : (payload as {
            content: string;
            components: { toJSON(): { components: { label: string }[] } }[];
          });
    const buttons = ('components' in p ? p.components : []).flatMap((r) =>
      r.toJSON().components.map((b) => b.label),
    );
    this.log.push(
      `${where} ${p.content}${buttons.length ? ` [${buttons.join(' | ')}]` : ''}`,
    );
    return Promise.resolve({
      url: `link/${++this.seq}`,
      edit: () => Promise.resolve(),
      awaitMessageComponent: ({ time }: { time: number }) => {
        const customId = this.buttons.shift();
        this.log.push(`  (버튼 대기 ${time}ms → ${customId ?? '시간 초과'})`);
        return customId === undefined
          ? Promise.reject(new Error('time'))
          : Promise.resolve({ customId, update: () => Promise.resolve() });
      },
    });
  }

  message(channelId: string, content: string, over: object = {}): Message {
    this.log.push(`> ${channelId}: ${content}`);
    const fields = {
      author: { id: 'annie', bot: false },
      system: false,
      type: MessageType.Default,
      content,
      channelId,
      channel: this.channel(channelId),
      client: this.client,
      url: `link/${++this.seq}`,
      reply: (p: unknown) => this.post(`↩${channelId}`, p),
      ...over,
    };
    const m = Object.create(Message.prototype) as Message;
    for (const [key, value] of Object.entries(fields))
      Object.defineProperty(m, key, { value });
    return m;
  }
}
