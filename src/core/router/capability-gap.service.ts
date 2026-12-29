import { Injectable } from '@nestjs/common';
import type { TopicChannel } from '../io/io.types';
import { Classification } from './router.types';

export interface CapabilityGap {
  userId: string;
  /** Annie 가 #메인 에 쓴 원문 */
  text: string;
  classification: Classification;
  /** 원문 메시지 링크 */
  sourceUrl: string;
}

/**
 * ★ 2단계 훅 — "처리할 코드가 없는 요청".
 * 지금(1단계): 요청을 주제 채널(#개발/#리서치)에 접수 카드로 남기기만 한다.
 * 2단계: 여기서 LLM 이 작업 명세를 정리 → Yes/No 승인 → 헤드리스 Claude Code 가 브랜치에서 구현.
 * RouterService 는 handle() 시그니처만 알면 되므로, 2단계는 이 파일 안쪽만 바꾸면 된다.
 */
@Injectable()
export class CapabilityGapService {
  /** 접수 카드를 올리고 그 메시지 링크를 반환 */
  async handle(gap: CapabilityGap, target: TopicChannel): Promise<string> {
    const { intent, summary } = gap.classification;
    await target.send(
      [
        `🧩 **아직 처리할 코드가 없는 요청** (${intent})`,
        `요청: ${summary || '(요약 없음)'}`,
        `원문: ${gap.text.slice(0, 1000)}`,
        `출처: ${gap.sourceUrl}`,
        '',
        '_다음 단계에서 이 자리에 작업 명세 + 승인 버튼이 붙을 예정이에요._',
      ].join('\n'),
    );
    return target.firstUrl ?? '';
  }
}
