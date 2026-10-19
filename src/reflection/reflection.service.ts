import { Injectable } from '@nestjs/common';
import { LlmService } from '../llm/llm.service';

export type Category = 'keep' | 'learned' | 'problem';

export interface DraftReflection {
  what: string; // 다듬어진 회고 한 줄
  category: Category; // keep(잘한 점) / learned(배운 점) / problem(이슈)
  tags: string[]; // 여러 개 가능
}

export interface OrganizeResult {
  reflections: DraftReflection[];
  followUps: string[]; // 내용이 얕을 때 되묻는 질문들 (없으면 빈 배열)
}

const CATEGORIES: Category[] = ['keep', 'learned', 'problem'];

const SYSTEM = `당신은 사용자의 하루 회고를 정리하는 도우미입니다.
사용자가 하루 동안 디스코드에 자유롭게 적어둔 메모들이 입력으로 들어옵니다.

할 일:
1. 메모들을 의미 단위로 나눠 "여러 개"의 회고 항목으로 정리합니다. (한 메모에 여러 내용이 섞여 있으면 쪼갭니다)
2. 각 항목을 다음 셋 중 하나로 분류합니다:
   - keep: 사용자가 잘한 점 / 유지할 점
   - learned: 배운 점 / 깨달은 점
   - problem: 오늘 있었던 이슈 / 문제
3. 각 항목의 what 은 사용자의 날것 문장을 간결하고 명확하게 다듬은 "한 줄"로 만듭니다. 사실을 지어내지 마세요.
4. 각 항목에 어울리는 태그를 1~3개 답니다. (예: 개발, 학습, 건강, 감정 등 내용 기반)
5. 어떤 항목이 사용자의 "생각"이나 "배운 점"이 더 있어야 의미가 살 것 같은데 지금은 얕다면,
   그 부분을 채우도록 되묻는 질문을 followUps 에 담습니다. (억지로 만들지 말고, 정말 필요할 때만)

반드시 아래 JSON "만" 출력하세요. 설명·코드펜스 없이 순수 JSON:
{
  "reflections": [
    { "what": "문자열", "category": "keep|learned|problem", "tags": ["문자열", ...] }
  ],
  "followUps": ["질문 문자열", ...]
}`;

@Injectable()
export class ReflectionService {
  constructor(private readonly llm: LlmService) {}

  async organize(entries: { content: string }[]): Promise<OrganizeResult> {
    if (entries.length === 0) return { reflections: [], followUps: [] };

    const user =
      '다음은 오늘의 메모들입니다:\n' +
      entries.map((e, i) => `${i + 1}. ${e.content}`).join('\n');

    const raw = await this.llm.complete(SYSTEM, user);
    return this.parse(raw);
  }

  /** LLM 출력 JSON 파싱 + 검증. 실패하면 빈 결과(호출부에서 재시도 유도). */
  private parse(raw: string): OrganizeResult {
    try {
      const cleaned = raw
        .trim()
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
      const obj = JSON.parse(cleaned);

      const reflections: DraftReflection[] = Array.isArray(obj.reflections)
        ? obj.reflections
            .filter(
              (r: any) =>
                r &&
                typeof r.what === 'string' &&
                CATEGORIES.includes(r.category),
            )
            .map((r: any) => ({
              what: r.what.trim(),
              category: r.category as Category,
              tags: Array.isArray(r.tags)
                ? r.tags.map((t: any) => String(t).trim()).filter(Boolean)
                : [],
            }))
        : [];

      const followUps: string[] = Array.isArray(obj.followUps)
        ? obj.followUps.map((q: any) => String(q).trim()).filter(Boolean)
        : [];

      return { reflections, followUps };
    } catch {
      return { reflections: [], followUps: [] };
    }
  }
}
