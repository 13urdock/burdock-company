// @ts-check
/**
 * 금지 규칙. CLAUDE.md 에 글로 쓰던 규칙 중 기계가 판정할 수 있는 것만 옮겼다.
 * eslint.config.mjs(전체 린트: 타입 안전·서식)와 따로 두는 이유: 여기는 이 프로젝트만의 규칙이고, 둘 다 항상 0 이어야 한다.
 *
 * - 오류 문구에는 "대신 무엇을 하라"를 적는다. 에이전트가 그 자리에서 읽고 고친다.
 * - noInlineConfig: 코드에 eslint-disable 주석을 달아 빠져나갈 수 없다. 예외는 이 파일에만 적는다.
 */
import tseslint from 'typescript-eslint';

const RULES = {
  dayBoundary: {
    selector: 'CallExpression[callee.property.name=/^(get|set)(UTC)?Hours$/]',
    message: '하루 경계는 오전 5시다. 시각을 직접 계산하지 말고 core/time/day-boundary.ts 의 getDay() 를 쓴다.',
  },
  order: {
    selector: 'CallExpression[callee.property.name=/^create\\w*Order/]',
    message: '실거래 주문 코드는 금지. 크립토·주식 모듈은 분석까지만 한다.',
  },
  fetch: {
    selector: "CallExpression[callee.name='fetch']",
    message: 'raw fetch 대신 SDK 를 쓴다. SDK 가 없는 API 면 infra/ 에 클라이언트를 만들고 eslint.guard.config.mjs 에 예외를 등록한다.',
  },
  json: {
    selector: "CallExpression[callee.object.name='JSON'][callee.property.name='parse']",
    message: 'LLM 응답은 LlmService.completeJson() 이나 parseJsonLoose() 로 읽는다 (코드펜스·잘림·재시도 처리). LLM 응답이 아니면 eslint.guard.config.mjs 에 예외를 등록한다.',
  },
  prompt: {
    selector: 'VariableDeclarator[id.name=/PROMPT$/]',
    message: '프롬프트는 *.prompt.ts 파일로 옮긴다.',
  },
  processEnv: {
    selector: "MemberExpression[object.name='process'][property.name='env'], MemberExpression[object.name='process'][property.value='env']",
    message: '설정은 src/config/settings.ts 에만 둔다. 거기에 한 줄 추가하고 settings.xxx 로 읽는다. 자식 프로세스에 환경 변수를 넘길 때는 childEnv().',
  },
  absolutePath: {
    selector: 'Literal[value=/^[A-Za-z]:[\\u005c\\u002f]/]',
    message: 'PC 절대 경로는 폴더를 옮기면 깨진다. process.cwd() 나 __dirname 기준으로 만든다.',
  },
};

/** @param {(keyof typeof RULES)[]} [except] */
const syntax = (except = []) => [
  'error',
  ...Object.entries(RULES)
    .filter(([k]) => !except.includes(/** @type {keyof typeof RULES} */ (k)))
    .map(([, v]) => v),
];

const SDKS = [
  ['discord.js', 'infra/discord 에서만 쓴다. 봇은 ctx.channel 로, 코어는 core/io 의 IncomingMessage·OutletHub 로 말한다.'],
  ['@notionhq/client', 'infra/notion 의 NotionService 를 쓴다.'],
  ['@nestjs/config', '설정은 src/config/settings.ts 하나로 읽는다.'],
  ['dotenv', '.env 는 src/config/settings.ts 만 읽는다.'],
  ['ccxt', 'watchers/crypto 에서만 쓴다.'],
  ['@anthropic-ai/sdk', 'infra/llm 의 LlmService 를 쓴다.'],
];

// 화면(입출력)은 코어를 부르지만 코어는 화면을 모른다. 웹 어댑터가 생기면 여기에 추가한다
const SCREENS = {
  group: ['**/infra/discord', '**/infra/discord/**'],
  message: '화면 코드는 여기서 부르지 않는다. 코어와 봇은 어떤 화면에서 쓰이는지 몰라야 웹에서도 쓸 수 있다 (core/io/io.types.ts).',
};

/** @param {string[]} [except] SDK 이름, 또는 'screens' */
const imports = (except = []) => [
  'error',
  {
    paths: SDKS.filter(([name]) => !except.includes(name)).map(([name, message]) => ({
      name,
      message,
      allowTypeImports: name === '@anthropic-ai/sdk',
    })),
    patterns: except.includes('screens') ? [] : [SCREENS],
  },
];

const IMPORTS = '@typescript-eslint/no-restricted-imports';

export default tseslint.config(
  { ignores: ['src/blog/**'] },
  {
    files: ['src/**/*.ts'],
    extends: [tseslint.configs.base],
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      'no-empty': 'error',
      'no-restricted-syntax': syntax(),
      [IMPORTS]: imports(),
    },
  },

  // ── 예외 목록. 한 줄마다 이유를 적는다 ──
  { files: ['src/core/time/day-boundary.ts'], rules: { 'no-restricted-syntax': syntax(['dayBoundary']) } },
  { files: ['src/config/settings.ts'], rules: { 'no-restricted-syntax': syntax(['processEnv']) } }, // .env 를 읽는 유일한 곳
  { files: ['src/**/*.prompt.ts'], rules: { 'no-restricted-syntax': syntax(['prompt']) } },
  {
    files: [
      'src/infra/llm/json-parse.ts', // 공통 유틸 본체
      'src/core/state/agent-state.service.ts', // DB 에 직접 저장한 JSON
      'src/agents/learning/learning.material.ts', // DB 의 AgentRun.data
      'src/agents/coding/claude-code.runner.ts', // claude CLI 출력
    ],
    rules: { 'no-restricted-syntax': syntax(['json']) },
  },
  {
    files: [
      'src/infra/unsplash/unsplash.client.ts', // 공식 SDK(unsplash-js)를 더하지 않는다. 검색·다운로드 주소 두 개뿐
      'src/infra/llm/text-llm.service.ts', // OpenAI 호환 REST. 회사마다 SDK 를 깔지 않는다
    ],
    rules: { 'no-restricted-syntax': syntax(['fetch']) },
  },
  { files: ['src/infra/discord/**'], rules: { [IMPORTS]: imports(['discord.js']) } },
  { files: ['src/config/settings.ts'], rules: { [IMPORTS]: imports(['dotenv']) } },
  { files: ['src/infra/notion/**'], rules: { [IMPORTS]: imports(['@notionhq/client']) } },
  { files: ['src/infra/llm/**'], rules: { [IMPORTS]: imports(['@anthropic-ai/sdk']) } },
  { files: ['src/watchers/crypto/**'], rules: { [IMPORTS]: imports(['ccxt']) } },
  { files: ['src/app.module.ts'], rules: { [IMPORTS]: imports(['screens']) } }, // 화면을 앱에 연결하는 유일한 곳
);
