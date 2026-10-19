/**
 * HTML → PNG 렌더링 (Playwright 헤드리스)
 *  - 썸네일: 1080×1080, 사진 꽉 채움 + 왼쪽 아래 흰 제목 (고정 템플릿)
 *  - 인포그래픽: LLM 이 만든 HTML 을 1080×1080 으로 캡처
 */
import * as fs from 'fs';
import * as path from 'path';
import { Browser, chromium } from 'playwright';

export const CANVAS = 1080;

const FONT_LINK =
  '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700;800;900&display=block" rel="stylesheet">';

let browser: Browser | null = null;
async function getBrowser(): Promise<Browser> {
  if (!browser) browser = await chromium.launch({ headless: true });
  return browser;
}
export async function closeRenderer() {
  await browser?.close().catch(() => {});
  browser = null;
}

export async function renderHtmlToPng(html: string, outPath: string, size = CANVAS) {
  const b = await getBrowser();
  const page = await b.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  try {
    await page.setContent(html, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
    await page.evaluate(() => (document as any).fonts?.ready).catch(() => {});
    await page.waitForTimeout(300);
    await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width: size, height: size } });
  } finally {
    await page.close().catch(() => {});
  }
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function toDataUri(file: string) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}

/** 썸네일 고정 템플릿: 1:1, 사진 배경, 왼쪽 아래 흰 제목 */
export function thumbnailHtml(photoFile: string, title: string): string {
  // 제목 길이에 따라 글자 크기만 조정(레이아웃은 고정)
  const len = title.length;
  const fontSize = len <= 14 ? 96 : len <= 22 ? 84 : len <= 32 ? 72 : 60;
  return `<!doctype html><html><head><meta charset="utf-8">${FONT_LINK}
<style>
  html,body{margin:0;width:${CANVAS}px;height:${CANVAS}px;overflow:hidden;background:#111}
  .bg{position:absolute;inset:0;background:url('${toDataUri(photoFile)}') center/cover no-repeat}
  .shade{position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.72) 0%,rgba(0,0,0,.35) 38%,rgba(0,0,0,0) 62%)}
  .title{position:absolute;left:72px;right:120px;bottom:84px;color:#fff;
    font-family:'Noto Sans KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif;font-weight:800;
    font-size:${fontSize}px;line-height:1.24;letter-spacing:-0.02em;word-break:keep-all;
    text-shadow:0 2px 18px rgba(0,0,0,.35);text-align:left}
</style></head><body><div class="bg"></div><div class="shade"></div>
<div class="title">${esc(title)}</div></body></html>`;
}

/** LLM 에게 줄 인포그래픽 지침(시스템 프롬프트) */
export const INFOGRAPHIC_SYSTEM = `You are an information designer for a Korean personal-finance blog on Naver.
Produce ONE self-contained HTML document that renders a ${CANVAS}x${CANVAS}px infographic.

Hard rules:
- Canvas: html and body exactly ${CANVAS}px x ${CANVAS}px, margin 0, overflow hidden. Everything must fit inside.
- All visible text in Korean (numbers, %, tickers are fine).
- Font: include <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700;800;900&display=block" rel="stylesheet"> and use font-family 'Noto Sans KR','Malgun Gothic',sans-serif.
- Use ONLY facts and numbers that appear in the provided post. Never invent or estimate data. If something is not in the post, leave it out.
- No external images, no JavaScript, no animations. Inline CSS / inline SVG only.
- Readability on mobile: minimum font-size 26px, headline 56px+. Strong contrast. Generous padding (>= 64px).
- Clean, calm style: off-white or very light background, one accent color for the key contrast, soft pastel supporting colors, rounded cards. No emoji.
- Keep it simple: one clear message, at most ~6 data points.

Output: only the HTML inside a single \`\`\`html code block. No explanation.`;
