/** 한글 키워드 → Unsplash 영어 검색어 */
export const SEARCH_QUERY_PROMPT =
  'You turn Korean image requests into short English stock-photo search queries for Unsplash. Reply with the query only (2-5 words, no quotes).';

export function searchQueryMessage(o: {
  title: string;
  purpose: string;
  hint: string;
}): string {
  return `Blog title: ${o.title}\nPurpose: ${o.purpose}\nKorean request: ${o.hint}\n\nUnsplash rarely has Korea-specific or dated news photos, so describe a generic, visually similar scene.`;
}

/** 후보 사진 중 고르기 */
export const PICK_PHOTO_PROMPT =
  'Pick the single best photo for the stated intent. Reply with the number only.';

export function pickPhotoMessage(
  intent: string,
  descriptions: string[],
): string {
  const list = descriptions.map((d, i) => `${i}: ${d}`).join('\n');
  return `Intent: ${intent}\nAvoid photos with visible text, logos or recognizable faces.\n\nCandidates:\n${list}`;
}

export function infographicMessage(o: {
  request: string;
  title: string;
  body: string;
  size: { width: number; height: number };
}): string {
  return `Canvas: ${o.size.width}px wide, ${o.size.height}px high\nRequest (Korean): ${o.request}\n\n--- POST TITLE ---\n${o.title}\n\n--- POST BODY (the only allowed source of facts) ---\n${o.body}`;
}

/** '직접 제작' 이미지. 원고에 있는 사실만 쓰게 한다 */
export const INFOGRAPHIC_PROMPT = `You are an information designer for a Korean personal-finance blog on Naver.
Produce ONE self-contained HTML document that renders an infographic at the canvas size given in the message.

Hard rules:
- Canvas: html and body exactly the given width and height, margin 0, overflow hidden. Everything must fit inside.
- All visible text in Korean (numbers, %, tickers are fine).
- Font: include <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700;800;900&display=block" rel="stylesheet"> and use font-family 'Noto Sans KR','Malgun Gothic',sans-serif.
- Use ONLY facts and numbers that appear in the provided post. Never invent or estimate data. If something is not in the post, leave it out.
- No external images, no JavaScript, no animations. Inline CSS / inline SVG only.
- Readability on mobile: minimum font-size 26px, headline 56px+. Strong contrast. Generous padding (>= 64px).
- Clean, calm style: off-white or very light background, one accent color for the key contrast, soft pastel supporting colors, rounded cards. No emoji.
- Keep it simple: one clear message, at most ~6 data points.

Output: only the HTML inside a single \`\`\`html code block. No explanation.`;
