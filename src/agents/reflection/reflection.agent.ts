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
import { buildDailyBlocks } from '../../infra/notion/notion.map';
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
    const { savedPageIds, appended, error } = await this.saveDaily(
      ctx,
      organized,
    );
    const artifacts = savedPageIds.map((ref) => ({ kind: 'notion-page', ref }));
    const data: ReflectionOutput = { reflections, followUps, savedPageIds };

    if (error) {
      await ctx.channel.send(
        `Notion 저장 중 오류: ${error}\n(오늘 기록은 보존. 다시 !회고 해줘)`,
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
      `${appended ? '오늘 페이지에 이어서 저장했어' : '저장 완료'}! 「${organized.title}」 (${reflections.length}개 항목)\n정리한 기록 ${entries.length}개를 비울게.`,
    );

    return {
      ok: true,
      summary: `회고 ${reflections.length}건 정리·${appended ? '이어쓰기' : '저장'} (${this.countByCategory(organized)})`,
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
      const existing = await this.notion
        .findDailyByDate(ctx.day.dateString)
        .catch((e) => {
          ctx.log(`기존 페이지 조회 실패(무시하고 새로 정리): ${e?.message ?? e}`);
          return null;
        });
      const value = await this.organizer.organize(entries, existing?.title);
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
   * 하루 = 페이지 1개 (F-1).
   * 그날 페이지가 없으면 제목·property·본문(템플릿 섹션)으로 새로 만들고,
   * 있으면 제목·property 를 갱신하고 본문 끝에 이번 정리분을 섹션별로 이어 붙인다.
   */
  private async saveDaily(
    ctx: AgentContext<ReflectionInput>,
    organized: OrganizeResult,
  ): Promise<{ savedPageIds: string[]; appended: boolean; error?: string }> {
    const date = ctx.day.dateString;
    const items = organized.reflections.map((r) => ({
      category: r.category,
      text: r.what,
      tags: r.tags,
      situation: r.situation,
      action: r.action,
    }));
    const categories = organized.reflections.map((r) => r.category);
    const tags = organized.reflections.flatMap((r) => r.tags);

    try {
      const existing = await this.notion.findDailyByDate(date);
      if (!existing) {
        const id = await this.notion.createPage(
          'daily',
          { title: organized.title, date, categories, tags },
          buildDailyBlocks(items),
        );
        return { savedPageIds: [id], appended: false };
      }

      // property 먼저 갱신 → 본문 추가가 실패해도 다음 !회고 때 중복 본문이 생기지 않게
      const time = ctx.now().toTimeString().slice(0, 5); // HH:mm (서버 로컬시간)
      await this.notion.updatePage('daily', existing.id, {
        title: organized.title,
        date,
        categories: [...existing.categories, ...categories],
        tags: [...existing.tags, ...tags],
      });
      await this.notion.appendBlocks(
        existing.id,
        buildDailyBlocks(items, `추가 (${time})`),
      );
      return { savedPageIds: [existing.id], appended: true };
    } catch (e: any) {
      return {
        savedPageIds: [],
        appended: false,
        error: (e?.message ?? String(e)) as string,
      };
    }
  }

  private formatOrganized(
    { title, reflections, followUps }: OrganizeResult,
    canRedo: boolean,
  ): string {
    let text =
      `--- 정리 결과 ---\n제목: ${title}\n` +
      reflections
        .map(
          (r, i) =>
            `${i + 1}. [${r.category}] ${r.what}  (태그: ${r.tags.join(', ') || '없음'})` +
            (r.situation ? `
  해결/상황: ${r.situation}` : '') +
            (r.action ? `
  액션: ${r.action}` : ''),
        )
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
