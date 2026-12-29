import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  Message,
  MessageCreateOptions,
} from 'discord.js';

/** 답장(reply)과 새 글(send) 양쪽에 쓸 수 있는 부분만 */
export type Post = Pick<MessageCreateOptions, 'content' | 'components'>;

export type ConfirmResult = 'yes' | 'no' | 'timeout';

/**
 * 버튼 메시지를 어디에 올릴지 (답장 또는 주제 채널의 새 글)
 */
export interface ButtonTarget {
  post(payload: Post): Promise<Message>;
  /** 이 사람이 누른 것만 받는다 */
  userId: string;
}

/** Yes/No 버튼을 달아 질문하고, 명령을 보낸 사람이 누를 때까지 기다린다. */
export async function askYesNo(
  target: ButtonTarget,
  text: string,
  timeoutMs: number,
): Promise<ConfirmResult> {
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
  target: ButtonTarget,
  text: string,
  options: string[],
  timeoutMs: number,
): Promise<string | null> {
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
