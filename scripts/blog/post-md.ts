/**
 * 블로그 원고(.md) 파서 + src/blog 폴더 정리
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
 * 본문 표기:
 *   (b)문장(b)            → 볼드 (상단 툴바 B)
 *   **문장**              → 볼드 (마크다운 표기도 허용 — 에디터에 ** 글자로 들어가지 않게)
 *   (분홍)문장(분홍)       → 해당 색 파스텔 하이라이트 (COLOR_MAP 에 있는 이름만)
 *   (인용구N)문장         → 그 줄 전체를 N번 인용구 스타일로 (1~6)
 *   [이미지N - 메모]       → 이미지 자리. 다음 줄 '검색 키워드: ...' 가 이미지 지시
 *      검색 키워드: 코스피 전광판          → Unsplash 에서 고름
 *      검색 키워드: 직접 제작 — 비교표 ...  → AI 가 인포그래픽 제작
 *   [광고], [링크1 - ...] 등 나머지 [..] 줄 → 글자 그대로 둠(나중에 직접 교체할 자리 표시)
 */
import * as fs from 'fs';
import * as path from 'path';

// 네이버 에디터 배경색 팔레트에 실제로 있는 값만 써야 클릭이 된다(data/format-bgcolor.html 에서 확인).
export const COLOR_MAP: Record<string, string> = {
  주황: '#ffe3c8',
  노랑: '#fff8b2',
  연두: '#e3fdc8',
  하늘: '#bdfbfa',
  분홍: '#fdd5f5',
};

// 인용구 번호 → 네이버 quotation-layout data-value (에디터 메뉴 순서와 동일)
export const QUOTE_STYLES = ['default', 'quotation_line', 'quotation_bubble', 'quotation_underline', 'quotation_postit', 'quotation_corner'];

export interface Seg { text: string; bold?: boolean; color?: string }
export type BodyBlock =
  | { type: 'line'; segs: Seg[]; plain: string }
  | { type: 'quote'; style: string; text: string }
  | { type: 'image'; slot: number; memo: string; mode: 'search' | 'make'; keyword: string };

export interface ParsedPost {
  title: string;
  blocks: BodyBlock[];
  tags: string[];
  plainBody: string; // AI 에게 문맥으로 줄 마크 없는 본문
}

/** (b)..(b), (분홍)..(분홍) 를 재귀적으로 파싱 */
export function parseInline(text: string, base: Omit<Seg, 'text'> = {}): Seg[] {
  const re = /\(([^()\s]{1,4})\)(.+?)\(\1\)/;
  const out: Seg[] = [];
  let rest = text;
  while (rest) {
    const m = rest.match(re);
    const tag = m?.[1];
    const known = tag && (tag === 'b' || tag === 'B' || COLOR_MAP[tag]);
    if (!m || !known) {
      // 짝이 없거나 모르는 태그 → 그대로 둠. 모르는 태그면 그 지점 이후를 계속 탐색
      if (m && !known) {
        const cut = (m.index ?? 0) + m[0].length;
        out.push({ text: rest.slice(0, cut), ...base });
        rest = rest.slice(cut);
        continue;
      }
      out.push({ text: rest, ...base });
      break;
    }
    if (m.index) out.push({ text: rest.slice(0, m.index), ...base });
    const style = tag === 'b' || tag === 'B' ? { ...base, bold: true } : { ...base, color: COLOR_MAP[tag!] };
    out.push(...parseInline(m[2], style));
    rest = rest.slice(m.index! + m[0].length);
  }
  // 같은 스타일 이웃끼리 합치고 빈 조각 제거
  return out.filter((s) => s.text).reduce<Seg[]>((acc, s) => {
    const p = acc[acc.length - 1];
    if (p && !!p.bold === !!s.bold && p.color === s.color) p.text += s.text;
    else acc.push({ ...s });
    return acc;
  }, []);
}

/** 마크다운 **굵게** → (b)굵게(b). 네이버 에디터는 마크다운을 모르므로 B 버튼으로 적용해야 함 */
export const mdBoldToTag = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '(b)$1(b)');
/** 서식을 못 거는 곳(제목·인용구)에서는 ** 표시만 지움 */
const stripMdBold = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1');

export function parsePostMd(md: string): ParsedPost {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let section: 'none' | 'title' | 'body' | 'tags' = 'none';
  let title = '';
  const body: string[] = [];
  const tags: string[] = [];

  for (const raw of lines) {
    const t = raw.trim();
    if (/^제목\s*:/.test(t)) { section = 'title'; const v = t.replace(/^제목\s*:/, '').trim(); if (v) title = v; continue; }
    if (/^본문\s*:/.test(t)) { section = 'body'; continue; }
    if (/^(해시)?태그\s*:/.test(t)) { section = 'tags'; continue; }
    if (section === 'title') { if (t && !title) title = stripMdBold(t); continue; }
    if (section === 'tags') { tags.push(...(t.match(/#[^\s#]+/g) ?? [])); continue; }
    if (section === 'body') body.push(raw.replace(/\s+$/, ''));
  }
  // 앞뒤 빈 줄 제거
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body[body.length - 1].trim()) body.pop();

  const blocks: BodyBlock[] = [];
  for (let i = 0; i < body.length; i++) {
    const line = body[i];
    const img = line.trim().match(/^\[이미지\s*(\d+)\s*(?:[-–—:]\s*(.*))?\]$/);
    if (img) {
      const next = (body[i + 1] ?? '').trim();
      const kw = next.match(/^검색\s*키워드\s*:\s*(.*)$/);
      let keyword = kw ? kw[1].trim() : '';
      if (kw) i++;
      const make = /^직접\s*제작/.test(keyword);
      if (make) keyword = keyword.replace(/^직접\s*제작\s*[-–—:]?\s*/, '');
      blocks.push({ type: 'image', slot: +img[1], memo: (img[2] ?? '').trim(), mode: make ? 'make' : 'search', keyword });
      continue;
    }
    const q = line.trim().match(/^\(인용구\s*(\d)\)\s*(.+)$/);
    if (q) {
      const n = +q[1];
      blocks.push({ type: 'quote', style: QUOTE_STYLES[n - 1] ?? 'default', text: stripMdBold(q[2].trim()) });
      continue;
    }
    const segs = parseInline(mdBoldToTag(line));
    blocks.push({ type: 'line', segs, plain: segs.map((s) => s.text).join('') });
  }

  const plainBody = blocks
    .map((b) => (b.type === 'line' ? b.plain : b.type === 'quote' ? `【${b.text}】` : `[이미지${b.slot}: ${b.mode === 'make' ? '제작 — ' : ''}${b.keyword}]`))
    .join('\n');
  return { title, blocks, tags, plainBody };
}

// ───────────── src/blog 폴더 정리 ─────────────

export const BLOG_DIR = path.resolve(process.cwd(), 'src', 'blog');

/** src/blog 바로 아래 놓인 *.md 를 같은 이름 폴더/post.md 로 옮긴다. (글 1편 = 폴더 1개) */
export function normalizeLooseMarkdown(blogDir = BLOG_DIR): string[] {
  if (!fs.existsSync(blogDir)) return [];
  const moved: string[] = [];
  for (const f of fs.readdirSync(blogDir)) {
    if (!f.toLowerCase().endsWith('.md') || f.startsWith('_') || f.startsWith('.')) continue;
    const src = path.join(blogDir, f);
    if (!fs.statSync(src).isFile()) continue;
    const dir = path.join(blogDir, f.replace(/\.md$/i, ''));
    if (fs.existsSync(path.join(dir, 'post.md'))) {
      console.log(`  [경고] ${f}: 같은 이름 폴더에 post.md 가 이미 있어 옮기지 않음`);
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(src, path.join(dir, 'post.md'));
    moved.push(path.basename(dir));
    console.log(`  [정리] ${f} → ${path.basename(dir)}/post.md`);
  }
  return moved;
}

/** 처리 대상 글 폴더 목록 ('_' '.' 로 시작하는 폴더 제외) */
export function listPostDirs(blogDir = BLOG_DIR, only?: string): string[] {
  if (!fs.existsSync(blogDir)) return [];
  return fs
    .readdirSync(blogDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
    .map((d) => d.name)
    .filter((n) => !only || n === only)
    .sort()
    .map((n) => path.join(blogDir, n));
}

// ───────────── 이미지 매니페스트 (blog-images 가 쓰고, write-post 가 읽음) ─────────────

export interface ImageManifest {
  thumbnail?: { file: string; source: string; credit?: string };
  slots: Record<string, { file: string; source: 'unsplash' | 'generated'; credit?: string; query?: string }>;
}
export const MANIFEST = 'images.json';

export function readManifest(dir: string): ImageManifest {
  const p = path.join(dir, MANIFEST);
  if (!fs.existsSync(p)) return { slots: {} };
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return { slots: {} }; }
}
export function writeManifest(dir: string, m: ImageManifest) {
  fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(m, null, 2), 'utf8');
}
