/** Discord 메시지 길이 제한(2000자)에 맞춰 줄 단위로 자른다. */
export function splitMessage(text: string, limit = 1900): string[] {
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    // 한 줄 자체가 너무 길면 강제로 자른다
    for (let i = 0; i < Math.max(line.length, 1); i += limit) {
      const piece = line.slice(i, i + limit);
      if (current.length + piece.length + 1 > limit && current) {
        chunks.push(current);
        current = '';
      }
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
