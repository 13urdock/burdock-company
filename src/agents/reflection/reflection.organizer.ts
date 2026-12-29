import { Injectable } from '@nestjs/common';
import { LlmService } from '../../infra/llm/llm.service';
import { REFLECTION_SYSTEM, buildReflectionUser } from './reflection.prompt';
import {
  CATEGORIES,
  Category,
  DraftReflection,
  OrganizeResult,
} from './reflection.types';
import { settings } from '../../config/settings';

/** 하루치 메모 → 구조화된 회고 (LLM). 파싱 실패 시 1회 재시도 후 예외. */
@Injectable()
export class ReflectionOrganizer {
  constructor(private readonly llm: LlmService) {}

  /**
   * previous: 사용자가 마지막으로 본 정리 결과 (번호 지시 해석용)
   * chat: 정리 대기 중 사용자가 한 말 (F-3). 메모가 아니라 피드백으로 다룬다.
   */
  async organize(
    entries: { content: string }[],
    opts: { previous?: OrganizeResult; chat?: string[] } = {},
  ): Promise<OrganizeResult> {
    const hasPrevious = !!opts.previous?.reflections.length;
    if (entries.length === 0 && !hasPrevious)
      return { reflections: [], followUps: [] };

    return this.llm.completeJson(
      REFLECTION_SYSTEM,
      buildReflectionUser(entries, {
        previous: opts.previous?.reflections,
        chat: opts.chat,
      }),
      validateOrganizeResult,
      1,
      settings.reflection.maxTokens, // 항목마다 해결/상황·액션까지 쓰므로 여유 있게 (한국어는 토큰을 많이 씀)
    );
  }
}

/** LLM 출력 검증. 형식이 틀리면 예외(→ completeJson 재시도). */
export function validateOrganizeResult(obj: unknown): OrganizeResult {
  if (!obj || typeof obj !== 'object') throw new Error('JSON 객체가 아님');
  const o = obj as {
    reflections?: unknown;
    followUps?: unknown;
  };
  if (!Array.isArray(o.reflections)) throw new Error('reflections 배열이 없음');

  const reflections: DraftReflection[] = o.reflections
    .filter(
      (r: any) =>
        r && typeof r.what === 'string' && CATEGORIES.includes(r.category),
    )
    .map((r: any) => ({
      // 제목이 빠져도 저장이 막히지 않게 what 앞부분으로 대체
      title:
        typeof r.title === 'string' && r.title.trim()
          ? r.title.trim().slice(0, 100)
          : r.what.trim().slice(0, 30),
      what: r.what.trim(),
      category: r.category as Category,
      tags: Array.isArray(r.tags)
        ? r.tags.map((t: any) => String(t).trim()).filter(Boolean)
        : [],
      situation: typeof r.situation === 'string' ? r.situation.trim() : '',
      action: typeof r.action === 'string' ? r.action.trim() : '',
    }));

  const followUps: string[] = Array.isArray(o.followUps)
    ? o.followUps.map((q: any) => String(q).trim()).filter(Boolean)
    : [];

  return { reflections, followUps };
}
