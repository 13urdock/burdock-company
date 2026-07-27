import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class EntriesService {
  constructor(private prisma: PrismaService) {}

  private getTodayRange() {
    const now = new Date();

    const startOfDay = new Date(now);
    startOfDay.setDate(startOfDay.getDate() - (now.getHours() < 5 ? 1 : 0));
    startOfDay.setHours(5, 0, 0, 0);

    const endOfDay = new Date(now);
    endOfDay.setDate(endOfDay.getDate() + (now.getHours() < 5 ? 0 : 1));
    endOfDay.setHours(4, 59, 59, 999);

    return { startOfDay, endOfDay };
  }

  async create(content: string) { // string: 회고 내용
    return this.prisma.entry.create({
      data: { content }
    })
  }

  // 오늘 작성된 etnries 전부 조회. 오늘의 시작: 새벽 5시
  async findToday(){
    const { startOfDay, endOfDay } = this.getTodayRange();
    
    return this.prisma.entry.findMany({
      where: {
        CreatedAt: {
          gte: startOfDay,
          lte: endOfDay
        }
      },
      orderBy: {
        CreatedAt: 'asc'
      },
    });
  }

  // 오늘 회고작성 완료 후 삭제.
  async clearToday(){
    const { startOfDay, endOfDay } = this.getTodayRange();

    return this.prisma.entry.deleteMany({
      where:{
        CreatedAt: {
          gte: startOfDay,
          lte: endOfDay,
        }
      }
    })
  }

}
