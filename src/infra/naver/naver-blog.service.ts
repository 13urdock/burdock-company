import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { Browser, BrowserContext, chromium, Page } from 'playwright';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';
import { Draft, LoginExpiredError, NaverEditor } from './naver-editor';

const DATA = path.resolve(process.cwd(), 'data');
/** 로그인 정보다. 커밋·출력 금지 */
const SESSION = path.join(DATA, 'naver-session.json');
const SHOTS = path.join(DATA, 'blog-shots');

export type DraftResult =
  | { ok: true; problems: string[] }
  | { ok: false; error: string; loginExpired: boolean };

/**
 * 네이버 블로그 로그인과 임시저장. 창을 띄우므로 봇이 도는 PC 앞에서 보인다.
 * 발행은 하지 않는다. 마지막 발행 버튼은 사람이 누른다.
 */
@Injectable()
export class NaverBlogService {
  private readonly logger = new Logger('NaverBlog');

  hasSession(): boolean {
    return fs.existsSync(SESSION);
  }

  /**
   * 창을 띄우고 사람이 직접 로그인한다 (자동 입력은 네이버가 막는다).
   * waitForUser 가 true 를 주면 글쓰기 화면이 열리는지 확인한 뒤 세션을 저장한다.
   */
  async login(waitForUser: () => Promise<boolean>): Promise<boolean> {
    return this.withBrowser(undefined, async (context) => {
      const page = await context.newPage();
      await page.goto('https://nid.naver.com/nidlogin.login', {
        waitUntil: 'domcontentloaded',
      });
      if (!(await waitForUser())) return false;
      await NaverEditor.open(await workPage(context), this.blogId(), (m) =>
        this.logger.log(m),
      ).catch((e: unknown) => {
        if (!(e instanceof LoginExpiredError)) throw e;
        throw new Error(
          '아직 로그인이 안 됐어. 로그인을 마친 뒤 Yes 를 눌러줘',
        );
      });
      fs.mkdirSync(DATA, { recursive: true });
      await context.storageState({ path: SESSION });
      return true;
    });
  }

  /** 글들을 창 하나에서 차례로 임시저장한다. 한 편이 끝날 때마다 onResult */
  async saveDrafts<T extends { name: string; draft: Draft }>(
    items: T[],
    onResult: (item: T, result: DraftResult) => void,
  ): Promise<void> {
    const blogId = this.blogId();
    await this.withBrowser(SESSION, async (context) => {
      let page = await workPage(context);
      for (const [i, item] of items.entries()) {
        if (i) {
          const { pauseMs, pauseJitterMs } = settings.blog;
          await new Promise((r) =>
            setTimeout(r, pauseMs + Math.random() * pauseJitterMs),
          );
        }
        if (page.isClosed()) page = await workPage(context);
        const log = (m: string) => this.logger.log(`[${item.name}] ${m}`);
        log(`작성 시작 (${i + 1}/${items.length})`);
        try {
          const editor = await NaverEditor.open(page, blogId, log);
          const problems = await editor.writeDraft(item.draft);
          await this.screenshot(page, item.name);
          log('임시저장 완료');
          onResult(item, { ok: true, problems });
        } catch (e) {
          await this.screenshot(page, `${item.name}-error`);
          const loginExpired = e instanceof LoginExpiredError;
          log(`실패: ${errorMessage(e)}`);
          onResult(item, { ok: false, error: errorMessage(e), loginExpired });
          if (loginExpired) return; // 나머지도 똑같이 실패한다
        }
      }
    });
  }

  private blogId(): string {
    const id = settings.blog.naverId;
    if (!id) throw new Error('.env 에 NAVER_BLOG_ID 없음');
    return id;
  }

  private async withBrowser<T>(
    storageState: string | undefined,
    fn: (context: BrowserContext) => Promise<T>,
  ): Promise<T> {
    const browser: Browser = await chromium.launch({
      headless: false,
      args: ['--disable-blink-features=AutomationControlled'],
    });
    try {
      return await fn(await browser.newContext({ storageState }));
    } finally {
      await browser.close().catch(() => undefined);
    }
  }

  private async screenshot(page: Page, name: string) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page
      .screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true })
      .catch(() => undefined);
  }
}

/** 다음 글로 넘어갈 때 뜨는 '페이지를 떠나시겠습니까?' 는 떠나고, 나머지 창은 닫는다 */
async function workPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  page.on('dialog', (d) => {
    const done = d.type() === 'beforeunload' ? d.accept() : d.dismiss();
    done.catch(() => undefined);
  });
  return page;
}
