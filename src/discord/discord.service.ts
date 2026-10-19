import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Client, GatewayIntentBits, Message } from 'discord.js';
import { EntriesService } from '../entries/entries.service';
import { ReflectionService } from '../reflection/reflection.service';
import { NotionService } from '../notion/notion.service';
import { askYesNo } from './utils/confirm-buttons';

@Injectable()
export class DiscordService implements OnModuleInit, OnModuleDestroy {
  private client: Client;
  private commands: Record<string, (message: Message) => Promise<void>>; // 명령어와 핸들러 매핑

  constructor(
    private readonly entriesService: EntriesService,
    private readonly reflectionService: ReflectionService,
    private readonly notionService: NotionService,
  ) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
      ]
    });

    // 명령어와 핸들러 매핑
    this.commands = {
      '!회고': this.handleReflection.bind(this),
    };
  }

  // Discord 봇 초기화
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
  
  // Discord 봇 종료 시 처리
  async onModuleDestroy() {
    await this.client.destroy();
  }

  // 디스코드 봇에 보낸 메시지 처리, 명령어/회고
  private async handleMessage(message: Message) {
    const content = message.content.trim();
    const command = this.commands[content];

    if (command) {
      await command(message);
    } else {
      await this.saveEntry(message); // -> 밑에 saveEntry() 함수로 들어감
    }
  }

  private async saveEntry(message: Message){
    const content = message.content.trim();
    if (content.length === 0) {
      await message.reply('Please enter some content to save.');
      return;
    }
    await this.entriesService.create(content);
    await message.reply('Entry saved successfully!');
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
    
    // 오늘 한 회고 정리 후 Notion에 저장 여부 확인
    const result = await askYesNo(message, 'Do you want to organize your reflections?');
    if (result === 'yes'){
      const organized = await this.organizeEntries(message, entries);
      await this.saveNotion(message, organized); // 정리 후 Notion에 저장 여부 확인
    }
    else if ( result === 'no') {
      await message.reply('Okay, make sure you organize it within today.');
    }
    else{
      await message.reply('time out. 대답!!!!!!!!!');
    }
  }

  // 오늘 들어온 entries를 정리하기
  private async organizeEntries(message: Message, entries: any[]) {
    await message.reply('정리 중... (Claude)');

      // organized: { reflections: Reflection[], followUps: string[] }
      // 받은 entries를 ReflectionService.organize()로 정리
      const organized = await this.reflectionService.organize(entries);

      if (organized.reflections.length === 0) {
        await message.reply('회고 글이 없어. 잠시 후 다시 !회고 해줘.');
        return;
      }

      // 정리 결과 미리보기
      const preview = organized.reflections
        .map(
          (r, i) =>
            `${i + 1}. [${r.category}] ${r.what}  (태그: ${r.tags.join(', ') || '없음'})`,
        )
        .join('\n');
      await message.reply('--- 정리 결과 ---\n' + preview);

      // 역질문: 내용이 얕으면 Claude 가 되물음
      if (organized.followUps.length > 0) {
        await message.reply(
          '이 부분을 더 채우면 좋을 것 같아:\n' +
            organized.followUps.map((q) => `- ${q}`).join('\n'),
        );
      }
      
      // handlereReflection()에서 saveEntry()로 이어지도록 하기
      return organized;
  }
  
  // 오늘 들어온 entries를 Notion 일간 DB에 저장
  private async saveNotion(message: Message, organized?: any) {
    const save = await askYesNo(message, '이대로 Notion 일간 DB에 저장할까?');
    if (save === 'yes') {
      const date = this.entriesService.getTodayDateString();
      try {
        for (const r of organized.reflections) {
          await this.notionService.createDaily({ ...r, date });
        }
        await message.reply(
          `저장 완료! (${organized.reflections.length}개) 오늘 기록을 비울게.`,
        );
        await this.entriesService.clearToday();
      } catch (e: any) {
        await message.reply('Notion 저장 중 오류: ' + (e?.message ?? e));
      }
    } else {
      await message.reply('저장 취소. 답변을 메시지로 더 보내고 다시 !회고 해줘.');
    }
  
  }

}