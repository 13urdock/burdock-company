import { Injectable } from '@nestjs/common';
import { LlmService } from '../../infra/llm/llm.service';
import { REFLECTION_SYSTEM, buildReflectionUser } from './reflection.prompt';
import {
  CATEGORIES,
  Category,
  DraftReflection,
  OrganizeResult,
} from './reflection.types';
import { asArray, isRecord, toText } from '../../shared/unknown';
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

const isCategory = (v: unknown): v is Category =>
  (CATEGORIES as readonly unknown[]).includes(v);

const trimmed = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const strings = (v: unknown) =>
  asArray(v)
    .map((x) => toText(x).trim())
    .filter(Boolean);

/** LLM 출력 검증. 형식이 틀리면 예외(→ completeJson 재시도). */
export function validateOrganizeResult(obj: unknown): OrganizeResult {
  if (!isRecord(obj)) throw new Error('JSON 객체가 아님');
  if (!Array.isArray(obj.reflections))
    throw new Error('reflections 배열이 없음');

  const reflections = asArray(obj.reflections).flatMap(
    (r): DraftReflection[] => {
      // what·category 가 틀린 항목은 버린다
      if (!isRecord(r) || typeof r.what !== 'string' || !isCategory(r.category))
        return [];
      const what = r.what.trim();
      return [
        {
          // 제목이 빠져도 저장이 막히지 않게 what 앞부분으로 대체
          title: trimmed(r.title).slice(0, 100) || what.slice(0, 30),
          what,
          category: r.category,
          tags: strings(r.tags),
          situation: trimmed(r.situation),
          action: trimmed(r.action),
        },
      ];
    },
  );
  return { reflections, followUps: strings(obj.followUps) };
}
