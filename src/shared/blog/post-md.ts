/**
 * 블로그 원고(.md) 파서. 순수 함수만 (폴더는 post-store.ts)
 *
 * 원고 형식(Annie 작성 규칙):
 *   제목:
 *   <제목 한 줄>
 *
 *   본문:
 *   <본문 — 한 줄 = 에디터 문단 1개, 빈 줄 = 빈 문단>
 *
 *   해시태그:
 *   #태그1 #태그2 ...
 *
 *   '해시태그:' 는 뒤에 #태그만 이어질 때만 태그 칸으로 본다. 본문 중간의 '태그: ...' 줄은 본문이다.
 *
 * 본문 표기:
 *   (b)문장(b)            → 볼드 (상단 툴바 B)
 *   **문장**              → 볼드 (마크다운 표기도 허용 — 에디터에 ** 글자로 들어가지 않게)
 *   (분홍)문장(분홍)       → 해당 색 파스텔 하이라이트 (COLOR_MAP 에 있는 이름만)
 *   (인용구N)문장         → 그 줄 전체를 N번 인용구 스타일로 (1~6). 줄 안의 볼드·색 표시는 지운다
 *   [이미지N - 메모]       → 이미지 자리. 다음 줄 '검색 키워드: ...' 가 이미지 지시
 *      검색 키워드: 코스피 전광판          → Unsplash 에서 고름
 *      검색 키워드: 직접 제작 — 비교표 ...  → AI 가 인포그래픽 제작 ('검색 키워드:' 는 없어도 된다)
 *      위치: "앞 문단 첫머리"               → 사람이 보는 표시. 네이버에는 안 들어간다
 *   [광고], [링크1 - ...] 등 나머지 [..] 줄 → 글자 그대로 둠(나중에 직접 교체할 자리 표시)
 */
// 네이버 에디터 배경색 팔레트에 실제로 있는 값만 써야 클릭이 된다(data/format-bgcolor.html 에서 확인).
export const COLOR_MAP: Record<string, string> = {
  주황: '#ffe3c8',
  노랑: '#fff8b2',
  연두: '#e3fdc8',
  하늘: '#bdfbfa',
  분홍: '#fdd5f5',
};

// 인용구 번호 → 네이버 quotation-layout data-value (에디터 메뉴 순서와 동일)
export const QUOTE_STYLES = [
  'default',
  'quotation_line',
  'quotation_bubble',
  'quotation_underline',
  'quotation_postit',
  'quotation_corner',
];

export interface Seg {
  text: string;
  bold?: boolean;
  color?: string;
}
export type BodyBlock =
  | { type: 'line'; segs: Seg[]; plain: string }
  | { type: 'quote'; style: string; text: string }
  | {
      type: 'image';
      slot: number;
      memo: string;
      mode: 'search' | 'make';
      keyword: string;
    };

export interface ParsedPost {
  title: string;
  blocks: BodyBlock[];
  tags: string[];
  plainBody: string; // AI 에게 문맥으로 줄 마크 없는 본문
}

const isBold = (tag: string) => tag === 'b' || tag === 'B';

/** (b)..(b), (분홍)..(분홍) 를 겹친 것까지 읽는다. 짝이 없거나 모르는 표시는 글자 그대로 */
export function parseInline(text: string, base: Omit<Seg, 'text'> = {}): Seg[] {
  const out: Seg[] = [];
  const push = (seg: Seg) => {
    if (!seg.text) return;
    const last = out.at(-1);
    if (last && !!last.bold === !!seg.bold && last.color === seg.color)
      last.text += seg.text;
    else out.push({ ...seg });
  };

  let done = 0; // 여기까지 out 에 넣었다
  for (const m of text.matchAll(/\(([^()\s]{1,4})\)/g)) {
    const [mark, tag] = m;
    if (m.index < done) continue; // 이미 처리한 짝의 안쪽이나 닫는 표시
    if (!isBold(tag) && !COLOR_MAP[tag]) continue;
    const inner = m.index + mark.length;
    const end = text.indexOf(mark, inner + 1);
    if (end < 0) continue;
    push({ text: text.slice(done, m.index), ...base });
    const style = isBold(tag) ? { bold: true } : { color: COLOR_MAP[tag] };
    parseInline(text.slice(inner, end), { ...base, ...style }).forEach(push);
    done = end + mark.length;
  }
  push({ text: text.slice(done), ...base });
  return out;
}

/** 마크다운 **굵게** → (b)굵게(b). 네이버 에디터는 마크다운을 모르므로 B 버튼으로 적용해야 함 */
export const mdBoldToTag = (s: string) =>
  s.replace(/\*\*(.+?)\*\*/g, '(b)$1(b)');
/** 서식을 못 거는 곳(제목·인용구)에서는 표시만 지우고 글자만 남긴다 */
const plainText = (s: string) =>
  parseInline(mdBoldToTag(s))
    .map((x) => x.text)
    .join('');

/** i 다음의 빈 줄이 아닌 줄 번호 */
function nextLine(lines: string[], i: number): number {
  do i++;
  while (i < lines.length && !lines[i].trim());
  return i;
}

const TAGS_HEADER = /^(?:해시)?태그\s*:/;
const onlyTags = (s: string) => /^(?:#[^\s#]+\s*)*$/.test(s.trim());

export function parsePostMd(md: string): ParsedPost {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let section: 'none' | 'title' | 'body' = 'none';
  let title = '';
  const body: string[] = [];
  const tags: string[] = [];

  for (const [i, raw] of lines.entries()) {
    const t = raw.trim();
    if (section === 'none' && /^제목\s*:/.test(t)) {
      section = 'title';
      title = plainText(t.replace(/^제목\s*:/, '').trim());
    } else if (section !== 'body' && /^본문\s*:/.test(t)) {
      section = 'body';
    } else if (section === 'title') {
      if (t && !title) title = plainText(t);
    } else if (section === 'body') {
      const rest = [t.replace(TAGS_HEADER, ''), ...lines.slice(i + 1)];
      if (TAGS_HEADER.test(t) && rest.every(onlyTags)) {
        tags.push(...(rest.join('\n').match(/#[^\s#]+/g) ?? []));
        break;
      }
      body.push(raw.trimEnd());
    }
  }
  // 앞뒤 빈 줄 제거
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body[body.length - 1].trim()) body.pop();

  const blocks: BodyBlock[] = [];
  for (let i = 0; i < body.length; i++) {
    const line = body[i];
    const img = line.trim().match(/^\[이미지\s*(\d+)\s*(?:[-–—:]\s*(.*))?\]$/);
    if (img) {
      // 뒤따르는 '위치: …' 는 사람이 보는 표시라 건너뛴다. 사이에 빈 줄이 있어도 된다
      let at = nextLine(body, i);
      if (/^위치\s*:/.test(body[at]?.trim() ?? '')) {
        i = at;
        at = nextLine(body, i);
      }
      const next = body[at]?.trim() ?? '';
      const kw =
        next.match(/^검색\s*키워드\s*:\s*(.*)$/) ??
        next.match(/^(직접\s*제작.*)$/);
      let keyword = kw ? kw[1].trim() : '';
      if (kw) i = at;
      const make = /^직접\s*제작/.test(keyword);
      if (make) keyword = keyword.replace(/^직접\s*제작\s*[-–—:]?\s*/, '');
      blocks.push({
        type: 'image',
        slot: +img[1],
        memo: (img[2] ?? '').trim(),
        mode: make ? 'make' : 'search',
        keyword,
      });
      continue;
    }
    const q = line.trim().match(/^\(인용구\s*(\d)\)\s*(.+)$/);
    if (q) {
      const n = +q[1];
      blocks.push({
        type: 'quote',
        style: QUOTE_STYLES[n - 1] ?? 'default',
        text: plainText(q[2].trim()),
      });
      continue;
    }
    const segs = parseInline(mdBoldToTag(line));
    blocks.push({
      type: 'line',
      segs,
      plain: segs.map((s) => s.text).join(''),
    });
  }

  const plainBody = blocks
    .map((b) =>
      b.type === 'line'
        ? b.plain
        : b.type === 'quote'
          ? `【${b.text}】`
          : `[이미지${b.slot}: ${b.mode === 'make' ? '제작 — ' : ''}${b.keyword}]`,
    )
    .join('\n');
  return { title, blocks, tags, plainBody };
}
