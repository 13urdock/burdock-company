import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  Capability,
  Trigger,
} from '../../core/agent/agent.types';
import { previewConfirmSave } from '../../core/agent/flow/preview-confirm-save';
import { EntriesService } from '../../shared/entries/entries.service';
import { NotionService } from '../../infra/notion/notion.service';
import { buildItemBlocks } from '../../infra/notion/notion.map';
import { ReflectionOrganizer } from './reflection.organizer';
import {
  CATEGORIES,
  OrganizeResult,
  ReflectionInput,
  ReflectionOutput,
} from './reflection.types';

type Result = AgentResult<ReflectionOutput>;

/** 회고 확인 버튼 대기 시간 (F-2). 다른 봇은 채널 기본값 60초 그대로. */
const REFLECTION_TIMEOUT_MS = 600_000;
/** "다시 정리" 최대 횟수 (무한 반복 방지) */
const MAX_REORGANIZE = 3;
const SAVE = '저장';
const REDO = '추가한 내용 반영해서 다시 정리';
const CANCEL = '취소';

/**
 * A유형 대표 — 회고 에이전트.
 * 오늘 메모 → (확인) → LLM 정리 → (확인) → Notion 저장 → 원본 삭제
 * 원본 삭제는 Notion 저장이 전부 성공한 뒤에만 한다.
 */
@Injectable()
export class ReflectionAgent implements Agent<
  ReflectionInput,
  ReflectionOutput
> {
  readonly id = 'reflection';
  readonly name = '회고';
  readonly triggers: Trigger[] = [{ kind: 'command', name: '!회고' }];
  readonly needs: Capability[] = ['interactive', 'llm'];

  constructor(
    private readonly entries: EntriesService,
    private readonly organizer: ReflectionOrganizer,
    private readonly notion: NotionService,
  ) {}

  async run(ctx: AgentContext<ReflectionInput>): Promise<Result> {
    // 1) 오늘 기록 조회
    let entries = await this.entries.findToday('reflection', ctx.day);
    if (entries.length === 0) {
      await ctx.channel.send('오늘 기록이 없어.');
      return { ok: true, summary: '기록 없음' };
    }

    // 2~4) 원문 미리보기 → "정리할까?" → LLM 정리
    const organizeStep = await previewConfirmSave(ctx, {
      preview:
        '--- 오늘의 기록 ---\n' +
        entries.map((e, i) => `${i + 1}. ${e.content}`).join('\n'),
      question: '정리할까?',
      onCancel: '오늘 안에 정리해줘.',
      onTimeout: '타임아웃. 다시 !회고 해줘.',
      timeoutMs: REFLECTION_TIMEOUT_MS,
      save: () => this.organize(ctx, entries),
    });
    if (!organizeStep.saved)
      return this.notConfirmed(organizeStep.reason, '정리');

    const first = organizeStep.value;
    if (!first.ok) return first.result;
    let organized: OrganizeResult = first.value;

    // 5~7) 정리 결과 미리보기 → [저장 / 다시 정리 / 취소]
    //      "다시 정리"는 대기 중 새로 들어온 메모까지 다시 읽어 정리한다. 최대 MAX_REORGANIZE회.
    for (let round = 0; ; round++) {
      const canRedo = round < MAX_REORGANIZE;
      await ctx.channel.send(this.formatOrganized(organized, canRedo));

      const a = await ctx.channel.ask({
        type: 'choice',
        question: '이대로 Notion 일간 DB에 저장할까?',
        options: canRedo ? [SAVE, REDO, CANCEL] : [SAVE, CANCEL],
        timeoutMs: REFLECTION_TIMEOUT_MS,
      });

      if (a.status !== 'answered') {
        await ctx.channel.send('타임아웃. 기록은 그대로 있어. 다시 !회고 해줘.');
        return this.notConfirmed('timeout', '저장');
      }
      if (a.value === CANCEL) {
        await ctx.channel.send('저장 취소. 기록은 그대로 있어.');
        return this.notConfirmed('cancel', '저장');
      }
      if (a.value === SAVE) break;

      // REDO
      entries = await this.entries.findToday('reflection', ctx.day);
      ctx.log(`다시 정리 ${round + 1}/${MAX_REORGANIZE} (메모 ${entries.length}개)`);
      const again = await this.organize(ctx, entries);
      if (!again.ok) return again.result;
      organized = again.value;
    }

    const { reflections, followUps } = organized;
    const { savedPageIds, error } = await this.saveItems(ctx, organized);
    const artifacts = savedPageIds.map((ref) => ({ kind: 'notion-page', ref }));
    const data: ReflectionOutput = { reflections, followUps, savedPageIds };

    if (error) {
      await ctx.channel.send(
        `Notion 저장 중 오류: ${error}\n` +
          `(${savedPageIds.length}/${reflections.length}개 페이지는 이미 저장됨. 오늘 기록은 보존. 다시 !회고 전에 Notion 에서 중복 확인해줘)`,
      );
      return {
        ok: false,
        summary: '회고 저장 실패, 기록 보존',
        data,
        artifacts,
        error,
      };
    }

    // 8) 원본 삭제 — 저장 성공 뒤에만, 그리고 이번 정리에 들어간 메모만
    //    (확인 대기 중 새로 들어온 메모는 다음 !회고 를 위해 남긴다)
    await this.entries.deleteByIds(entries.map((e) => e.id));
    await ctx.channel.send(
      `저장 완료! ${savedPageIds.length}개 페이지\n` +
        reflections.map((r) => `- ${r.title}`).join('\n') +
        `\n정리한 기록 ${entries.length}개를 비울게.`,
    );

    return {
      ok: true,
      summary: `회고 ${reflections.length}건 정리·저장 (${this.countByCategory(organized)})`,
      data,
      artifacts,
    };
  }

  // --- 세부 단계 ---

  private async organize(
    ctx: AgentContext<ReflectionInput>,
    entries: { content: string }[],
  ): Promise<
    { ok: true; value: OrganizeResult } | { ok: false; result: Result }
  > {
    await ctx.channel.send('정리 중... (Claude)');
    try {
      const value = await this.organizer.organize(entries);
      if (value.reflections.length === 0) {
        await ctx.channel.send('회고 글이 없어. 잠시 후 다시 !회고 해줘.');
        return {
          ok: false,
          result: { ok: false, summary: '정리 결과 0건, 기록 보존' },
        };
      }
      return { ok: true, value };
    } catch (e: any) {
      const error = e?.message ?? String(e);
      ctx.log(error);
      await ctx.channel.send(
        '정리에 실패했어. 기록은 그대로 있으니 잠시 후 다시 !회고 해줘.',
      );
      return {
        ok: false,
        result: { ok: false, summary: '정리 실패, 기록 보존', error },
      };
    }
  }

  /**
   * 항목 1개 = Notion 페이지 1개 (2026-12-06 결정).
   * 하나라도 실패하면 거기서 멈추고, 그때까지 만든 page id 와 오류를 돌려준다
   * (호출부는 오류 시 원본 메모를 지우지 않는다).
   */
  private async saveItems(
    ctx: AgentContext<ReflectionInput>,
    organized: OrganizeResult,
  ): Promise<{ savedPageIds: string[]; error?: string }> {
    const date = ctx.day.dateString;
    const savedPageIds: string[] = [];
    for (const r of organized.reflections) {
      try {
        const id = await this.notion.createPage(
          'daily',
          { title: r.title, date, category: r.category, tags: r.tags },
          buildItemBlocks({
            category: r.category,
            text: r.what,
            tags: r.tags,
            situation: r.situation,
            action: r.action,
          }),
        );
        savedPageIds.push(id);
      } catch (e: any) {
        return { savedPageIds, error: (e?.message ?? String(e)) as string };
      }
    }
    return { savedPageIds };
  }

  private formatOrganized(
    { reflections, followUps }: OrganizeResult,
    canRedo: boolean,
  ): string {
    let text =
      `--- 정리 결과 (항목 ${reflections.length}개 = 페이지 ${reflections.length}개) ---\n` +
      reflections
        .map((r, i) => {
          const lines = [
            `${i + 1}. [${r.category}] ${r.title}`,
            `   ${r.what}  (태그: ${r.tags.join(', ') || '없음'})`,
          ];
          if (r.situation) lines.push(`   해결/상황: ${r.situation}`);
          if (r.action) lines.push(`   액션: ${r.action}`);
          return lines.join('\n');
        })
        .join('\n');
    if (followUps.length > 0) {
      text +=
        '\n\n이 부분을 더 채우면 좋을 것 같아:\n' +
        followUps.map((q) => `- ${q}`).join('\n');
      if (canRedo)
        text += `\n\n답을 다 쓰고 「${REDO}」를 눌러줘. 10분 기다릴게.`;
    }
    return text;
  }

  private countByCategory({ reflections }: OrganizeResult): string {
    return CATEGORIES.map(
      (c) => `${c} ${reflections.filter((r) => r.category === c).length}`,
    )
      .filter((s) => !s.endsWith(' 0'))
      .join(', ');
  }

  private notConfirmed(reason: 'cancel' | 'timeout', step: string): Result {
    return reason === 'timeout'
      ? { ok: false, summary: `${step} 확인 타임아웃`, error: 'ASK_TIMEOUT' }
      : { ok: true, summary: `사용자가 ${step} 취소` };
  }
}
