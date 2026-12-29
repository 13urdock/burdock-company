import { Browser, chromium } from 'playwright';

/** 블로그 이미지 한 변(px) */
export const CANVAS = 1080;
export interface Size {
  width: number;
  height: number;
}
export const SQUARE: Size = { width: CANVAS, height: CANVAS };

/** HTML 여러 장을 PNG 로. 브라우저는 처음 쓸 때 한 번 띄우고 close() 로 닫는다 */
export class HtmlRenderer {
  private browser?: Browser;

  async toPng(html: string, outPath: string, size = SQUARE): Promise<void> {
    this.browser ??= await chromium.launch({ headless: true });
    const page = await this.browser.newPage({
      viewport: size,
    });
    try {
      // 글꼴을 못 받아도 PC 글꼴로 그린다
      await page
        .setContent(html, { waitUntil: 'networkidle', timeout: 30000 })
        .catch(() => undefined);
      await page
        .evaluate(() => document.fonts.ready.then(() => undefined))
        .catch(() => undefined);
      await page.waitForTimeout(300);
      await page.screenshot({
        path: outPath,
        clip: { x: 0, y: 0, ...size },
      });
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
    this.browser = undefined;
  }
}
