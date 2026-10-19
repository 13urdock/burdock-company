/**
 * 네이버 로그인 세션 저장 (standalone, 최초 1회 수동 로그인)
 *
 * 목적: 브라우저를 띄워 사람이 '직접' 네이버에 로그인한 뒤,
 *       그 세션(쿠키+로컬스토리지)을 data/naver-session.json 으로 저장한다.
 *       이후 발행/탐색 스크립트는 이 파일을 재사용해 로그인을 건너뛴다.
 *
 * 왜 수동 로그인인가:
 *   네이버는 자동 입력(아이디/비번 typing)을 봇으로 감지해 캡차·기기인증을 띄운다.
 *   그래서 로그인 '행위'만 사람이 하고, 그 결과 세션만 코드가 재사용한다.
 *
 * 실행 (PowerShell, 프로젝트 루트에서):
 *   npx ts-node scripts/naver-login.ts
 *
 * 절차:
 *   1. 크롬 창이 뜨면 네이버에 직접 로그인한다 (2차 인증까지 손으로).
 *   2. 로그인 완료 후, 이 터미널로 돌아와 Enter 를 누른다.
 *   3. data/naver-session.json 이 생성된다.
 *
 * !! 주의: 이 파일은 로그인 자격이다. 절대 git 에 커밋하지 말 것.
 *          (.gitignore 에 data/naver-session.json 추가 — 아래 안내 참고)
 */
import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import { chromium } from 'playwright';

const SESSION_PATH = path.resolve(process.cwd(), 'data', 'naver-session.json');

function waitForEnter(prompt: string): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(prompt, () => { rl.close(); resolve(); }));
}

(async () => {
  fs.mkdirSync(path.dirname(SESSION_PATH), { recursive: true });

  // --disable-blink-features=AutomationControlled : navigator.webdriver 흔적을 줄여
  //   수동 로그인 시 봇 감지에 걸릴 확률을 낮춘다 (완벽한 우회는 아님).
  const browser = await chromium.launch({
    headless: false,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto('https://nid.naver.com/nidlogin.login', { waitUntil: 'domcontentloaded' });

  console.log('\n[1] 뜬 크롬 창에서 네이버에 직접 로그인하세요 (2차 인증까지 완료).');
  console.log('    - 자동 입력하지 말고 손으로 입력하세요.');
  await waitForEnter('[2] 로그인이 끝났으면 이 창에서 Enter 를 누르세요... ');

  await context.storageState({ path: SESSION_PATH });
  console.log(`\n[OK] 세션 저장됨: ${SESSION_PATH}`);
  console.log('     다음: npx ts-node scripts/naver-editor-probe.ts');

  await browser.close();
})().catch((e) => {
  console.error('실패:', e);
  process.exit(1);
});
