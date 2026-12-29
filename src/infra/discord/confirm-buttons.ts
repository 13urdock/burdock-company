import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  Message,
  MessageCreateOptions,
} from 'discord.js';
import { settings } from '../../config/settings';

export type ConfirmResult = 'yes' | 'no' | 'timeout';

/**
 * 버튼 메시지를 어디에 올릴지. 기존(답장)은 message.reply,
 * 라우터 경유(주제 채널)는 channel.send 로 올린다.
 */
export interface ButtonTarget {
  post(payload: MessageCreateOptions): Promise<Message>;
  /** 이 사람이 누른 것만 받는다 */
  userId: string;
}

/** 받은 메시지에 답장하는 기존 방식 */
export function replyTarget(message: Message): ButtonTarget {
  return {
    post: (payload) => message.reply(payload as any),
    userId: message.author.id,
  };
}

function isMessage(x: Message | ButtonTarget): x is Message {
  return x instanceof Message;
}

/** Yes/No 버튼을 달아 질문하고, 명령을 보낸 사람이 누를 때까지 기다린다. */
export async function askYesNo(
  where: Message | ButtonTarget,
  text: string,
  timeoutMs = settings.discord.askTimeoutMs,
): Promise<ConfirmResult> {
  const target = isMessage(where) ? replyTarget(where) : where;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('yes')
      .setLabel('Yes')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('no')
      .setLabel('No')
      .setStyle(ButtonStyle.Danger),
  );

  const sent = await target.post({ content: text, components: [row] });

  try {
    const interaction = await sent.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: timeoutMs,
      filter: (i) => i.user.id === target.userId,
    });

    await interaction.update({ components: [] });
    return interaction.customId as 'yes' | 'no';
  } catch {
    await sent.edit({ components: [] }).catch(() => {});
    return 'timeout';
  }
}

/** 버튼 N개(최대 25개)로 선택지를 보여주고 고른 값을 반환. 타임아웃이면 null. */
export async function askChoice(
  where: Message | ButtonTarget,
  text: string,
  options: string[],
  timeoutMs = settings.discord.askTimeoutMs,
): Promise<string | null> {
  const target = isMessage(where) ? replyTarget(where) : where;
  const buttons = options
    .slice(0, 25)
    .map((label, i) =>
      new ButtonBuilder()
        .setCustomId(`choice:${i}`)
        .setLabel(label.slice(0, 80))
        .setStyle(ButtonStyle.Secondary),
    );
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        buttons.slice(i, i + 5),
      ),
    );
  }

  const sent = await target.post({ content: text, components: rows });

  try {
    const interaction = await sent.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: timeoutMs,
      filter: (i) => i.user.id === target.userId,
    });
    await interaction.update({ components: [] });
    const idx = Number(interaction.customId.split(':')[1]);
    return options[idx] ?? null;
  } catch {
    await sent.edit({ components: [] }).catch(() => {});
    return null;
  }
}
