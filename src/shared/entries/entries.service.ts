import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Day } from '../../core/time/day-boundary';

/** 원시 메모의 종류. 봇마다 자기 kind 의 메모만 읽는다. */
export const ENTRY_KINDS = [
  'reflection',
  'reflection-chat', // 회고 정리 대기 중 나눈 대화 (정리 지시·추천 질문 답). 메모와 분리 (F-3)
  'trading',
  'study',
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

@Injectable()
export class EntriesService {
  constructor(private prisma: PrismaService) {}

  async create(content: string, kind: EntryKind = 'reflection') {
    return this.prisma.entry.create({
      data: { content, kind },
    });
  }

  // 해당 하루(5AM 경계)에 작성된 kind 메모 전부 조회
  async findToday(kind: EntryKind, day: Day) {
    return this.prisma.entry.findMany({
      where: {
        kind,
        CreatedAt: { gte: day.start, lte: day.end },
      },
      orderBy: { CreatedAt: 'asc' },
    });
  }

  // 정리 완료 후 해당 하루의 kind 메모 삭제
  async clearToday(kind: EntryKind, day: Day) {
    return this.prisma.entry.deleteMany({
      where: {
        kind,
        CreatedAt: { gte: day.start, lte: day.end },
      },
    });
  }

  // 실제로 정리·저장한 메모만 삭제 (대기 중 새로 들어온 메모는 남긴다)
  async deleteByIds(ids: number[]) {
    if (ids.length === 0) return { count: 0 };
    return this.prisma.entry.deleteMany({ where: { id: { in: ids } } });
  }
}
