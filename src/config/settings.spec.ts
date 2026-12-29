import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderEnvExample, renderStatus } from './describe';
import { Env, EnvReader } from './env-reader';
import { buildSettings, SCRIPT_KEYS } from './settings';

const root = join(__dirname, '../..');
const build = (env: Env = {}) => {
  const reader = new EnvReader(env);
  return { s: buildSettings(reader), reader };
};

describe('기본값 (흩어져 있던 때와 같은 값)', () => {
  const { s, reader } = build();
  it('시간·횟수', () => {
    expect(s.dayStartHour).toBe(5);
    expect(s.server).toEqual({ port: 3000, databaseUrl: 'file:./dev.db' });
    expect(s.llm.model).toBe('claude-sonnet-5');
    expect(s.discord.askTimeoutMs).toBe(60_000);
    expect(s.alerts.dedupeMs).toBe(600_000);
    expect(s.notion.maxQueryPages).toBe(500);
    expect(s.reflection).toEqual({
      askTimeoutMs: 600_000,
      maxReorganize: 3,
      maxTokens: 8000,
    });
    expect(s.reflectionLookup).toEqual({
      defaultDays: 7,
      maxRangeDays: 92,
      detailLimit: 8,
      bodyChars: 400,
      maxTokens: 200,
    });
    expect(s.reflectionEdit).toEqual({
      instructionTimeoutMs: 300_000,
      confirmTimeoutMs: 300_000,
      maxTokens: 1500,
    });
    expect(s.reflectionDelete.confirmTimeoutMs).toBe(120_000);
    expect(s.reflectionPick.timeoutMs).toBe(120_000);
    expect(s.research).toEqual({
      maxSearches: 8,
      restateMaxTokens: 800,
      maxTokens: 16000,
      maxResumes: 5,
    });
    expect(s.coding).toEqual({
      timeoutMs: 1_800_000,
      baseBranch: undefined,
      claudeBin: 'claude',
      approveTimeoutMs: 1_800_000,
      reviseTimeoutMs: 600_000,
      maxRevisions: 2,
      specMaxTokens: 8000,
      checkTimeoutMs: 300_000,
      maxFixRounds: 2,
    });
    expect(s.learning).toEqual({ cron: '30 23 * * *', maxTokens: 8000 });
    expect(s.conversation).toEqual({
      sharedKey: 'main',
      idleMs: 7_200_000,
      compactAt: 24,
      keepRaw: 12,
      maxRawSent: 30,
      maxTurnChars: 4000,
      classifierTurns: 6,
      classifierMaxTokens: 400,
      replyMaxTokens: 1500,
      compactMaxTokens: 800,
      carryMaxTokens: 300,
    });
  });
  it('이벤트 비서', () => {
    expect(s.scheduler).toEqual({ disabled: false, timezone: 'Asia/Seoul' });
    expect(s.events).toEqual({
      dedupeMs: 86_400_000,
      rateLimit: 6,
      rateWindowMs: 3_600_000,
    });
    expect(s.watchers).toEqual({
      disabled: false,
      maxBackoffMs: 3_600_000,
      alertAfterFailures: 3,
    });
    expect(s.crypto).toEqual({
      disabled: false,
      intervalMs: 300_000,
      exchange: 'upbit',
      symbols: ['BTC/KRW', 'ETH/KRW'],
      signal: { movePct: 5, rsiPeriod: 14, overbought: 70, oversold: 30 },
      requestTimeoutMs: 15_000,
      explainMaxTokens: 600,
    });
    expect(s.notionWatch).toEqual({
      disabled: false,
      intervalMs: 180_000,
      settleMs: 300_000,
      only: [],
      snapshotMaxLines: 400,
      summaryMaxTokens: 500,
    });
    expect(reader.problems).toEqual([]);
  });
});

describe('.env 값 읽기', () => {
  it('단위를 바꿔 적용한다', () => {
    const { s } = build({
      CODING_TIMEOUT_MIN: '7',
      EVENT_DEDUPE_HOURS: '2',
      CRYPTO_WATCH: 'BTC/USDT, SOL/USDT',
      WATCHERS_DISABLED: '1',
    });
    expect(s.coding.timeoutMs).toBe(420_000);
    expect(s.events.dedupeMs).toBe(7_200_000);
    expect(s.crypto.symbols).toEqual(['BTC/USDT', 'SOL/USDT']);
    expect(s.watchers.disabled).toBe(true);
  });
  it('빈 값은 0 이 아니라 기본값', () => {
    const { s, reader } = build({ CODING_TIMEOUT_MIN: '', CLAUDE_MODEL: ' ' });
    expect(s.coding.timeoutMs).toBe(1_800_000);
    expect(s.llm.model).toBe('claude-sonnet-5');
    expect(reader.problems).toEqual([]);
  });
  it('숫자가 아니면 기본값을 쓰고 알린다', () => {
    const { s, reader } = build({ CODING_TIMEOUT_MIN: '30분' });
    expect(s.coding.timeoutMs).toBe(1_800_000);
    expect(reader.problems).toHaveLength(1);
  });
  it('대화 기억은 지금까지 쓰던 #메인 채널 ID 로 이어진다', () => {
    const { s } = build({ DISCORD_CHANNEL_MAIN: '123' });
    expect(s.conversation.sharedKey).toBe('123');
  });
  it('NOTION_DB_* 는 값이 있는 것만 모은다', () => {
    const { s } = build({ NOTION_DB_STUDY: 'x', NOTION_DB_WEEKLY: '' });
    expect(s.notion.databases).toEqual({ NOTION_DB_STUDY: 'x' });
  });
});

describe('빠지거나 어긋난 설정 찾기', () => {
  it('.env.example 이 settings.ts 와 같다 (다르면 npm run settings -- --example)', () => {
    const file = readFileSync(join(root, '.env.example'), 'utf-8');
    expect(file.replace(/\r\n/g, '\n')).toBe(
      renderEnvExample(build().reader.keys, SCRIPT_KEYS),
    );
  });
  it('scripts/ 가 읽는 키도 모두 목록에 있다', () => {
    const known = new Set([
      ...build().reader.keys.map((k) => k.key),
      ...SCRIPT_KEYS.map(([k]) => k),
    ]);
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? files(p) : [p];
      });
    const used = files(join(root, 'scripts'))
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) => [
        ...readFileSync(f, 'utf-8').matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g),
      ])
      .map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect([...new Set(used)].filter((k) => !known.has(k))).toEqual([]);
  });
  it('상태 표에 토큰·ID 값을 찍지 않고, 모르는 키를 알려준다', () => {
    const env = {
      DISCORD_BOT_TOKEN: 'secret-token',
      NOTION_DB_DAILY: 'db-id',
      KMU_API_KEY: 'secret-kmu',
    };
    const out = renderStatus(
      build(env).reader.keys,
      SCRIPT_KEYS,
      [],
      env,
      Object.keys(env),
    );
    expect(out).not.toMatch(/secret-token|db-id|secret-kmu/);
    expect(out).toContain('코드가 읽지 않는 키: KMU_API_KEY');
    expect(out).toContain('ANTHROPIC_API_KEY');
  });
});
