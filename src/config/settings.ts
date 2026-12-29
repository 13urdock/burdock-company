import * as dotenv from 'dotenv';
import { Env, EnvReader, withoutBotEnv } from './env-reader';

/**
 * ★ 설정은 전부 여기 있다. 시간·횟수·모델·채널·DB 를 바꾸려면 이 파일이나 .env 만 고친다.
 *
 * - env.xxx('KEY', 기본값, 설명) : .env 로 바꿀 수 있는 값. .env 에 없으면 기본값
 * - 그냥 숫자                    : 코드에서만 바꾸는 값. 여기서 고치고 커밋한다
 *
 * 지금 값 보기: npm run settings / .env.example 다시 만들기: npm run settings -- --example
 * 다른 파일은 process.env 를 직접 읽지 못한다 (eslint.guard.config.mjs 가 막는다).
 *
 * 여기 없는 것: 프롬프트(*.prompt.ts), 봇의 명령어·의도 선언(각 *.agent.ts),
 * Discord·Notion 이 정한 글자 수 한도(우리가 못 바꾸는 값).
 */

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

interface CompatibleProvider {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

function compatibleProviders(
  env: EnvReader,
): Partial<Record<string, CompatibleProvider>> {
  return {
    openai: {
      apiKey: env.secret('OPENAI_API_KEY', 'LLM_PROVIDERS 의 openai'),
      baseUrl: env.text(
        'OPENAI_BASE_URL',
        'https://api.openai.com/v1',
        'openai 주소',
      ),
      model: env.text('OPENAI_MODEL', 'gpt-4o-mini', 'openai 모델'),
    },
    gemini: {
      apiKey: env.secret('GEMINI_API_KEY', 'LLM_PROVIDERS 의 gemini'),
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: env.text('GEMINI_MODEL', 'gemini-2.5-flash', 'gemini 모델'),
    },
    custom: {
      apiKey: env.secret(
        'CUSTOM_LLM_API_KEY',
        'LLM_PROVIDERS 의 custom (OpenAI 호환 API 아무거나)',
      ),
      baseUrl: env.id('CUSTOM_LLM_BASE_URL', 'custom 주소'),
      model: env.id('CUSTOM_LLM_MODEL', 'custom 모델'),
    },
  };
}

export function buildSettings(env: EnvReader) {
  const mainChannel = env.id(
    'DISCORD_CHANNEL_MAIN',
    '#메인 — 자연어 입력. 라우터가 의도를 나눈다',
    true,
  );
  return {
    /** 하루의 시작(시). 회고·기록·대화 세션이 모두 이 시각에 날이 바뀐다 */
    dayStartHour: 5,

    server: {
      port: env.number('PORT', 3000, 'HTTP 포트 (/entries REST API)'),
      databaseUrl: env.text(
        'DATABASE_URL',
        'file:./dev.db',
        'SQLite 파일 위치. prisma 명령은 .env 에서만 읽어서 꼭 있어야 한다',
        true,
      ),
    },

    llm: {
      apiKey: env.secret('ANTHROPIC_API_KEY', 'Claude API 키', true),
      model: env.text(
        'CLAUDE_MODEL',
        'claude-sonnet-5',
        '모든 봇이 쓰는 Claude 모델',
      ),
      /**
       * api: ANTHROPIC_API_KEY 로 과금. subscription: 이 PC 에 로그인된 claude 로 보내 구독 한도에서 쓴다.
       * subscription 이면 API 키는 전혀 쓰지 않는다. 한도가 끝나면 오류로 끝난다
       */
      billing: env.oneOf(
        'CLAUDE_BILLING',
        ['api', 'subscription'],
        'Claude 사용료를 어디서 낼지: api(키) 또는 subscription(구독 로그인)',
      ),
      /** 블로그만 쓴다. 회고·대화는 다른 회사로 보내지 않는다 (infra/llm/text-llm.service.ts) */
      textProviders: env.list(
        'LLM_PROVIDERS',
        ['anthropic', 'openai', 'gemini', 'custom'],
        '블로그용 LLM 시도 순서. 앞이 실패하면 다음으로. 키가 없는 곳은 건너뛴다',
      ),
      /** OpenAI 호환 API. 이름은 LLM_PROVIDERS 에 적는 이름 */
      compatible: compatibleProviders(env),
      compatibleTimeoutMs: 2 * MIN,
      /** Claude 요청 하나의 최대 시간. 넘으면 끊고 connectionRetries 만큼 다시 보낸다 */
      requestTimeoutMs: 10 * MIN,
      /** 답을 받다가 연결이 끊겼을 때 처음부터 다시 보내는 횟수 */
      connectionRetries: 1,
      /** 호출하는 쪽이 따로 정하지 않았을 때의 답 길이 한도 */
      defaultMaxTokens: 8000,
      /** 답이 한도에서 잘리면 한 번 더 물을 때의 한도 (원래 한도의 4배와 비교해 큰 쪽) */
      truncatedMaxTokens: 8000,
    },

    discord: {
      botToken: env.secret('DISCORD_BOT_TOKEN', 'Discord 봇 토큰', true),
      /** 주제 채널이 비었을 때 마지막으로 쓰는 채널 */
      defaultChannel: env.id(
        'DISCORD_CHANNEL_ID',
        '기본 채널 (주제 채널과 #알림 이 비었을 때)',
      ),
      channels: {
        main: mainChannel,
        reflection: env.id('DISCORD_CHANNEL_REFLECTION', '#회고', true),
        dev: env.id('DISCORD_CHANNEL_DEV', '#개발 — !코딩, 접수 카드', true),
        research: env.id('DISCORD_CHANNEL_RESEARCH', '#리서치 — !리서치', true),
        alert: env.id('DISCORD_CHANNEL_ALERT', '#알림 — 오류·경고', true),
        study: env.id('DISCORD_CHANNEL_STUDY', '#학습 — !학습, 밤 자동 설명'),
        crypto: env.id(
          'DISCORD_CHANNEL_CRYPTO',
          '코인 알림 (비우면 #알림 으로)',
        ),
        notify: env.id(
          'DISCORD_CHANNEL_NOTIFY',
          'Notion 변화 알림 (비우면 #알림 으로)',
        ),
        blog: env.id(
          'DISCORD_CHANNEL_BLOG',
          '#블로그 포럼 — 원고 하나가 글 하나. 비우면 #메인 에서 진행',
        ),
      },
      /** 따로 정하지 않은 버튼 질문의 대기 시간 */
      askTimeoutMs: 60 * SEC,
    },

    alerts: {
      /** #알림 에 같은 문구를 다시 보내지 않는 시간 */
      dedupeMs: 10 * MIN,
    },

    notion: {
      token: env.secret(
        'NOTION_REFLECTION_TOKEN',
        'Notion 통합(integration) 토큰',
        true,
      ),
      /** 봇이 글을 쓰고 읽는 DB. 추가하면 notion.map.ts 의 NOTION_DBS 에도 한 줄 */
      db: {
        daily: env.id('NOTION_DB_DAILY', '일간 회고 DB — !회고', true),
        research: env.id('NOTION_DB_RESEARCH', '리서치 DB — !리서치', true),
      },
      /** .env 키 → DB id. 감시자는 여기 있는 DB 를 전부 본다 */
      databases: env.startingWith(
        'NOTION_DB_',
        '그 밖의 DB (WEEKLY, MONTHLY, STUDY …). 적어 두면 Notion 감시자가 변화를 본다',
      ),
      /** 조회 한 번에 가져올 페이지 상한 */
      maxQueryPages: 500,
    },

    // ── 봇별 ─────────────────────────────────────────────

    /** !회고 */
    reflection: {
      /** 저장 버튼 대기. 추천 질문에 답을 쓰는 시간까지 포함 */
      askTimeoutMs: 10 * MIN,
      /** "다시 정리" 최대 횟수 */
      maxReorganize: 3,
      maxTokens: 8000,
    },
    /** !회고 @조회 */
    reflectionLookup: {
      /** 날짜를 안 적으면 최근 며칠 */
      defaultDays: 7,
      /** 한 번에 볼 수 있는 최대 기간(일) */
      maxRangeDays: 92,
      /** 항목이 이보다 많으면 제목만 */
      detailLimit: 8,
      /** 본문 미리보기 글자 수 */
      bodyChars: 400,
      maxTokens: 200,
    },
    /** !회고 @수정 */
    reflectionEdit: {
      instructionTimeoutMs: 5 * MIN,
      confirmTimeoutMs: 5 * MIN,
      maxTokens: 1500,
    },
    /** !회고 @삭제 */
    reflectionDelete: {
      confirmTimeoutMs: 2 * MIN,
    },
    /** 수정·삭제에서 항목 고르기 버튼 대기 */
    reflectionPick: {
      timeoutMs: 2 * MIN,
    },

    /** !블로그 */
    blog: {
      /** 봇이 여는 포럼 글에 붙이는 태그. 글쓰기 규칙이 경제 글 기준이라 지금은 하나뿐 */
      forumTag: '경제 블로그',
      naverId: env.id('NAVER_BLOG_ID', '네이버 블로그 아이디 — !블로그 저장'),
      unsplashKey: env.secret(
        'UNSPLASH_ACCESS_KEY',
        '사진 검색 — !블로그 이미지',
      ),
      /** 무엇을 할지 고르는 버튼 */
      askTimeoutMs: 5 * MIN,
      /** 글쓰기: 주제 확인, 고칠 점 쓰기, 원고 읽기 */
      writeAskTimeoutMs: 20 * MIN,
      /** 자료를 찾는 웹 검색 최대 횟수 (비용 상한) */
      maxSearches: 10,
      researchMaxTokens: 16000,
      planMaxTokens: 4000,
      draftMaxTokens: 12000,
      reviewMaxTokens: 3000,
      /** 초안 뒤 다시 쓰기 최대 횟수. 그래도 남은 것은 원고와 함께 알려준다 */
      maxRewrites: 5,
      /** 뜻을 읽는 검토(LLM) 최대 횟수 */
      maxReviews: 3,
      /** 답의 형식이 틀렸을 때까지 합쳐 같은 것을 묻는 횟수 */
      maxAsks: 3,
      /** 열린 창에서 직접 로그인하고 Yes 를 누를 때까지 */
      loginTimeoutMs: 10 * MIN,
      infographicMaxTokens: 8000,
      imageRequestTimeoutMs: 30 * SEC,
      /** 사진 한 장이 편집기에 올라갈 때까지 */
      uploadTimeoutMs: 40 * SEC,
      /** 글 사이 쉬는 시간. 너무 빠르면 네이버가 차단 페이지를 띄운다 */
      pauseMs: 5 * SEC,
      pauseJitterMs: 5 * SEC,
      /** 네이버 차단 페이지가 뜨면 이만큼 쉬고 한 번 더 */
      blockedRetryMs: 20 * SEC,
    },

    /** !리서치 */
    research: {
      /** 한 요청에 웹 검색 최대 횟수 (비용 상한) */
      maxSearches: 8,
      /** 요청을 다시 정리할 때 */
      restateMaxTokens: 800,
      /** 검색하고 요약할 때 */
      maxTokens: 16000,
      /** 응답이 중간에 멈췄을 때 이어서 하는 최대 횟수 */
      maxResumes: 5,
    },

    /** !코딩 */
    coding: {
      timeoutMs:
        env.number('CODING_TIMEOUT_MIN', 30, '!코딩 한 번의 최대 시간(분)') *
        MIN,
      baseBranch: env.id(
        'CODING_BASE_BRANCH',
        '!코딩 이 새 브랜치를 만들 때 출발점. 비우면 지금 봇이 도는 브랜치',
      ),
      claudeBin: env.text('CLAUDE_CODE_BIN', 'claude', 'claude 실행 파일'),
      approveTimeoutMs: 30 * MIN,
      reviseTimeoutMs: 10 * MIN,
      /** 명세 고치기 최대 횟수 */
      maxRevisions: 2,
      specMaxTokens: 8000,
      /** npm run check 한 번의 최대 시간 */
      checkTimeoutMs: 5 * MIN,
      /** 검사가 실패하면 Claude Code 에게 고치라고 돌려보내는 최대 횟수 */
      maxFixRounds: 2,
    },

    /** !학습 + 밤 자동 설명 */
    learning: {
      cron: env.text(
        'LEARNING_CRON',
        '30 23 * * *',
        '밤 학습 설명 시각 (분 시 일 월 요일)',
      ),
      maxTokens: 8000,
    },

    /** #메인 라우터와 이어지는 대화 */
    conversation: {
      /**
       * 대화 기억의 이름표. 모든 화면이 함께 쓴다 (Discord #메인 = 웹 대시보드).
       * 이미 이 값으로 저장된 대화가 있어서 #메인 채널 ID 를 그대로 쓴다. 바꾸면 이전 대화가 끊긴다
       */
      sharedKey: mainChannel ?? 'main',
      /** 이만큼 아무 말이 없으면 새 세션 */
      idleMs: 2 * HOUR,
      /** 원문(요약 안 된) 턴이 이만큼 쌓이면 압축 시작 */
      compactAt: 24,
      /** 압축 후에도 원문으로 남겨 둘 최근 턴 수 */
      keepRaw: 12,
      /** LLM 에 원문으로 보내는 턴 상한 (압축이 실패해도 이 이상은 안 보냄) */
      maxRawSent: 30,
      /** 한 턴 저장 상한 (아주 긴 붙여넣기로 토큰이 폭발하지 않게) */
      maxTurnChars: 4000,
      /** 분류기에 참고로 보내는 최근 턴 수 */
      classifierTurns: 6,
      classifierMaxTokens: 400,
      replyMaxTokens: 1500,
      compactMaxTokens: 800,
      carryMaxTokens: 300,
    },

    // ── 이벤트 비서: 스케줄 · 감시자 → 이벤트 버스 → 봇 ────────

    scheduler: {
      disabled: env.flag('SCHEDULER_DISABLED', '1 이면 스케줄 실행을 끔'),
      timezone: env.text(
        'SCHEDULE_TIMEZONE',
        'Asia/Seoul',
        '스케줄(cron) 시간대',
      ),
    },
    events: {
      dedupeMs:
        env.number(
          'EVENT_DEDUPE_HOURS',
          24,
          '같은 이벤트를 다시 알리지 않는 시간(시간)',
        ) * HOUR,
      /** rateWindowMs 안에 종류(topic)당 최대 알림 수 */
      rateLimit: env.number(
        'EVENT_RATE_LIMIT',
        6,
        '1시간에 종류당 최대 알림 수',
      ),
      rateWindowMs: HOUR,
    },
    watchers: {
      disabled: env.flag('WATCHERS_DISABLED', '1 이면 감시자를 전부 끔'),
      /** 실패가 이어져도 최소 이 간격으로는 다시 시도 */
      maxBackoffMs: HOUR,
      /** 연속 실패가 이 횟수가 되면 #알림 */
      alertAfterFailures: 3,
    },

    /** 코인 감시 (공개 시세만. 분석·학습용) */
    crypto: {
      disabled: env.flag('CRYPTO_WATCH_DISABLED', '1 이면 코인 감시를 끔'),
      intervalMs:
        env.number('CRYPTO_INTERVAL_MIN', 5, '코인 시세 확인 간격(분)') * MIN,
      exchange: env.text('CRYPTO_EXCHANGE', 'upbit', 'CCXT 거래소 이름'),
      symbols: env.list(
        'CRYPTO_WATCH',
        ['BTC/KRW', 'ETH/KRW'],
        '감시할 코인 (쉼표로 구분)',
      ),
      signal: {
        movePct: env.number(
          'CRYPTO_MOVE_PCT',
          5,
          '24시간 등락 알림 기준(%). 5 = ±5%',
        ),
        rsiPeriod: 14,
        overbought: 70,
        oversold: 30,
      },
      requestTimeoutMs: 15 * SEC,
      explainMaxTokens: 600,
    },

    /** Notion 변화 감시와 요약 */
    notionWatch: {
      disabled: env.flag('NOTION_WATCH_DISABLED', '1 이면 Notion 감시를 끔'),
      intervalMs:
        env.number('NOTION_WATCH_INTERVAL_MIN', 3, 'Notion 확인 간격(분)') *
        MIN,
      settleMs:
        env.number(
          'NOTION_SETTLE_MIN',
          5,
          '마지막 수정 뒤 이만큼(분) 조용해야 알림',
        ) * MIN,
      /** 비우면 값이 있는 NOTION_DB_* 전부 */
      only: env.list(
        'NOTION_WATCH',
        [],
        '감시할 DB 키만 골라 적기 (예: NOTION_DB_DAILY,NOTION_DB_STUDY)',
      ),
      /** 전후 비교용으로 저장하는 줄 수 */
      snapshotMaxLines: 400,
      summaryMaxTokens: 500,
    },
  };
}

export type Settings = ReturnType<typeof buildSettings>;

/** 봇이 아니라 scripts/ (점검 도구)가 직접 읽는 키. 이름과 설명만 여기 모은다 */
export const SCRIPT_KEYS: [key: string, about: string][] = [
  ['WATCH_LOOKBACK_MIN', 'watch-once 가 되돌아볼 시간(분, 기본 60)'],
];

// .env 를 여기서 읽는다 → settings 를 쓰는 파일은 로드 순서를 신경 쓸 필요가 없다.
// 이미 있는 환경 변수는 덮어쓰지 않는다. 테스트는 PC 의 .env 에 흔들리지 않게 읽지 않는다.
const inFile =
  process.env.NODE_ENV === 'test'
    ? undefined
    : dotenv.config({ quiet: true }).parsed;

const reader = new EnvReader(process.env);
export const settings: Settings = buildSettings(reader);
export const envKeys = reader.keys;
export const settingsProblems = reader.problems;

/**
 * 자식 프로세스(claude CLI, 검사)에 넘길 환경 변수. 봇의 설정과 비밀 값은 빼고 넘긴다.
 * ANTHROPIC_API_KEY 가 있으면 `claude -p` 는 구독 대신 항상 그 키로 과금한다
 */
export function childEnv(extra: Env = {}): NodeJS.ProcessEnv {
  const botKeys = [...envKeys.map((k) => k.key), ...Object.keys(inFile ?? {})];
  return { ...withoutBotEnv(process.env, botKeys), ...extra };
}
