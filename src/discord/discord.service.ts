import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Client, GatewayIntentBits, Message } from 'discord.js';
import { EntriesService } from '../entries/entries.service';
import { askYesNo } from './utils/confirm-buttons';

@Injectable()
export class DiscordService implements OnModuleInit, OnModuleDestroy {
  private client: Client;
  private commands: Record<string, (message: Message) => Promise<void>>; // 명령어와 핸들러 매핑

  constructor(private readonly entriesService: EntriesService) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
      ]
    });

    this.commands = {
      '!회고': this.handleReflection.bind(this),
    };
  }

  async onModuleInit() {
    this.client.on('clientReady', () => {
      console.log(`Discord bot logged in as ${this.client.user?.tag}`);
    });
    
    // 메시지 받았을 때 처리
    this.client.on('messageCreate', async (message: Message) => {
      if (message.author.bot) return;
      await this.handleMessage(message);
    });

    await this.client.login(process.env.DISCORD_BOT_TOKEN!);
  }

  async onModuleDestroy() {
    await this.client.destroy();
  }

  // 메시지 처리 함수들
  private async handleMessage(message: Message) {
    const content = message.content.trim();
    const command = this.commands[content];

    if (command) {
      await command(message);
    } else {
      await this.saveEntry(message);
    }
  }

  // 지금까지 들어온 entries 정리해서 회고 메세지로 보여주기.
  private async handleReflection(message: Message) {
    const entries = await this.entriesService.findToday();
    if (entries.length === 0) {
      await message.reply('no entries for today.');
      return;
    }
    // 오늘 들어온 entries를 정리해서 보여주기
    const reflections = entries.map((entry, index) => `${index + 1}. ${entry.content}`).join('\n');
    await message.reply('---Today\'s reflections ---\n' + reflections);
    
    
    const result = await askYesNo(message, 'Do you want to organize your reflections?');
    
    if (result === 'yes'){
      await message.reply('Organizing your rerflections...');
      // 들어온 회고에 따라 정리된 것을 보여주기. 노션 로직 추가
    } else if ( result === 'no') {
      await message.reply('Okay, make sure you organize it within today.');
    } else{
      await message.reply('timeout. 대답!!!!!!!!!');
    }

  }

  private async saveEntry(message: Message) {
    const content = message.content.trim();
    if (content.length === 0) {
      await message.reply('Please enter some content to save.');
      return;
    }
    await this.entriesService.create(content);
    await message.reply('Entry saved successfully!');
  }

}