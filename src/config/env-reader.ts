/** .env 키 하나에 대한 설명. .env.example 과 `npm run settings` 표는 이 기록에서 만든다 */
export interface EnvKey {
  key: string;
  about: string;
  kind: 'secret' | 'id' | 'value' | 'switch' | 'prefix';
  /** .env 에 없을 때 쓰는 값. undefined 면 기본값이 없다 */
  fallback?: string;
  /** 없으면 봇이 제대로 동작하지 않는 키 */
  required: boolean;
  /** .env 에 값이 있는가 */
  set: boolean;
}

export type Env = Record<string, string | undefined>;

/**
 * .env 값을 타입에 맞게 읽으면서, 어떤 키를 읽었는지 기록한다.
 * - 빈 값(`KEY=`)은 없는 것과 같게 본다. Number('') 이 0 이라 제한 시간이 0분이 되는 사고를 막는다
 * - 숫자 자리에 숫자가 아닌 값이 오면 기본값을 쓰고 problems 에 남긴다
 */
export class EnvReader {
  readonly keys: EnvKey[] = [];
  readonly problems: string[] = [];

  constructor(private readonly env: Env) {}

  /** 토큰·비밀번호. 화면에 값을 절대 찍지 않는다 */
  secret(key: string, about: string, required = false): string | undefined {
    return this.read({ key, about, kind: 'secret', required });
  }

  /** 채널 ID·DB ID 처럼 기본값이 없는 값 */
  id(key: string, about: string, required = false): string | undefined {
    return this.read({ key, about, kind: 'id', required });
  }

  text(key: string, fallback: string, about: string, required = false): string {
    return this.value(key, fallback, about, required) ?? fallback;
  }

  /** 정해진 값 중 하나. 모르는 값이면 봇을 켜지 않는다 (과금 방식처럼 짐작하면 안 되는 설정용) */
  oneOf<T extends string>(
    key: string,
    choices: readonly [T, ...T[]],
    about: string,
  ): T {
    const raw = this.value(key, choices[0], about) ?? choices[0];
    const found = choices.find((c) => c === raw);
    if (!found)
      throw new Error(
        `.env 의 ${key}=${raw} 는 쓸 수 없는 값. ${choices.join(' 또는 ')} 로 적기`,
      );
    return found;
  }

  number(key: string, fallback: number, about: string): number {
    const raw = this.value(key, String(fallback), about);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
    this.problems.push(
      `${key}=${raw} 는 숫자가 아님 → 기본값 ${fallback} 사용`,
    );
    return fallback;
  }

  /** 쉼표로 나눈 목록 */
  list(key: string, fallback: string[], about: string): string[] {
    const items = (this.value(key, fallback.join(','), about) ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return items.length ? items : fallback;
  }

  /** `KEY=1` 일 때만 켜지는 스위치 */
  flag(key: string, about: string): boolean {
    const raw = this.read({
      key,
      about,
      kind: 'switch',
      fallback: '0',
      required: false,
    });
    return raw === '1';
  }

  /** 이름이 prefix 로 시작하고 값이 있는 키 전부 */
  startingWith(prefix: string, about: string): Record<string, string> {
    const found: Record<string, string> = {};
    for (const key of Object.keys(this.env).sort()) {
      const v = this.env[key]?.trim();
      if (key.startsWith(prefix) && v) found[key] = v;
    }
    this.keys.push({
      key: `${prefix}*`,
      about,
      kind: 'prefix',
      required: false,
      set: Object.keys(found).length > 0,
    });
    return found;
  }

  private value(
    key: string,
    fallback: string,
    about: string,
    required = false,
  ) {
    return this.read({ key, about, kind: 'value', fallback, required });
  }

  private read(def: Omit<EnvKey, 'set'>): string | undefined {
    const v = this.env[def.key]?.trim() || undefined;
    this.keys.push({ ...def, set: v !== undefined });
    return v;
  }
}

const SECRET_NAME = /(_|^)(KEY|TOKEN|SECRET|PASSWORD)$/i;

/** 봇의 설정(botKeys)과 이름이 비밀 값처럼 생긴 것을 뺀 환경. CLAUDE_CODE_* 는 claude 로그인에 쓰여서 남긴다 */
export function withoutBotEnv(env: Env, botKeys: string[]): Env {
  const drop = new Set(botKeys.map((k) => k.toUpperCase()));
  return Object.fromEntries(
    Object.entries(env).filter(
      ([key]) =>
        key.toUpperCase().startsWith('CLAUDE_CODE_') ||
        !(drop.has(key.toUpperCase()) || SECRET_NAME.test(key)),
    ),
  );
}
