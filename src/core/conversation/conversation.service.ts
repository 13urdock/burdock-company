import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { LlmService } from '../../infra/llm/llm.service';
import {
  clipTurn,
  isSessionExpired,
  selectForCompaction,
  transcript,
  TurnRole,
} from './conversation.policy';
import {
  CARRY_SYSTEM,
  COMPACT_SYSTEM,
  compactUserPrompt,
} from './conversation.prompt';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

/** LLM 에 보낼 대화 창(window): 요약 + 최근 원문 턴 */
export interface ConversationWindow {
  conversationId: number;
  /** 직전 세션에서 이어받은 한 줄 */
  carried: string | null;
  /** 이 세션의 오래된 턴 요약 */
  summary: string | null;
  /** 요약 안 된 최근 턴 (오래된 것 → 최신) */
  turns: { role: string; content: string; createdAt: Date }[];
}

/**
 * 대화 기억 (core 인프라). 어느 봇의 것도 아니고, 이름표(key)별로 대화를 저장·불러온다.
 * #메인 의 이름표는 settings.conversation.sharedKey 하나라서 모든 화면이 같은 대화를 본다.
 * DB 칸 이름이 channelId 인 것은 처음에 Discord 채널 ID 로만 저장했기 때문이다.
 *
 * - LLM 은 stateless 라서, 이어지는 대화 = "저장해 둔 대화를 매번 다시 보내기".
 * - 이 서비스는 그 저장과 "얼마나 보낼지"(window, 압축, 세션 경계)만 책임진다.
 * - 실패 정책: 기억은 부가 기능. 여기서 난 오류 때문에 답장이 안 나가면 안 된다.
 *   그래서 압축·세션 요약 실패는 로그만 남기고 넘어간다 (호출자는 try/catch 로 감싼다).
 */
@Injectable()
export class ConversationService {
  private readonly logger = new Logger('Conversation');

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  /**
   * key 의 진행 중 세션을 돌려준다. 없거나 만료(2시간 무응답 / 5AM 경계)면
   * 이전 세션을 닫고 새로 만든다. 이전 세션 내용은 한 줄 요약으로 이어받는다.
   */
  async current(key: string, now = new Date()) {
    const open = await this.prisma.conversation.findFirst({
      where: { channelId: key, closedAt: null },
      orderBy: { id: 'desc' },
    });
    if (open && !isSessionExpired(open.lastAt, now)) return open;

    let carried: string | null = null;
    if (open) {
      carried = await this.carryOver(open.id, open.summary);
      await this.prisma.conversation.update({
        where: { id: open.id },
        data: { closedAt: now },
      });
      this.logger.log(
        `세션 #${open.id} 종료 → 새 세션 (이어받기: ${carried ? '있음' : '없음'})`,
      );
    }
    return this.prisma.conversation.create({
      data: { channelId: key, carried, startedAt: now, lastAt: now },
    });
  }

  async addTurn(
    conversationId: number,
    role: TurnRole,
    content: string,
    intent?: string,
  ) {
    const text = clipTurn(content);
    if (!text) return null;
    const [turn] = await this.prisma.$transaction([
      this.prisma.conversationTurn.create({
        data: { conversationId, role, content: text, intent: intent ?? null },
      }),
      this.prisma.conversation.update({
        where: { id: conversationId },
        data: { lastAt: new Date() },
      }),
    ]);
    return turn;
  }

  setIntent(turnId: number, intent: string) {
    return this.prisma.conversationTurn.update({
      where: { id: turnId },
      data: { intent },
    });
  }

  /** LLM 에 보낼 창. 원문 턴은 최대 maxRawSent 개 (압축이 밀려도 상한 보장) */
  async window(conversationId: number): Promise<ConversationWindow> {
    const conv = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    const recent = await this.prisma.conversationTurn.findMany({
      where: { conversationId, summarized: false },
      orderBy: { id: 'desc' },
      take: settings.conversation.maxRawSent,
      select: { role: true, content: true, createdAt: true },
    });
    return {
      conversationId,
      carried: conv.carried,
      summary: conv.summary,
      turns: recent.reverse(),
    };
  }

  /**
   * 원문 턴이 COMPACT_AT 개를 넘으면 오래된 것을 summary 에 합친다 (Claude Code 의 auto-compact 와 같은 원리).
   * 답장을 보낸 뒤 호출하므로 사용자는 기다리지 않는다. 실패하면 다음 번에 다시 시도된다.
   */
  async compactIfNeeded(conversationId: number): Promise<void> {
    const raw = await this.prisma.conversationTurn.findMany({
      where: { conversationId, summarized: false },
      orderBy: { id: 'asc' },
    });
    const old = selectForCompaction(raw);
    if (!old.length) return;

    const conv = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
    });
    const summary = (
      await this.llm.complete(
        COMPACT_SYSTEM,
        compactUserPrompt(conv.summary, transcript(old)),
        settings.conversation.compactMaxTokens,
      )
    ).trim();
    if (!summary) throw new Error('압축 요약이 비어 있음');

    // 요약 저장과 "요약됨" 표시는 함께 성공하거나 함께 실패해야 한다 (반쪽 상태 방지)
    await this.prisma.$transaction([
      this.prisma.conversation.update({
        where: { id: conversationId },
        data: { summary },
      }),
      this.prisma.conversationTurn.updateMany({
        where: { id: { in: old.map((t) => t.id) } },
        data: { summarized: true },
      }),
    ]);
    this.logger.log(`세션 #${conversationId}: ${old.length}턴 압축`);
  }

  /** !새대화 — 진행 중 세션을 이어받기 없이 닫는다 */
  async reset(key: string): Promise<boolean> {
    const r = await this.prisma.conversation.updateMany({
      where: { channelId: key, closedAt: null },
      data: { closedAt: new Date() },
    });
    return r.count > 0;
  }

  /** 끝나는 세션을 한 줄로. 실패하면 null (새 세션은 맥락 없이 시작할 뿐) */
  private async carryOver(
    conversationId: number,
    summary: string | null,
  ): Promise<string | null> {
    try {
      const turns = await this.prisma.conversationTurn.findMany({
        where: { conversationId, summarized: false },
        orderBy: { id: 'asc' },
        take: 40,
      });
      if (!turns.length && !summary) return null;
      const body = `${summary ? `요약:\n${summary}\n\n` : ''}대화:\n${transcript(turns)}`;
      const line = (
        await this.llm.complete(
          CARRY_SYSTEM,
          body,
          settings.conversation.carryMaxTokens,
        )
      ).trim();
      return line || null;
    } catch (e) {
      this.logger.warn(
        `세션 #${conversationId} 이어받기 요약 실패: ${errorMessage(e)}`,
      );
      return null;
    }
  }
}
