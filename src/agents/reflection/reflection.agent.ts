import { Injectable } from '@nestjs/common';
import {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  Capability,
  Trigger,
} from '../../core/agent/agent.types';
import { previewConfirmSave } from '../../core/agent/flow/preview-confirm-save';
import { AgentStateService } from '../../core/state/agent-state.service';
import { ActiveConversationService } from '../../core/state/active-conversation.service';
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

/** 스킬 선언: #메인 에서 "오늘 회고 정리해줘" 로도 부를 수 있게 (라우터가 읽는다) */
export const REFLECTION_ROUTE: AgentRoute = {
  intent: 'reflection',
  topic: 'reflection',
  capability:
    '오늘(오전 5시 기준 하루) 쌓인 메모를 정리해 Notion 일간 회고에 저장. 오늘 것만 가능. 지난 날짜 회고 정리, 주간/월간 회고, 수정·삭제는 불가.',
};

/** 회고 확인 버튼 대기 시간 (F-2). 다른 봇은 채널 기본값 60초 그대로. */
const REFLECTION_TIMEOUT_MS = 600_000;
/** "다시 정리" 최대 횟수 (무한 반복 방지) */
const MAX_REORGANIZE = 3;
const SAVE = '저장';
const REDO = '추가한 내용 반영해서 다시 정리';
const CANCEL = '취소';

/**
 * 마지막 정리 결과 (F-3). 오류·타임아웃으로 끝나도 다음 !회고 에서
 * "2랑 5 합치자" 같은 번호 지시를 해석할 수 있게 DB(AgentState)에 남긴다.
 * appliedChatIds: 이 결과에 이미 반영된 대화 → 다시 적용하지 않는다.
 */
interface LastOrganized {
  result: OrganizeResult;
  appliedChatIds: number[];
}

/**
 * A유형 대표 — 회고 에이전트.
 * 오늘 메모 → (확인) → LLM 정리 → (확인 + 대화로 수정 요청) → Notion 저장 → 원본 삭제
 * 원본(메모·대화) 삭제는 Notion 저장이 전부 성공한 뒤에만 한다.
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
  readonly route = REFLECTION_ROUTE;

  constructor(
    private readonly entries: EntriesService,
    private readonly organizer: ReflectionOrganizer,
    private readonly notion: NotionService,
    private readonly state: AgentStateService,
    private readonly conversations: ActiveConversationService,
  ) {}

  async run(ctx: AgentContext<ReflectionInput>): Promise<Result> {
    // 1) 오늘 메모 + 지난 실행에서 남은 정리 결과·대화 조회
    let entries = await this.entries.findToday('reflection', ctx.day);
    const last = await this.loadLast(ctx);
    let chat = await this.newChat(ctx, last?.appliedChatIds ?? []);
    if (entries.length === 0 && !last) {
      await ctx.channel.send('오늘 기록이 없어.');
      return { ok: true, summary: '기록 없음' };
    }

    // 2~4) 원문 미리보기 → "정리할까?" → LLM 정리
    //      (이 단계에서 쓴 글은 아직 대화가 아니라 평소처럼 메모로 저장된다)
    let preview =
      '--- 오늘의 기록 ---\n' +
      (entries.length
        ? entries.map((e, i) => `${i + 1}. ${e.content}`).join('\n')
        : '(새 메모 없음)');
    if (last)
      preview += `\n\n(지난번에 저장 못 한 정리 결과 ${last.result.reflections.length}개 항목을 이어서 정리할게)`;
    if (chat.length)
      preview +=
        '\n\n--- 지난 정리 이후 대화 ---\n' +
        chat.map((c) => `- ${c.content}`).join('\n');

    let appliedChatIds = [...(last?.appliedChatIds ?? [])];
    const organizeStep = await previewConfirmSave(ctx, {
      preview,
      question: '정리할까?',
      onCancel: '오늘 안에 정리해줘.',
      onTimeout: '타임아웃. 다시 !회고 해줘.',
      timeoutMs: REFLECTION_TIMEOUT_MS,
      save: () =>
        this.organize(ctx, entries, {
          previous: last?.result,
          chat,
          appliedChatIds: [...appliedChatIds, ...chat.map((c) => c.id)],
        }),
    });
    if (!organizeStep.saved)
      return this.notConfirmed(organizeStep.reason, '정리');

    const first = organizeStep.value;
    if (!first.ok) return first.result;
    let organized: OrganizeResult = first.value;
    appliedChatIds = [...appliedChatIds, ...chat.map((c) => c.id)];
    let appliedNow = chat.length;

    // 5~7) 정리 결과 미리보기 → [저장 / 다시 정리 / 취소]
    //      이 대기 중 사용자가 쓴 글은 Gateway 가 'reflection-chat' 으로 따로 저장한다 (F-3).
    //      "다시 정리"는 새 메모 + 새 대화를 이전 정리 결과에 반영한다. 최대 MAX_REORGANIZE회.
    const channelId = ctx.channel.id;
    this.conversations.begin(ctx.userId, channelId, this.id);
    try {
      for (let round = 0; ; round++) {
        const canRedo = round < MAX_REORGANIZE;
        await ctx.channel.send(
          this.formatOrganized(organized, canRedo, appliedNow),
        );

        const a = await ctx.channel.ask({
          type: 'choice',
          question: '이대로 Notion 일간 DB에 저장할까?',
          options: canRedo ? [SAVE, REDO, CANCEL] : [SAVE, CANCEL],
          timeoutMs: REFLECTION_TIMEOUT_MS,
        });

        if (a.status !== 'answered') {
          await ctx.channel.send(
            '타임아웃. 기록과 대화는 그대로 있어. 다시 !회고 하면 이어서 정리할게.',
          );
          return this.notConfirmed('timeout', '저장');
        }
        if (a.value === CANCEL) {
          await ctx.channel.send(
            '저장 취소. 기록과 대화는 그대로 있어. 다시 !회고 하면 이어서 정리할게.',
          );
          return this.notConfirmed('cancel', '저장');
        }
        if (a.value === SAVE) break;

        // REDO: 새 메모 + 아직 반영 안 한 대화
        entries = await this.entries.findToday('reflection', ctx.day);
        chat = await this.newChat(ctx, appliedChatIds);
        ctx.log(
          `다시 정리 ${round + 1}/${MAX_REORGANIZE} (메모 ${entries.length}개, 대화 ${chat.length}개)`,
        );
        const nextApplied = [...appliedChatIds, ...chat.map((c) => c.id)];
        const again = await this.organize(ctx, entries, {
          previous: organized,
          chat,
          appliedChatIds: nextApplied,
        });
        if (!again.ok) return again.result;
        organized = again.value;
        appliedChatIds = nextApplied;
        appliedNow = chat.length;
      }
    } finally {
      this.conversations.end(ctx.userId, channelId, this.id);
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

    // 8) 원본 삭제 — 저장 성공 뒤에만. 이번 정리에 들어간 메모 + 반영한 대화만
    //    (확인 대기 중 새로 들어온 메모·반영 안 된 대화는 다음 !회고 를 위해 남긴다)
    await this.entries.deleteByIds([
      ...entries.map((e) => e.id),
      ...appliedChatIds,
    ]);
    await this.state.delete(this.id, ctx.userId, this.lastKey(ctx));
    await ctx.channel.send(
      `저장 완료! ${savedPageIds.length}개 페이지\n` +
        reflections.map((r) => `- ${r.title}`).join('\n') +
        `\n정리한 기록 ${entries.length}개${appliedChatIds.length ? `와 대화 ${appliedChatIds.length}개` : ''}를 비울게.`,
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
    opts: {
      previous?: OrganizeResult;
      chat: { content: string }[];
      appliedChatIds: number[];
    },
  ): Promise<
    { ok: true; value: OrganizeResult } | { ok: false; result: Result }
  > {
    await ctx.channel.send('정리 중... (Claude)');
    try {
      const value = await this.organizer.organize(entries, {
        previous: opts.previous,
        chat: opts.chat.map((c) => c.content),
      });
      if (value.reflections.length === 0) {
        await ctx.channel.send('회고 글이 없어. 잠시 후 다시 !회고 해줘.');
        return {
          ok: false,
          result: { ok: false, summary: '정리 결과 0건, 기록 보존' },
        };
      }
      // 사용자가 보게 될 결과를 남겨 둔다 → 실패해도 다음 !회고 에서 번호 지시를 해석 가능
      await this.state
        .set<LastOrganized>(this.id, ctx.userId, this.lastKey(ctx), {
          result: value,
          appliedChatIds: opts.appliedChatIds,
        })
        .catch((e) =>
          ctx.log(`lastOrganized 저장 실패(무시): ${e?.message ?? e}`),
        );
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

  private lastKey(ctx: AgentContext<ReflectionInput>) {
    return `lastOrganized:${ctx.day.dateString}`;
  }

  private async loadLast(
    ctx: AgentContext<ReflectionInput>,
  ): Promise<LastOrganized | null> {
    const last = await this.state
      .get<LastOrganized>(this.id, ctx.userId, this.lastKey(ctx))
      .catch(() => null);
    return last?.result?.reflections?.length ? last : null;
  }

  /** 오늘 대화 중 아직 정리에 반영 안 된 것 */
  private async newChat(
    ctx: AgentContext<ReflectionInput>,
    appliedIds: number[],
  ) {
    const applied = new Set(appliedIds);
    const all = await this.entries.findToday('reflection-chat', ctx.day);
    return all.filter((c) => !applied.has(c.id));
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
    appliedChat = 0,
  ): string {
    let text =
      (appliedChat ? `(대화 ${appliedChat}개 반영)\n` : '') +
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
    if (canRedo && followUps.length === 0) {
      text += `\n\n고칠 점(예: "2랑 5 합쳐줘")이 있으면 여기에 쓰고 「${REDO}」를 눌러줘.`;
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
