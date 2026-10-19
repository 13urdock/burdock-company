// src/reflection/reflection.agent.ts
import { Injectable } from '@nestjs/common';
import { Agent, AgentContext } from '../agents/agent.types';
import { EntriesService } from '../entries/entries.service';
import { ReflectionService, OrganizeResult } from './reflection.service';
import { NotionService } from '../notion/notion.service';

@Injectable()
export class ReflectionAgent implements Agent {
  readonly trigger = '!회고';

  constructor(
    private readonly entries: EntriesService,
    private readonly reflection: ReflectionService,
    private readonly notion: NotionService,
  ) {}

  // 줄거리(진입점). 세부는 아래 private 로.
  async run(ctx: AgentContext): Promise<void> {
    const entries = await this.entries.findToday();
    if (entries.length === 0) return void ctx.send('오늘 기록이 없어.');

    await this.showRaw(ctx, entries);

    const wantOrganize = await ctx.askYesNo('정리할까?');
    if (wantOrganize !== 'yes') {
      return void ctx.send(
        wantOrganize === 'no' ? '오늘 안에 정리해줘.' : '타임아웃. 다시 !회고 해줘.',
      );
    }

    const organized = await this.organize(ctx, entries);
    if (!organized) return; // 결과 없으면 organize 안에서 안내 후 종료

    if ((await ctx.askYesNo('이대로 Notion 일간 DB에 저장할까?')) !== 'yes') {
      return void ctx.send('저장 취소. 답변을 더 보내고 다시 !회고 해줘.');
    }

    await this.save(ctx, organized);
  }

  // --- 세부 단계 (private, 인터페이스와 무관) ---

  private async showRaw(ctx: AgentContext, entries: { content: string }[]) {
    const raw = entries.map((e, i) => `${i + 1}. ${e.content}`).join('\n');
    await ctx.send('--- 오늘의 기록 ---\n' + raw);
  }

  private async organize(
    ctx: AgentContext,
    entries: { content: string }[],
  ): Promise<OrganizeResult | null> {
    await ctx.send('정리 중... (Claude)');
    const organized = await this.reflection.organize(entries);
    if (organized.reflections.length === 0) {
      await ctx.send('회고 글이 없어. 잠시 후 다시 !회고 해줘.');
      return null;
    }
    const preview = organized.reflections
      .map(
        (r, i) =>
          `${i + 1}. [${r.category}] ${r.what}  (태그: ${r.tags.join(', ') || '없음'})`,
      )
      .join('\n');
    await ctx.send('--- 정리 결과 ---\n' + preview);
    if (organized.followUps.length > 0) {
      await ctx.send(
        '이 부분을 더 채우면 좋을 것 같아:\n' +
          organized.followUps.map((q) => `- ${q}`).join('\n'),
      );
    }
    return organized;
  }

  private async save(ctx: AgentContext, organized: OrganizeResult) {
    const date = this.entries.getTodayDateString();
    try {
      for (const r of organized.reflections) {
        await this.notion.createDaily({ ...r, date });
      }
      await ctx.send(
        `저장 완료! (${organized.reflections.length}개) 오늘 기록을 비울게.`,
      );
      await this.entries.clearToday();
    } catch (e: any) {
      await ctx.send('Notion 저장 중 오류: ' + (e?.message ?? e));
    }
  }
}