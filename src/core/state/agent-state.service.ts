import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';

/** 봇 장기 상태 (JSON key-value). E유형(커리큘럼·학습비서·매매패턴)용 */
@Injectable()
export class AgentStateService {
  constructor(private readonly prisma: PrismaService) {}

  async get<T>(
    agentId: string,
    userId: string,
    key: string,
  ): Promise<T | null> {
    const row = await this.prisma.agentState.findUnique({
      where: { agentId_userId_key: { agentId, userId, key } },
    });
    return row ? (JSON.parse(row.value) as T) : null;
  }

  async set<T>(agentId: string, userId: string, key: string, value: T) {
    const json = JSON.stringify(value);
    await this.prisma.agentState.upsert({
      where: { agentId_userId_key: { agentId, userId, key } },
      create: { agentId, userId, key, value: json },
      update: { value: json },
    });
  }

  async delete(agentId: string, userId: string, key: string) {
    await this.prisma.agentState.deleteMany({
      where: { agentId, userId, key },
    });
  }
}
