import { Injectable } from '@nestjs/common';
import { LlmService } from '../../infra/llm/llm.service';
import { REFLECTION_SYSTEM, buildReflectionUser } from './reflection.prompt';
import {
  CATEGORIES,
  Category,
  DraftReflection,
  OrganizeResult,
} from './reflection.types';

/** 하루치 메모 → 구조화된 회고 (LLM). 파싱 실패 시 1회 재시도 후 예외. */
@Injectable()
export class ReflectionOrganizer {
  constructor(private readonly llm: LlmService) {}

  async organize(
    entries: { content: string }[],
    existingTitle?: string,
  ): Promise<OrganizeResult> {
    if (entries.length === 0)
      return { title: existingTitle ?? '', reflections: [], followUps: [] };

    return this.llm.completeJson(
      REFLECTION_SYSTEM,
      buildReflectionUser(entries, existingTitle),
      validateOrganizeResult,
      1,
    );
  }
}

/** LLM 출력 검증. 형식이 틀리면 예외(→ completeJson 재시도). */
export function validateOrganizeResult(obj: unknown): OrganizeResult {
  if (!obj || typeof obj !== 'object') throw new Error('JSON 객체가 아님');
  const o = obj as {
    title?: unknown;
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

  // title 이 빠져도 실패시키지 않고 항목에서 만든다 (저장 자체가 막히지 않게)
  const title =
    typeof o.title === 'string' && o.title.trim()
      ? o.title.trim()
      : reflections
          .slice(0, 2)
          .map((r) => r.what)
          .join(' · ')
          .slice(0, 40);

  return { title, reflections, followUps };
}
