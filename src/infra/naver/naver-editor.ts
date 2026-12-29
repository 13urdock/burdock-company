import * as fs from 'fs';
import * as path from 'path';
import type { Frame, Locator, Page } from 'playwright';
import { settings } from '../../config/settings';
import type { Seg } from '../../shared/blog/post-md';
import { errorMessage } from '../../shared/unknown';

/**
 * 네이버 SmartEditor ONE 화면 조작. 글쓰기 API 가 없어서(2020 종료) 화면을 직접 누른다.
 * 셀렉터와 기다리는 시간은 실제 편집기에서 하나씩 확인한 값이다. 이유는 docs/NAVER_BLOG_AUTOMATION.md §2~3.
 */

export type DraftBlock =
  | { type: 'line'; segs: Seg[]; plain: string; isTags?: boolean }
  | { type: 'quote'; style: string; text: string }
  | { type: 'image'; file: string };

export interface Draft {
  title: string;
  /** 본문 맨 앞에 넣는 사진 = 대표 이미지 */
  thumbnail?: string;
  blocks: DraftBlock[];
}

/** 로그인이 풀려서 더 해 봐야 소용없는 오류 */
export class LoginExpiredError extends Error {
  constructor() {
    super('네이버 로그인이 풀렸어');
  }
}

const SEL = {
  title: '.se-documentTitle .se-text-paragraph',
  body: '.se-component.se-text .se-text-paragraph',
  para: '.se-text-paragraph',
  image: 'img.se-image-resource',
  imageBtn: 'button[data-name="image"][data-group="documentToolbar"]',
  // 글자를 선택하면 뜨는 플로팅 툴바(contentsToolbar)에도 같은 버튼이 있어 상단 툴바로 한정한다
  fontSizeBtn: 'button[data-group="propertyToolbar"][data-name="font-size"]',
  fontSizeOpt: (v: string) =>
    `button[data-name="font-size"][data-role="option"][data-value="${v}"]`,
  toQuote: 'button[data-group="contentsToolbar"][data-name="to-quotation"]',
  quoteLayout: (v: string) =>
    `button[data-name="quotation-layout"][data-value="${v}"]`,
  bold: 'button[data-group="propertyToolbar"][data-name="bold"]',
  bgBtn: 'button[data-group="propertyToolbar"][data-name="background-color"]',
  bgSwatch: (hex: string) => `button.se-color-palette[data-color="${hex}"]`,
  saveBtn: 'button[data-click-area="tpb.save"]',
  saveCount: 'button[data-click-area="tpb*s.count"]',
  alignOpen:
    'button[data-group="propertyToolbar"][data-name="align-drop-down-with-justify"]',
  // 열린 목록의 옵션. data-value 와 클래스 두 가지로 찾는다 (플로팅 툴바·여는 버튼 제외)
  alignOption: (v: string) =>
    `button[data-value="${v}"]:not([data-group="contentsToolbar"]), ` +
    `button[class*="align-${v}"]:not([data-group="contentsToolbar"]):not([data-name="align-drop-down-with-justify"])`,
  helpClose: 'button.se-help-panel-close-button',
  popupCancel: 'button.se-popup-button-cancel',
};
const CENTER_CLASS = 'se-text-paragraph-align-center';
const FONT_SIZE = 'fs19';

/** 눈에 안 보이는 글자와 공백을 뺀 비교용 글자 */
const norm = (s: string) => s.replace(/[\u200b\ufeff\s]/g, '');

export class NaverEditor {
  private constructor(
    private readonly page: Page,
    private readonly frame: Frame,
    private readonly log: (m: string) => void,
  ) {}

  /** 글쓰기 화면을 연다. 네이버 차단 페이지가 뜨면 쉬었다가 한 번 더 */
  static async open(
    page: Page,
    blogId: string,
    log: (m: string) => void,
  ): Promise<NaverEditor> {
    const url = `https://blog.naver.com/${blogId}?Redirect=Write&`;
    for (let attempt = 1; ; attempt++) {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      const frame = await findEditorFrame(page);
      if (frame) return new NaverEditor(page, frame, log);
      if (page.url().includes('nid.naver.com')) throw new LoginExpiredError();
      const why = (await isBlocked(page))
        ? '네이버 차단 페이지(네트워크 환경이 불안정합니다)'
        : '편집기 화면을 못 찾음';
      if (attempt === 2) throw new Error(why);
      log(`${why} → 잠시 후 다시`);
      await page.waitForTimeout(settings.blog.blockedRetryMs);
    }
  }

  /**
   * 글 한 편을 쓰고 임시저장한다. 돌려주는 값 = 저장은 됐지만 직접 봐야 할 것들.
   * 제목이 안 들어가거나 저장이 확인되지 않으면 throw.
   */
  async writeDraft(draft: Draft): Promise<string[]> {
    const problems: string[] = [];
    await this.closePopups();
    await this.setTitle(draft.title);

    await this.frame.locator(SEL.body).first().click();
    await this.setFontSize();
    await this.typeBody(draft, problems);
    await this.checkBody(draft, problems);
    await this.applyStyles(draft, problems);

    // 인용구 변환이 문단 구조를 바꾸므로 정렬은 서식이 다 끝난 뒤
    const left = await this.centerBody();
    if (left) problems.push(`가운데 정렬 안 된 문단 ${left}개`);

    await this.save();
    return problems;
  }

  /** 저장 버튼을 가리는 도움말 패널과 '이어서 작성하시겠습니까?' 창을 닫는다. 늦게 뜨기도 해서 몇 번 본다 */
  private async closePopups() {
    const buttons = [this.frame, this.page].flatMap((scope) =>
      [SEL.helpClose, SEL.popupCancel].map((s) => scope.locator(s).first()),
    );
    for (let i = 0; i < 16; i++) {
      for (const b of buttons)
        if (await b.isVisible().catch(() => false))
          await b.click({ timeout: 2000 }).catch(() => undefined);
      await this.page.waitForTimeout(500);
      const left = await Promise.all(
        buttons.map((b) => b.isVisible().catch(() => false)),
      );
      if (i >= 2 && !left.some(Boolean)) return;
    }
  }

  /** 제목이 비면 네이버가 임시저장을 막는다. 다시 칠 때는 먼저 지운다 */
  private async setTitle(title: string) {
    const box = this.frame.locator(SEL.title).first();
    const { keyboard } = this.page;
    for (let i = 1; i <= 3; i++) {
      await box.click();
      await this.page.waitForTimeout(400);
      if (i > 1) {
        await keyboard.press('End');
        await keyboard.press('Shift+Home');
        await keyboard.press('Backspace');
      }
      await keyboard.type(title, { delay: 15 });
      await this.page.waitForTimeout(400);
      const now = await box.innerText().catch(() => '');
      if (norm(now) === norm(title)) return;
      this.log(`제목 다시 입력 ${i}/3 (지금 "${now}")`);
      await this.page.waitForTimeout(500);
    }
    throw new Error('제목이 제대로 입력되지 않음');
  }

  /** 한 줄 = 문단 1개, 빈 줄 = 빈 문단. 사진은 그 자리에 */
  private async typeBody(draft: Draft, problems: string[]) {
    const { keyboard } = this.page;
    let occupied = false; // 지금 문단이 이미 원고의 한 줄을 차지했는가
    let hasText = false; // 그 문단에 글자가 있는가 (있을 때만 줄을 바꾸고 사진을 넣는다)
    const blocks: DraftBlock[] = draft.thumbnail
      ? [{ type: 'image', file: draft.thumbnail }, ...draft.blocks]
      : draft.blocks;
    for (const b of blocks) {
      if (b.type === 'image') {
        if (hasText) await keyboard.press('Enter');
        if (!(await this.insertImage(b.file)))
          problems.push(
            `사진이 올라간 걸 확인 못 함: ${path.basename(b.file)}`,
          );
        await this.frame.locator(SEL.para).last().click(); // 사진 뒤 빈 문단으로
        await this.setFontSize();
        occupied = false;
        hasText = false;
        continue;
      }
      const text = textOf(b);
      if (occupied) await keyboard.press('Enter');
      if (text) await keyboard.type(text, { delay: 8 });
      if (b.type === 'line' && b.isTags) await keyboard.press('Escape'); // 태그 자동완성 닫기
      occupied = true;
      hasText = !!text;
    }
  }

  /** 네이버 서버 주소를 가진 사진이 하나 늘어야 성공 */
  private async insertImage(file: string): Promise<boolean> {
    if (!fs.existsSync(file)) return false;
    const uploaded = () =>
      this.frame
        .locator(SEL.image)
        .evaluateAll(
          (els) =>
            els.filter(
              (e) =>
                e instanceof HTMLImageElement &&
                /^https?:/.test(e.src) &&
                e.naturalWidth > 0,
            ).length,
        );
    const before = await uploaded();
    const [chooser] = await Promise.all([
      this.page.waitForEvent('filechooser', { timeout: 15000 }),
      this.frame.locator(SEL.imageBtn).click(),
    ]);
    await chooser.setFiles(file);
    const deadline = Date.now() + settings.blog.uploadTimeoutMs;
    while (Date.now() < deadline) {
      await this.page.waitForTimeout(1000);
      if ((await uploaded()) > before) {
        await this.page.waitForTimeout(1500); // 뒤에 빈 문단이 생길 때까지
        return true;
      }
    }
    return false;
  }

  /** 원고의 모든 줄이 편집기에 있는지 */
  private async checkBody(draft: Draft, problems: string[]) {
    const written = new Set(
      (await this.frame.locator(SEL.para).allInnerTexts()).map(norm),
    );
    const lost = draft.blocks
      .filter((b) => b.type !== 'image')
      .map(textOf)
      .filter((t) => norm(t) && !written.has(norm(t)));
    if (lost.length)
      problems.push(
        `원고와 다르게 들어간 줄 ${lost.length}개 (첫 줄 "${lost[0].slice(0, 15)}")`,
      );
  }

  /** 볼드·하이라이트 → 인용구. 하나가 실패해도 나머지는 한다 */
  private async applyStyles(draft: Draft, problems: string[]) {
    const attempt = async (
      what: string,
      text: string,
      fn: () => Promise<void>,
    ) => {
      try {
        await fn();
      } catch (e) {
        problems.push(`${what} 실패 "${text.slice(0, 15)}"`);
        this.log(`${what} 실패: ${errorMessage(e)}`);
      }
    };
    const seen = new Map<string, number>();
    for (const b of draft.blocks) {
      if (b.type !== 'line' || !b.plain) continue;
      const nth = seen.get(b.plain) ?? 0;
      seen.set(b.plain, nth + 1);
      await attempt('서식', b.plain, () => this.formatLine(b, nth));
    }
    for (const b of draft.blocks)
      if (b.type === 'quote')
        await attempt('인용구', b.text, () => this.toQuote(b.text, b.style));
  }

  private async formatLine(
    line: { segs: Seg[]; plain: string },
    nth: number,
  ): Promise<void> {
    let pos = 0;
    for (const seg of line.segs) {
      const start = pos;
      pos += seg.text.length;
      if (!seg.text.trim() || (!seg.bold && !seg.color)) continue;
      // 앞뒤 공백에는 서식을 걸지 않는다
      const lead = seg.text.length - seg.text.trimStart().length;
      const trail = seg.text.length - seg.text.trimEnd().length;
      await this.selectRange(line.plain, start + lead, pos - trail, nth);
      if (seg.bold) {
        await this.frame.locator(SEL.bold).click();
        await this.page.waitForTimeout(250);
      }
      if (seg.color) {
        await this.frame.locator(SEL.bgBtn).click();
        await this.page.waitForTimeout(400);
        await visible(this.frame.locator(SEL.bgSwatch(seg.color))).click(); // 글자색 팔레트에도 같은 색이 있다
        await this.page.waitForTimeout(300);
      }
    }
  }

  private async toQuote(text: string, style: string) {
    await this.selectParagraph(text);
    await this.page.waitForTimeout(400);
    await this.frame.locator(SEL.toQuote).click(); // 글자를 둔 채 기본 인용구로
    await this.page.waitForTimeout(800);
    if (style === 'default') return;
    await this.selectParagraph(text); // 인용구 안을 선택해야 모양 버튼이 뜬다
    await this.page.waitForTimeout(400);
    await this.frame.locator(SEL.quoteLayout(style)).click();
    await this.page.waitForTimeout(600);
  }

  private async setFontSize() {
    await this.frame.locator(SEL.fontSizeBtn).click();
    await this.page.waitForTimeout(400);
    await this.frame.locator(SEL.fontSizeOpt(FONT_SIZE)).click();
    await this.page.waitForTimeout(300);
  }

  // ── 고르기 ──

  /** text 와 정확히 같은 문단. nth: 같은 문장이 여러 번이면 몇 번째인지 */
  private async paragraph(text: string, nth = 0): Promise<Locator> {
    const target = norm(text);
    const all = this.frame.locator(SEL.para);
    const texts = (await all.allInnerTexts()).map(norm);
    const hits = texts.flatMap((t, i) => (t === target ? [i] : []));
    const idx =
      hits[nth] ?? hits[0] ?? texts.findIndex((t) => t.includes(target));
    if (idx < 0) throw new Error(`문단을 못 찾음: "${text.slice(0, 20)}"`);
    return all.nth(idx);
  }

  private async selectParagraph(text: string) {
    await (await this.paragraph(text)).click();
    await this.page.keyboard.press('End');
    await this.page.keyboard.press('Shift+Home');
    await this.page.waitForTimeout(200);
  }

  /** 문단 안 [start, end) 글자 선택. 이모지처럼 두 칸짜리 글자도 방향키로는 한 번이다 */
  private async selectRange(
    text: string,
    start: number,
    end: number,
    nth: number,
  ) {
    const { keyboard } = this.page;
    const p = await this.paragraph(text, nth);
    await p.click({ position: { x: 2, y: 4 } });
    await keyboard.press('Home');
    const steps = (s: string) => [...s].length;
    for (let i = steps(text.slice(0, start)); i > 0; i--)
      await keyboard.press('ArrowRight');
    for (let i = steps(text.slice(start, end)); i > 0; i--)
      await keyboard.press('Shift+ArrowRight');
    await this.page.waitForTimeout(200);
  }

  // ── 가운데 정렬 ──

  /** 본문을 가운데로, 제목은 왼쪽 그대로. 돌려주는 값 = 안 된 문단 수 */
  private async centerBody(): Promise<number> {
    const { keyboard } = this.page;
    await this.frame.locator(SEL.body).first().click();
    await keyboard.press('Control+A');
    await this.page.waitForTimeout(300);
    await this.setAlign('center');

    // Ctrl+A 가 지금 덩어리만 잡았으면 남은 덩어리마다 한 번씩 더
    if (await this.countNotCentered()) {
      const comps = this.frame.locator('.se-component.se-text');
      for (let i = 0; i < (await comps.count()); i++) {
        const comp = comps.nth(i);
        const left = comp.locator(`.se-text-paragraph:not(.${CENTER_CLASS})`);
        if (!(await left.count())) continue;
        await comp.locator(SEL.para).first().click();
        await keyboard.press('Control+A');
        await this.page.waitForTimeout(200);
        if (!(await this.setAlign('center'))) break;
      }
    }

    const titleCentered = await this.frame
      .locator('.se-documentTitle')
      .first()
      .evaluate(
        (e: Element) =>
          !!e.querySelector('[class*="align-center"]') ||
          e.className.includes('align-center'),
      )
      .catch(() => false);
    if (titleCentered) {
      await this.frame.locator(SEL.title).first().click();
      await this.setAlign('left');
    }
    return this.countNotCentered();
  }

  private async setAlign(v: 'center' | 'left'): Promise<boolean> {
    await this.frame.locator(SEL.alignOpen).click();
    await this.page.waitForTimeout(400);
    const option = visible(this.frame.locator(SEL.alignOption(v)));
    if (!(await option.count())) {
      this.log(`정렬 버튼(${v})을 못 찾음 — 네이버 화면이 바뀌었을 수 있음`);
      await this.page.keyboard.press('Escape');
      return false;
    }
    await option.click();
    await this.page.waitForTimeout(300);
    return true;
  }

  private countNotCentered(): Promise<number> {
    return this.frame
      .locator(SEL.body)
      .evaluateAll(
        (els: Element[], cls) =>
          els.filter(
            (e) =>
              (e.textContent ?? '').replace(/[\s\u200b\ufeff]/g, '') &&
              !e.className.includes(cls),
          ).length,
        CENTER_CLASS,
      );
  }

  // ── 저장 ──

  private async saveCount(): Promise<number> {
    const button = this.frame.locator(SEL.saveCount);
    const label = await button.getAttribute('aria-label').catch(() => null);
    const text = label?.match(/(\d+)\s*개/)?.[1];
    if (text) return Number(text);
    const digits = (await button.innerText().catch(() => '')).replace(
      /\D/g,
      '',
    );
    return digits ? Number(digits) : NaN;
  }

  /** '임시저장된 글 N개' 가 늘어야 성공 */
  private async save() {
    await this.closePopups();
    await this.page.waitForTimeout(3000);
    const before = await this.saveCount();
    for (let attempt = 1; attempt <= 4; attempt++) {
      const button = this.frame.locator(SEL.saveBtn);
      await button.click({ timeout: 3000 }).catch(async () => {
        await this.closePopups();
        await button.click({ force: true }).catch(() => undefined);
      });
      await this.page.waitForTimeout(4000);
      const now = await this.saveCount();
      if (Number.isNaN(before) ? now > 0 : now > before) return;
      this.log(`임시저장 확인 중 ${attempt}/4 (${before} → ${now})`);
      await this.page.waitForTimeout(2500);
    }
    throw new Error(
      '임시저장 개수가 늘지 않음. 저장됐을 수도 있으니 네이버 임시저장함을 확인해줘',
    );
  }
}

const textOf = (b: DraftBlock) =>
  b.type === 'line' ? b.plain : b.type === 'quote' ? b.text : '';

const visible = (l: Locator) => l.filter({ visible: true }).first();

async function findEditorFrame(page: Page): Promise<Frame | null> {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (page.url().includes('nid.naver.com')) return null;
    const frame = page
      .frames()
      .find((f) => f.url().includes('PostWriteForm.naver'));
    const ready = await frame
      ?.locator(SEL.title)
      .count()
      .catch(() => 0);
    if (frame && ready) return frame;
    await page.waitForTimeout(500);
  }
  return null;
}

async function isBlocked(page: Page): Promise<boolean> {
  for (const f of page.frames()) {
    const text = f.getByText('네트워크 환경이 불안정');
    if (await text.count().catch(() => 0)) return true;
  }
  return false;
}
