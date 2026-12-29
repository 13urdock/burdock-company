import { DAILY_CATEGORIES } from '../../infra/notion/notion.map';

export interface EditableItem {
  title: string;
  category: string;
  tags: string[];
  text: string; // 내용 (회고 한 줄)
  situation: string; // 해결 / 상황 ('' = 없음)
  action: string; // 액션 ('' = 없음)
}

export const EDIT_SYSTEM_PROMPT = `너는 Annie 의 회고 항목 편집기다. 저장된 회고 항목 1개(JSON)와 Annie 의 수정 지시를 받아, 지시를 반영한 항목 전체를 JSON 으로 돌려준다.

규칙:
- 지시가 말한 칸만 바꾼다. 지시와 상관없는 칸은 글자 하나도 바꾸지 않고 그대로 둔다.
- 지시문 자체("~로 바꿔줘", "~ 추가해")를 본문에 넣지 않는다. 지시가 뜻하는 내용만 반영한다.
- 지시에 없는 사실을 지어내지 않는다.
- category 는 ${DAILY_CATEGORIES.join(' / ')} 중 하나 (keep=잘한 것, learned=배운 것, problem=문제).
- title 은 짧은 명사구 (20~30자, 문장 아님).
- 칸을 비우라는 지시면 "" 로.

JSON 만 출력한다. 코드펜스·설명 금지.
{"title": "...", "category": "...", "tags": ["..."], "text": "...", "situation": "...", "action": "..."}`;

export function buildEditUserMessage(
  item: EditableItem,
  instruction: string,
): string {
  return `<항목>\n${JSON.stringify(item, null, 2)}\n</항목>\n\n<수정_지시>\n${instruction}\n</수정_지시>`;
}

/** LLM JSON 검증. 틀리면 throw → completeJson 이 한 번 더 묻는다 */
export function validateEditedItem(v: unknown): EditableItem {
  if (!v || typeof v !== 'object') throw new Error('JSON 객체가 아님');
  const o = v as Record<string, unknown>;
  const str = (k: string) => {
    const x = o[k];
    if (typeof x !== 'string') throw new Error(`${k} 가 문자열이 아님`);
    return x.trim();
  };
  const item: EditableItem = {
    title: str('title'),
    category: str('category'),
    tags: Array.isArray(o.tags)
      ? o.tags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim())
          .filter(Boolean)
      : [],
    text: str('text'),
    situation: str('situation'),
    action: str('action'),
  };
  if (!item.title) throw new Error('title 이 비었음');
  if (!item.text) throw new Error('text(내용)가 비었음');
  if (!DAILY_CATEGORIES.includes(item.category))
    throw new Error(`알 수 없는 category: ${item.category}`);
  return item;
}

const FIELD_LABEL: Record<keyof EditableItem, string> = {
  title: '제목',
  category: '분류',
  tags: '태그',
  text: '내용',
  situation: '해결 / 상황',
  action: '액션',
};

/** 바뀐 칸만 "칸: 전 → 후" 로. 바뀐 게 없으면 빈 배열 */
export function diffItems(before: EditableItem, after: EditableItem): string[] {
  const show = (v: string | string[]) =>
    Array.isArray(v) ? (v.length ? v.join(', ') : '(없음)') : v || '(없음)';
  return (Object.keys(FIELD_LABEL) as (keyof EditableItem)[])
    .filter((k) => show(before[k]) !== show(after[k]))
    .map(
      (k) =>
        `**${FIELD_LABEL[k]}**\n> 전: ${show(before[k])}\n> 후: ${show(after[k])}`,
    );
}
