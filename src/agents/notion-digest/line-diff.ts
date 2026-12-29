/**
 * 줄 단위 비교 (순수 함수). 이전 본문에 없던 줄 = 추가, 이전엔 있었는데 사라진 줄 = 삭제.
 * 같은 줄이 여러 번 나오면 개수로 센다. 순서 이동은 변화로 보지 않는다 (요약 용도라 충분).
 */
export function lineDiff(
  before: string[],
  after: string[],
): { added: string[]; removed: string[] } {
  const count = (lines: string[]) => {
    const m = new Map<string, number>();
    for (const l of lines.map((x) => x.trim()).filter(Boolean))
      m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const b = count(before);
  const a = count(after);
  const added: string[] = [];
  const removed: string[] = [];
  for (const l of after.map((x) => x.trim()).filter(Boolean)) {
    const left = b.get(l) ?? 0;
    if (left > 0) b.set(l, left - 1);
    else added.push(l);
  }
  for (const l of before.map((x) => x.trim()).filter(Boolean)) {
    const left = a.get(l) ?? 0;
    if (left > 0) a.set(l, left - 1);
    else removed.push(l);
  }
  return { added, removed };
}

/** 메시지·프롬프트에 넣을 때 길이 제한 */
export function clip(
  lines: string[],
  maxLines: number,
  maxChars = 200,
): string[] {
  const out = lines
    .slice(0, maxLines)
    .map((l) => (l.length > maxChars ? `${l.slice(0, maxChars)}…` : l));
  if (lines.length > maxLines) out.push(`… 외 ${lines.length - maxLines}줄`);
  return out;
}
