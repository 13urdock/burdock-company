/**
 * 네이버 블로그 일괄 작성 → 임시저장 → 알림 → 폴더 삭제 (standalone)
 *
 * 입력 구조: 글 1편 = 폴더 1개
 *   src/blog/
 *     2026-10-15-kospi.md         ← 원고만 넣어도 됨. 실행 시 2026-10-15-kospi/post.md 로 자동 정리
 *     2026-10-15-kospi/
 *       post.md                   ← 원고 (형식: scripts/blog/post-md.ts 상단 주석)
 *       thumbnail.png             ← blog-images.ts 가 만듦 → 본문 맨 앞(대표 이미지)
 *       image1.jpg, image2.png    ← [이미지1], [이미지2] 자리에 들어감 (images.json 참고)
 *     _template/                  ← '_' 또는 '.' 로 시작하는 폴더는 건너뜀
 *   (구 형식 post.json 도 계속 지원)
 *
 * 원고 표기 → 에디터 서식:
 *   (b)문장(b) 볼드 / (분홍)문장(분홍) 파스텔 하이라이트 / (인용구N)줄 → N번 인용구
 *   [광고] [링크..] 같은 표시는 글자 그대로 남김(직접 교체). 이미지 파일이 없으면 [이미지N - ..] 글자로 남김.
 *
 * 흐름:
 *   1) 폴더 검증(제목·본문 없으면 그 글은 시작 안 함)
 *   2) 브라우저·탭 1개로 순서대로: 작성 → 서식 → 본문 가운데 정렬 → 임시저장(카운트 증가로 성공 확인)
 *      → 같은 탭에서 바로 다음 글쓰기 (글마다 세션을 새로 불러오지 않음)
 *   3) 전체 결과를 Discord(DISCORD_BOT_TOKEN + DISCORD_CHANNEL_ID)로 알림
 *   4) 알림이 성공하면, 임시저장 '성공한' 글의 폴더만 삭제 (--keep 이면 안 지움)
 *
 * 실행 (PowerShell, 프로젝트 루트):
 *   npx ts-node scripts/blog-images.ts                 # (먼저) 썸네일·이미지 준비
 *   npx ts-node scripts/naver-write-post.ts --dry-run  # 검증만(브라우저 X, 삭제 X)
 *   npx ts-node scripts/naver-write-post.ts --keep     # 처리하되 폴더 삭제 안 함
 *   npx ts-node scripts/naver-write-post.ts            # 전부 처리 + 성공 폴더 삭제
 *   npx ts-node scripts/naver-write-post.ts --only <폴더명>
 *
 * 선행: data/naver-session.json + .env(NAVER_BLOG_ID, DISCORD_BOT_TOKEN, DISCORD_CHANNEL_ID)
 * !! 실제 블로그에 임시저장 글이 생긴다(공개 아님).
 */
import * as fs from 'fs';
import * as path from 'path';
import { chromium, BrowserContext, Frame, Page } from 'playwright';
import { REST, Routes } from 'discord.js';
import * as dotenv from 'dotenv';
import { parsePostMd, normalizeLooseMarkdown, listPostDirs, readManifest, ImageManifest, Seg } from './blog/post-md';

dotenv.config();

const DATA = path.resolve(process.cwd(), 'data');
const BLOG_DIR = path.resolve(process.cwd(), 'src', 'blog');
const SHOT_DIR = path.join(DATA, 'blog-shots');
const SESSION_PATH = path.join(DATA, 'naver-session.json');
const BLOG_ID = process.env.NAVER_BLOG_ID;
const UNSPLASH_KEY = process.env.UNSPLASH_ACCESS_KEY;
const DISCORD_TOKEN = process.env.DISCORD_BOT_TOKEN;
const DISCORD_CHANNEL = process.env.DISCORD_CHANNEL_ID;

const ARGS = process.argv.slice(2);
const DRY_RUN = ARGS.includes('--dry-run');
const KEEP = ARGS.includes('--keep');
const ONLY = ARGS.includes('--only') ? ARGS[ARGS.indexOf('--only') + 1] : undefined;

const SEL = {
  title: '.se-documentTitle .se-text-paragraph',
  body: '.se-component.se-text .se-text-paragraph',
  para: '.se-text-paragraph',
  imageBtn: 'button[data-name="image"][data-group="documentToolbar"]',
  // 텍스트 선택 시 뜨는 플로팅(contentsToolbar) 툴바에도 같은 버튼이 있어
  // 상단 툴바(propertyToolbar)로 한정해야 셀렉터가 1개로 잡힘.
  fontSizeBtn: 'button[data-group="propertyToolbar"][data-name="font-size"]',
  fontSizeOpt: (fs: string) => `button[data-name="font-size"][data-role="option"][data-value="${fs}"]`,
  toQuote: 'button[data-group="contentsToolbar"][data-name="to-quotation"]',
  quoteLayout: (v: string) => `button[data-name="quotation-layout"][data-value="${v}"]`,
  bold: 'button[data-group="propertyToolbar"][data-name="bold"]',
  bgBtn: 'button[data-group="propertyToolbar"][data-name="background-color"]',
  bgSwatch: (hex: string) => `button.se-color-palette[data-color="${hex}"]`,
  saveBtn: 'button[data-click-area="tpb.save"]',
  saveCount: 'button[data-click-area="tpb*s.count"]',
  // 상단 툴바 '정렬 열기' 드롭다운 (data/format-fontsize.html 에서 확인)
  alignOpen: 'button[data-group="propertyToolbar"][data-name="align-drop-down-with-justify"]',
  // 열린 목록의 옵션. 옵션 덤프가 아직 없어 data-value / 클래스 두 가지로 찾음(플로팅 툴바·여는 버튼 제외)
  alignOption: (v: string) =>
    `button[data-value="${v}"]:not([data-group="contentsToolbar"]), ` +
    `button[class*="align-${v}"]:not([data-group="contentsToolbar"]):not([data-name="align-drop-down-with-justify"])`,
};
const CENTER_CLASS = 'se-text-paragraph-align-center'; // 가운데 정렬된 문단에 붙는 클래스

const HIGHLIGHT_BG = '#fff8b2'; // 연한 노랑
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp)$/i;

type Block = any;
interface PostJob {
  name: string;       // 폴더 이름
  dir: string;        // 폴더 절대경로
  title: string;
  blocks: Block[];
  errors: string[];   // 검증 단계 오류(있으면 작성 안 함)
  warnings: string[]; // 작성은 하되 알려줄 것(이미지 없음 등)
  thumbnail?: string; // 본문 맨 앞에 넣을 썸네일(대표 이미지)
}
interface PostResult {
  job: PostJob;
  saved: boolean;
  note?: string;
}

async function getEditorFrame(page: Page, timeoutMs = 30000): Promise<Frame> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = page.frames().find((f) => f.url().includes('PostWriteForm.naver'));
    if (frame && (await frame.locator(SEL.title).count().catch(() => 0)) > 0) return frame;
    await page.waitForTimeout(500);
  }
  throw new Error('에디터 프레임(PostWriteForm)을 못 찾음.');
}

const WRITE_URL = () => `https://blog.naver.com/${BLOG_ID}?Redirect=Write&`;

/** 글쓰기 화면을 연다. 네이버 '네트워크 환경이 불안정합니다' 차단 페이지면 20초 쉬고 1번 더. */
async function openEditor(page: Page): Promise<Frame> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    await page.goto(WRITE_URL(), { waitUntil: 'domcontentloaded' });
    try {
      return await getEditorFrame(page);
    } catch (e: any) {
      let blocked = false;
      for (const f of page.frames()) {
        if ((await f.getByText('네트워크 환경이 불안정').count().catch(() => 0)) > 0) blocked = true;
      }
      const why = blocked ? '네이버 차단 페이지(네트워크 환경이 불안정합니다)' : (e?.message ?? String(e));
      if (attempt === 2) throw new Error(why);
      console.log(`  [재시도] 에디터 열기 실패: ${why} → 20초 후 다시`);
      await page.waitForTimeout(20000);
    }
  }
  throw new Error('unreachable');
}

/** 작업용 탭 1개. 다음 글로 넘어갈 때 '페이지를 떠나시겠습니까?' 가 뜨면 '떠나기'.
 *  (리스너를 달면 Playwright 기본 자동닫기가 꺼지므로 나머지 대화상자는 기존처럼 dismiss) */
async function newWorkPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  page.on('dialog', (d) => {
    (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {});
  });
  return page;
}

/** 에디터 진입 시 뜨는 팝업들을 닫는다.
 *  핵심: "작성 중인 글이 있습니다 … 이어서 작성하시겠습니까?" 확인창.
 *  새 글을 쓸 거라 '취소'를 눌러 빈 에디터로 시작한다(이 창이 저장을 막았음). */
async function dismissOnboarding(page: Page, frame: Frame) {
  // 저장 버튼을 가리는 두 가지를 모두 닫는다(로드 직후 약간 늦게 뜰 수 있어 폴링):
  //   1) '도움말(What's New)' 패널의 X  → button.se-help-panel-close-button  (핵심 blocker)
  //   2) '이어서 작성하시겠습니까?' 확인창의 취소 → button.se-popup-button-cancel
  const clickIfVisible = async (sel: string): Promise<boolean> => {
    for (const scope of [frame, page]) {
      const loc = (scope as any).locator(sel).first();
      try {
        if ((await loc.count()) && (await loc.isVisible())) {
          await loc.click({ timeout: 2000 });
          return true;
        }
      } catch {}
    }
    return false;
  };

  for (let i = 0; i < 16; i++) {
    if (await clickIfVisible('button.se-help-panel-close-button')) {
      console.log('  [OK] 도움말 패널 닫음(X)');
    }
    if (await clickIfVisible('button.se-popup-button-cancel')) {
      console.log('  [OK] 이어쓰기 팝업 취소');
    }
    await page.waitForTimeout(500);
    const helpVisible = await frame.locator('button.se-help-panel-close-button').isVisible().catch(() => false);
    const popupVisible = await frame.locator('button.se-popup-button-cancel').isVisible().catch(() => false);
    if (!helpVisible && !popupVisible && i >= 2) break; // 둘 다 사라졌으면 종료
  }
}

/** 제목을 입력하고, 실제로 들어갔는지 확인 후 재시도한다.
 *  (제목이 비면 네이버가 임시저장을 막으므로 반드시 성공시켜야 함) */
async function setTitle(page: Page, frame: Frame, title: string): Promise<boolean> {
  for (let i = 1; i <= 3; i++) {
    await frame.locator(SEL.title).first().click();
    await page.waitForTimeout(400);
    await page.keyboard.type(title, { delay: 15 });
    await page.waitForTimeout(400);
    const val = (await frame.locator(SEL.title).first().innerText().catch(() => '')).replace(/\s+/g, '');
    if (val.includes(title.replace(/\s+/g, '').slice(0, 6))) {
      console.log(`[OK] 제목 입력: ${title}`);
      return true;
    }
    console.log(`[제목] 재시도 ${i}/3 (현재="${val}")`);
    await page.waitForTimeout(500);
  }
  console.log('[제목] 입력 확인 실패 — 임시저장이 막힐 수 있음');
  return false;
}

async function setFontSize(page: Page, frame: Frame, fsValue: string) {
  await frame.locator(SEL.fontSizeBtn).click();
  await page.waitForTimeout(400);
  await frame.locator(SEL.fontSizeOpt(fsValue)).click();
  await page.waitForTimeout(300);
}

async function selectParagraph(page: Page, frame: Frame, text: string) {
  const p = await findParagraph(frame, text); // 정확히 같은 문단 우선(부분 일치로 다른 문단 잡는 것 방지)
  await p.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await page.waitForTimeout(200);
}

async function convertToQuote(page: Page, frame: Frame, text: string, value = 'default') {
  await selectParagraph(page, frame, text);
  await page.waitForTimeout(400);
  await frame.locator(SEL.toQuote).click();          // 텍스트 유지하며 인용구화(기본)
  await page.waitForTimeout(800);
  if (value !== 'default') {
    await selectParagraph(page, frame, text);         // 인용구 안 선택 → 속성 툴바 스타일 토글
    await page.waitForTimeout(400);
    await frame.locator(SEL.quoteLayout(value)).click();
    await page.waitForTimeout(600);
  }
  console.log(`  [OK] 인용구(${value}): "${text.slice(0, 12)}..."`);
}

async function applyHighlight(page: Page, frame: Frame, text: string) {
  await selectParagraph(page, frame, text);
  await frame.locator(SEL.bold).click();
  await page.waitForTimeout(250);
  await frame.locator(SEL.bgBtn).click();
  await page.waitForTimeout(400);
  await frame.locator(SEL.bgSwatch(HIGHLIGHT_BG)).filter({ visible: true }).first().click(); // 글자색·배경색 팔레트에 같은 색이 있어 보이는 것만
  await page.waitForTimeout(300);
  console.log(`  [OK] 강조: "${text.slice(0, 12)}..."`);
}

async function downloadUnsplash(query: string, outDir: string): Promise<string> {
  if (!UNSPLASH_KEY) throw new Error('.env 에 UNSPLASH_ACCESS_KEY 없음');
  const api = `https://api.unsplash.com/photos/random?query=${encodeURIComponent(query)}&orientation=landscape&content_filter=high&client_id=${UNSPLASH_KEY}`;
  const r = await fetch(api);
  if (!r.ok) throw new Error(`Unsplash API ${r.status}: ${await r.text()}`);
  const j: any = await r.json();
  const url: string = j.urls?.regular;
  if (!url) throw new Error('Unsplash 응답에 이미지 URL 없음');
  if (j.links?.download_location) {
    fetch(`${j.links.download_location}&client_id=${UNSPLASH_KEY}`).catch(() => {});
  }
  const ir = await fetch(url);
  const buf = Buffer.from(await ir.arrayBuffer());
  const out = path.join(outDir, `_unsplash-${Date.now()}.jpg`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  console.log(`  [OK] Unsplash 다운로드(${j.user?.name ?? '?'})`);
  return out;
}

async function insertImage(page: Page, frame: Frame, filePath: string) {
  if (!fs.existsSync(filePath)) throw new Error(`파일 없음: ${filePath}`);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 15000 }),
    frame.locator(SEL.imageBtn).click(),
  ]);
  await chooser.setFiles(filePath);
  await page.waitForTimeout(9000); // 업로드 반영 대기(용량 클수록 늘리기)
  console.log(`  [OK] 사진 삽입: ${path.basename(filePath)}`);
}

/** 임시저장 개수를 숫자로 읽는다(aria-label "임시저장된 글 보기, N개" 우선, 없으면 텍스트). */
async function getSaveCount(frame: Frame): Promise<number> {
  const label = await frame.locator(SEL.saveCount).getAttribute('aria-label').catch(() => null);
  const m = label && label.match(/(\d+)\s*개/);
  if (m) return parseInt(m[1], 10);
  const it = (await frame.locator(SEL.saveCount).innerText().catch(() => '')).replace(/\D/g, '');
  return it ? parseInt(it, 10) : NaN;
}

/** 저장 클릭 후 '개수 증가'를 확인. 팝업/업로드 지연에 견고하게 재시도. */
async function saveDraft(page: Page, frame: Frame): Promise<boolean> {
  await dismissOnboarding(page, frame); // 혹시 남은/새 팝업 제거
  await page.waitForTimeout(6000);       // 이미지 업로드 마무리 대기
  const before = await getSaveCount(frame);

  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await frame.locator(SEL.saveBtn).click({ timeout: 3000 });
    } catch {
      await dismissOnboarding(page, frame); // 클릭 가림 시 팝업 제거 후 강제 클릭
      await frame.locator(SEL.saveBtn).click({ force: true }).catch(() => {});
    }
    await page.waitForTimeout(4000);
    const now = await getSaveCount(frame);
    if (!isNaN(now) && (isNaN(before) ? now > 0 : now > before)) {
      console.log(`[임시저장] 성공: ${isNaN(before) ? '?' : before} -> ${now}개`);
      return true;
    }
    console.log(`[임시저장] 재시도 ${attempt}/4 (before=${before}, now=${now})`);
    await page.waitForTimeout(2500);
  }
  console.log('[임시저장] 확인 실패 — data/blog-shots 스크린샷 확인 필요');
  return false;
}

// ─────────────────────────── 폴더 → 작업 목록 ───────────────────────────

/** 이미지 슬롯 번호 → 폴더 안 파일 (images.json 우선, 없으면 imageN.* 탐색) */
function resolveSlotFile(dir: string, slot: number, manifest: ImageManifest): string | undefined {
  const m = manifest.slots[String(slot)]?.file;
  if (m && fs.existsSync(path.join(dir, m))) return path.join(dir, m);
  const f = fs.readdirSync(dir).find((x) => new RegExp(`^image${slot}\\.(jpe?g|png|gif|webp)$`, 'i').test(x));
  return f ? path.join(dir, f) : undefined;
}

/** post.md → 작성용 블록 */
function blocksFromMarkdown(job: PostJob) {
  const post = parsePostMd(fs.readFileSync(path.join(job.dir, 'post.md'), 'utf8'));
  const manifest = readManifest(job.dir);
  job.title = post.title;
  for (const b of post.blocks) {
    if (b.type === 'image') {
      const file = resolveSlotFile(job.dir, b.slot, manifest);
      if (file) job.blocks.push({ type: 'image', _file: file, slot: b.slot });
      else {
        job.warnings.push(`이미지${b.slot} 파일 없음 → 자리 표시 글자로 둠`);
        const t = `[이미지${b.slot} - ${b.keyword}]`;
        job.blocks.push({ type: 'line', segs: [{ text: t }], plain: t });
      }
    } else job.blocks.push(b);
  }
  if (post.tags.length) {
    const t = post.tags.join(' ');
    job.blocks.push({ type: 'line', segs: [], plain: '' }, { type: 'line', segs: [{ text: t }], plain: t, isTags: true });
  }
  const thumb = manifest.thumbnail?.file ? path.join(job.dir, manifest.thumbnail.file) : path.join(job.dir, 'thumbnail.png');
  if (fs.existsSync(thumb)) job.thumbnail = thumb;
  else job.warnings.push('썸네일 없음(blog-images.ts 먼저 실행하면 생김)');
}

/** (구) post.json → 작성용 블록 */
function blocksFromJson(job: PostJob) {
  let post: any;
  try {
    post = JSON.parse(fs.readFileSync(path.join(job.dir, 'post.json'), 'utf8'));
  } catch (e: any) {
    job.errors.push(`post.json 파싱 실패: ${e?.message ?? e}`);
    return;
  }
  job.title = (post.title || '').trim();
  const line = (text: string, segs?: Seg[]) => ({ type: 'line', segs: segs ?? [{ text }], plain: text });
  (Array.isArray(post.blocks) ? post.blocks : []).forEach((b: any, i: number) => {
    if (b.type === 'image') {
      if (b.source === 'unsplash') return job.blocks.push({ type: 'image', unsplashQuery: b.query || 'nature' });
      const rel = b.file ?? b.path;
      const abs = rel ? path.resolve(job.dir, rel) : '';
      if (!rel || !abs.startsWith(job.dir) || !fs.existsSync(abs) || !IMAGE_EXT.test(abs))
        return job.errors.push(`blocks[${i}] image: 파일 문제 (${rel ?? '-'})`);
      job.blocks.push({ type: 'image', _file: abs });
    } else if (b.type === 'paragraph') job.blocks.push(line(b.text));
    else if (b.type === 'heading') job.blocks.push({ type: 'quote', style: 'quotation_line', text: b.text });
    else if (b.type === 'quote') job.blocks.push({ type: 'quote', style: b.style || 'default', text: b.text });
    else if (b.type === 'highlight') job.blocks.push(line(b.text, [{ text: b.text, bold: true, color: HIGHLIGHT_BG }]));
    else job.errors.push(`blocks[${i}] 알 수 없는 type: ${b.type}`);
  });
}

function loadJobs(): PostJob[] {
  fs.mkdirSync(BLOG_DIR, { recursive: true });
  normalizeLooseMarkdown(BLOG_DIR); // src/blog/글.md → src/blog/글/post.md
  return listPostDirs(BLOG_DIR, ONLY).map((dir) => {
    const name = path.basename(dir);
    const job: PostJob = { name, dir, title: '', blocks: [], errors: [], warnings: [] };
    if (fs.existsSync(path.join(dir, 'post.md'))) blocksFromMarkdown(job);
    else if (fs.existsSync(path.join(dir, 'post.json'))) blocksFromJson(job);
    else job.errors.push('post.md / post.json 없음');
    if (!job.errors.length) {
      if (!job.title) job.errors.push('제목 비어 있음(네이버가 임시저장을 막음)');
      if (!job.blocks.length) job.errors.push('본문 비어 있음');
    }
    for (const w of job.warnings) console.log(`  [경고] ${name}: ${w}`);
    return job;
  });
}

// ─────────────────────────── 서식 (문장 일부 선택) ───────────────────────────

const norm = (s: string) => s.replace(/[​﻿\s]/g, '');

/** 본문에서 text 와 '정확히 같은' 문단을 찾는다. occurrence: 같은 문장이 여러 번이면 몇 번째인지 */
async function findParagraph(frame: Frame, text: string, occurrence = 0) {
  const target = norm(text);
  const texts = await frame.locator(SEL.para).allInnerTexts();
  const hits = texts.map((t, i) => (norm(t) === target ? i : -1)).filter((i) => i >= 0);
  let idx = hits[occurrence] ?? hits[0];
  if (idx === undefined) idx = texts.findIndex((t) => norm(t).includes(target)); // 최후 수단: 포함
  if (idx < 0) throw new Error(`문단을 못 찾음: "${text.slice(0, 20)}"`);
  return frame.locator(SEL.para).nth(idx);
}

/** 문단 안 [start, end) 글자를 선택 (한글 1음절 = 방향키 1번) */
async function selectRange(page: Page, frame: Frame, text: string, start: number, end: number, occurrence = 0) {
  const p = await findParagraph(frame, text, occurrence);
  await p.click({ position: { x: 2, y: 4 } });
  await page.keyboard.press('Home');
  for (let i = 0; i < start; i++) await page.keyboard.press('ArrowRight');
  for (let i = start; i < end; i++) await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(200);
}

async function applySegStyle(page: Page, frame: Frame, seg: Seg) {
  if (seg.bold) {
    await frame.locator(SEL.bold).click();
    await page.waitForTimeout(250);
  }
  if (seg.color) {
    await frame.locator(SEL.bgBtn).click();
    await page.waitForTimeout(400);
    await frame.locator(SEL.bgSwatch(seg.color)).filter({ visible: true }).first().click(); // 글자색·배경색 팔레트에 같은 색이 있어 보이는 것만
    await page.waitForTimeout(300);
  }
}

/** 한 줄 안의 (b)/(색) 조각들에 서식 적용 */
async function formatLine(page: Page, frame: Frame, b: any, occurrence: number) {
  let pos = 0;
  for (const seg of b.segs as Seg[]) {
    const start = pos;
    pos += seg.text.length;
    if (!seg.bold && !seg.color) continue;
    // 앞뒤 공백은 서식에서 제외
    const lead = seg.text.length - seg.text.trimStart().length;
    const trail = seg.text.length - seg.text.trimEnd().length;
    await selectRange(page, frame, b.plain, start + lead, pos - trail, occurrence);
    await applySegStyle(page, frame, seg);
    const label = [seg.bold && '볼드', seg.color && `하이라이트${seg.color}`].filter(Boolean).join('+');
    console.log(`  [OK] ${label}: "${seg.text.trim().slice(0, 16)}"`);
  }
}

// ─────────────────────────── 본문 가운데 정렬 ───────────────────────────

/** 상단 툴바 '정렬 열기' → 옵션(v) 클릭. 옵션을 못 찾으면 후보 버튼 속성을 찍고 false. */
async function setAlign(page: Page, frame: Frame, v: 'center' | 'left'): Promise<boolean> {
  await frame.locator(SEL.alignOpen).click();
  await page.waitForTimeout(400);
  const opt = frame.locator(SEL.alignOption(v)).filter({ visible: true }).first();
  if (!(await opt.count())) {
    const cands = await frame.locator('button').filter({ visible: true }).evaluateAll((els) =>
      els
        .filter((e) => /align/i.test(`${e.className} ${e.getAttribute('data-name') ?? ''}`))
        .map((e) => `${e.getAttribute('data-name')} | ${e.getAttribute('data-value')} | ${e.className}`),
    );
    console.log(`  [진단] 정렬 옵션(${v})을 못 찾음. 보이는 정렬 버튼:`, cands);
    await page.keyboard.press('Escape');
    return false;
  }
  await opt.click();
  await page.waitForTimeout(300);
  return true;
}

/** 가운데가 아닌 본문 텍스트 문단 수 (빈 문단 제외, 제목·인용구는 SEL.body 에 안 걸림) */
async function countNotCentered(frame: Frame): Promise<number> {
  return frame.locator(SEL.body).evaluateAll(
    (els, cls) => els.filter((e) => (e.textContent ?? '').replace(/[\s\u200b\ufeff]/g, '') && !e.className.includes(cls)).length,
    CENTER_CLASS,
  );
}

/** 본문 전체 선택(Ctrl+A) → 정렬 열기 → 가운데. 제목까지 가운데가 되면 제목만 왼쪽으로 되돌림.
 *  돌려주는 값 = 가운데가 안 된 문단 수(0 이면 성공). */
async function centerBody(page: Page, frame: Frame): Promise<number> {
  await frame.locator(SEL.body).first().click();
  await page.keyboard.press('Control+A');
  await page.waitForTimeout(300);
  await setAlign(page, frame, 'center');

  // Ctrl+A 가 문서 전체가 아니라 '현재 덩어리'만 잡는 경우 대비: 남은 덩어리마다 한 번씩만 더
  if ((await countNotCentered(frame)) > 0) {
    const comps = frame.locator('.se-component.se-text');
    const n = await comps.count();
    for (let i = 0; i < n; i++) {
      const left = await comps.nth(i).locator(`.se-text-paragraph:not(.${CENTER_CLASS})`).count();
      if (!left) continue;
      await comps.nth(i).locator('.se-text-paragraph').first().click();
      await page.keyboard.press('Control+A');
      await page.waitForTimeout(200);
      if (!(await setAlign(page, frame, 'center'))) break; // 옵션을 못 찾으면 반복해도 소용없음
    }
  }

  // 제목은 왼쪽 유지
  const titleCentered = await frame.locator('.se-documentTitle').first()
    .evaluate((e) => !!e.querySelector('[class*="align-center"]') || e.className.includes('align-center'))
    .catch(() => false);
  if (titleCentered) {
    await frame.locator(SEL.title).first().click();
    if (await setAlign(page, frame, 'left')) console.log('  [OK] 제목은 왼쪽으로 되돌림');
  }

  const left = await countNotCentered(frame);
  console.log(left ? `  [실패] 가운데 정렬 안 된 문단 ${left}개` : '  [OK] 본문 가운데 정렬');
  return left;
}

// ─────────────────────────── 글 1편 작성 ───────────────────────────

async function writeOne(page: Page, job: PostJob): Promise<PostResult> {
  // (구 post.json) Unsplash 이미지는 그 글 폴더 안에 받아둔다
  for (const b of job.blocks) {
    if (b.type === 'image' && b.unsplashQuery) {
      try { b._file = await downloadUnsplash(b.unsplashQuery, job.dir); }
      catch (e: any) { console.log('  [SKIP] Unsplash:', e?.message ?? e); b._skip = true; }
    }
  }

  const problems: string[] = [];
  try {
    const frame = await openEditor(page); // 임시저장 직후 같은 탭에서 바로 새 글쓰기
    console.log('[OK] 에디터 확보');

    // 0) 초기 안내 팝업 닫기 (저장 버튼 가림 → 임시저장 실패 원인)
    await dismissOnboarding(page, frame);

    // 1) 제목 (반드시 성공시킴 — 비면 임시저장 실패)
    await setTitle(page, frame, job.title);

    // 2) 본문: 한 줄 = 문단 1개, 빈 줄 = 빈 문단. 이미지는 그 자리에 삽입
    await frame.locator(SEL.body).first().click();
    await setFontSize(page, frame, 'fs19');
    console.log('[본문 작성]');

    // occupied: 지금 캐럿이 있는 문단이 이미 원고의 한 줄을 차지했는가
    // hasText : 그 문단에 글자가 있는가 (글자 있는 문단 뒤에만 Enter 후 이미지 삽입)
    let occupied = false;
    let hasText = false;
    const putImage = async (file: string) => {
      if (hasText) await page.keyboard.press('Enter');
      await insertImage(page, frame, file);
      await frame.locator(SEL.para).last().click(); // 이미지 뒤 빈 문단으로 캐럿 이동
      await setFontSize(page, frame, 'fs19');
      occupied = false;
      hasText = false;
    };

    if (job.thumbnail) await putImage(job.thumbnail); // 썸네일 = 첫 이미지 = 대표 이미지

    for (const b of job.blocks) {
      if (b.type === 'image') {
        if (b._skip || !b._file) continue;
        await putImage(b._file);
        continue;
      }
      const text: string = b.type === 'quote' ? b.text : b.plain;
      if (occupied) await page.keyboard.press('Enter');
      if (text) await page.keyboard.type(text, { delay: 8 });
      if (b.isTags) await page.keyboard.press('Escape'); // 태그 자동완성 창이 뜨면 닫기
      occupied = true;
      hasText = !!text;
    }
    console.log('[본문 타이핑 완료]');

    // 3) 서식: 문장 일부(볼드·하이라이트) → 인용구 순서. 하나 실패해도 나머지는 계속
    console.log('[서식 적용]');
    const seen = new Map<string, number>();
    for (const b of job.blocks) {
      if (b.type !== 'line' || !b.plain) continue;
      const occ = seen.get(b.plain) ?? 0;
      seen.set(b.plain, occ + 1);
      if (!b.segs.some((s: Seg) => s.bold || s.color)) continue;
      try { await formatLine(page, frame, b, occ); }
      catch (e: any) { problems.push(`서식 실패 "${b.plain.slice(0, 15)}"`); console.log('  [실패] 서식:', e?.message ?? e); }
    }
    for (const b of job.blocks) {
      if (b.type !== 'quote') continue;
      try { await convertToQuote(page, frame, b.text, b.style || 'default'); }
      catch (e: any) { problems.push(`인용구 실패 "${b.text.slice(0, 15)}"`); console.log('  [실패] 인용구:', e?.message ?? e); }
    }

    // 3-2) 본문 가운데 정렬 — 인용구 변환이 문단 구조를 바꾸므로 서식이 다 끝난 뒤
    console.log('[가운데 정렬]');
    const notCentered = await centerBody(page, frame);
    if (notCentered) problems.push(`가운데 정렬 실패 ${notCentered}문단`);

    // 4) 임시저장(확인 + 재시도)
    const saved = await saveDraft(page, frame);
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, `${job.name}.png`), fullPage: true }).catch(() => {});
    const skipped = job.blocks.filter((b) => b._skip).length;
    if (skipped) problems.push(`Unsplash 이미지 ${skipped}개 건너뜀`);
    const notes = [...job.warnings, ...problems];
    return { job, saved, note: notes.length ? notes.join(' / ') : undefined };
  } catch (e: any) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, `${job.name}-error.png`) }).catch(() => {});
    return { job, saved: false, note: `오류: ${e?.message ?? e}` };
  }
}

// ─────────────────────────── 알림 · 삭제 ───────────────────────────

function buildReport(results: PostResult[], invalid: PostJob[]): string {
  const ok = results.filter((r) => r.saved);
  const fail = results.filter((r) => !r.saved);
  const lines = [`📝 **네이버 블로그 임시저장 결과** — 성공 ${ok.length} / 실패 ${fail.length + invalid.length}`];
  for (const r of ok) lines.push(`✅ ${r.job.title}  \`${r.job.name}\`${r.note ? ` (${r.note})` : ''}`);
  for (const r of fail) lines.push(`❌ ${r.job.title || '(제목 없음)'}  \`${r.job.name}\` — ${r.note ?? '임시저장 확인 실패'}`);
  for (const j of invalid) lines.push(`⚠️ \`${j.name}\` 작성 안 함 — ${j.errors.join(' / ')}`);
  if (ok.length) lines.push(KEEP ? '(--keep: 폴더 유지)' : '성공한 글의 폴더는 삭제합니다. 실패/검증오류 폴더는 남겨둡니다.');
  return lines.join('\n');
}

/** Discord 채널로 전송. 성공 여부를 돌려준다(실패 시 폴더 삭제를 막기 위해). */
async function notify(text: string): Promise<boolean> {
  console.log('\n' + text + '\n');
  if (!DISCORD_TOKEN || !DISCORD_CHANNEL) {
    console.log('[알림] .env 에 DISCORD_BOT_TOKEN / DISCORD_CHANNEL_ID 없음 → 알림 실패로 간주');
    return false;
  }
  try {
    const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
    await rest.post(Routes.channelMessages(DISCORD_CHANNEL), { body: { content: text.slice(0, 1990) } });
    console.log('[알림] Discord 전송 완료');
    return true;
  } catch (e: any) {
    console.log('[알림] Discord 전송 실패:', e?.message ?? e);
    return false;
  }
}

function removeFolder(dir: string) {
  // 안전장치: src/blog 바로 아래 폴더만 지운다
  if (path.dirname(dir) !== BLOG_DIR) throw new Error(`삭제 거부(경로 이상): ${dir}`);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`  [삭제] ${path.relative(process.cwd(), dir)}`);
}

// ─────────────────────────── main ───────────────────────────

(async () => {
  if (!BLOG_ID) { console.error('X .env 에 NAVER_BLOG_ID 없음'); process.exit(1); }
  if (!fs.existsSync(SESSION_PATH)) { console.error('X 세션 없음, naver-login.ts 먼저'); process.exit(1); }

  const jobs = loadJobs();
  const valid = jobs.filter((j) => !j.errors.length);
  const invalid = jobs.filter((j) => j.errors.length);

  console.log(`[대상] ${BLOG_DIR}`);
  console.log(`  작성 예정 ${valid.length}편: ${valid.map((j) => j.name).join(', ') || '-'}`);
  for (const j of invalid) console.log(`  [검증오류] ${j.name}: ${j.errors.join(' / ')}`);
  if (!jobs.length) { console.log('처리할 폴더가 없습니다.'); return; }
  if (DRY_RUN) { console.log('--dry-run: 여기서 종료(브라우저/알림/삭제 없음)'); return; }

  const results: PostResult[] = [];
  if (valid.length) {
    const browser = await chromium.launch({
      headless: false,
      args: ['--disable-blink-features=AutomationControlled'],
    });
    try {
      const context = await browser.newContext({ storageState: SESSION_PATH }); // 세션은 한 번만 로드
      let page = await newWorkPage(context);
      for (const [i, job] of valid.entries()) {
        console.log(`\n===== [${i + 1}/${valid.length}] ${job.name} — ${job.title} =====`);
        if (page.isClosed()) page = await newWorkPage(context); // 앞 글에서 탭이 죽었으면 새로
        const r = await writeOne(page, job);
        console.log(r.saved ? '[결과] 임시저장 성공' : `[결과] 실패 ${r.note ?? ''}`);
        results.push(r);
        if (i < valid.length - 1) await new Promise((res) => setTimeout(res, 5000 + Math.random() * 5000)); // 글 사이 5~10초
      }
    } finally {
      await browser.close().catch(() => {});
    }
  }

  // 알림 → (성공 시에만) 삭제
  const notified = await notify(buildReport(results, invalid));
  const toDelete = results.filter((r) => r.saved);
  if (KEEP) {
    console.log('--keep: 폴더 삭제 안 함');
  } else if (!notified) {
    console.log('알림이 안 갔으므로 폴더를 지우지 않습니다. 위 결과를 확인 후 직접 지우거나 다시 실행하세요.');
  } else {
    for (const r of toDelete) {
      try { removeFolder(r.job.dir); } catch (e: any) { console.log('  [삭제 실패]', e?.message ?? e); }
    }
  }
  console.log('완료. 스크린샷: data/blog-shots/');
})().catch((e) => { console.error('실패:', e); process.exit(1); });
