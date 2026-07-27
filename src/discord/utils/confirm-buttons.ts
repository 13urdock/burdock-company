import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ButtonInteraction, ComponentType, Message } from 'discord.js';


export type ConfirmResult = 'yes' | 'no' | 'timeout';

export async function askYesNo(
  message: Message,
  text: string,
  timeoutMs = 60_000,
): Promise<ConfirmResult> {
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('yes')
      .setLabel('Yes')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('no')
      .setLabel('No')
      .setStyle(ButtonStyle.Danger)
  );

  const sent = await message.reply({ content: text, components: [row] });

  try {
    const interaction = await sent.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: timeoutMs,
    });

    await interaction.update({ components:[] });
    return interaction.customId as 'yes' | 'no';
  } catch {
    await sent.edit({ components:[] });
    return 'timeout';
  }

}