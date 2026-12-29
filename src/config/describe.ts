import type { EnvKey } from './env-reader';

/** 지금 코드가 읽지 않지만 .env.example 에 남겨 둔 키 */
const RESERVED = ['TOGGL_API_TOKEN', 'TOGGL_WORKSPACE_ID'];

const named = (keys: EnvKey[]) => keys.filter((k) => k.kind !== 'prefix');

/** .env.example 전체 내용. 손으로 고치지 않는다 (npm run settings -- --example) */
export function renderEnvExample(
  keys: EnvKey[],
  scriptKeys: [string, string][],
): string {
  const required = named(keys).filter((k) => k.required);
  const optional = named(keys).filter((k) => !k.required);
  return [
    '# 이 파일은 src/config/settings.ts 에서 만든다: npm run settings -- --example',
    '# 처음이면 .env 로 복사해서 1번만 채우면 된다. 지금 상태 확인: npm run settings',
    '',
    '# ── 1. 꼭 채울 것 ──',
    ...required.flatMap((k) => [
      `# ${k.about}`,
      `${k.key}=${k.fallback ?? ''}`,
    ]),
    '',
    '# ── 2. 바꾸고 싶을 때만 (앞의 # 을 지우고 고친다. 적힌 값이 기본값) ──',
    ...optional.flatMap((k) => [
      `# ${k.about}`,
      `# ${k.key}=${k.fallback ?? ''}`,
    ]),
    ...keys
      .filter((k) => k.kind === 'prefix')
      .flatMap((k) => [`# ${k.key}: ${k.about}`]),
    '',
    '# ── 3. scripts/ 도구가 쓰는 것 ──',
    ...scriptKeys.flatMap(([key, about]) => [`# ${about}`, `# ${key}=`]),
    '',
    '# ── 4. 아직 코드가 읽지 않는 키 ──',
    ...RESERVED.map((k) => `# ${k}=`),
    '',
  ].join('\n');
}

/**
 * 지금 설정 상태 표. 토큰·ID 는 있음/없음만 보여주고 값은 찍지 않는다.
 * env: .env 와 환경 변수를 합친 값, inFile: .env 파일에 적힌 키 이름
 */
export function renderStatus(
  keys: EnvKey[],
  scriptKeys: [string, string][],
  problems: string[],
  env: Record<string, string | undefined>,
  inFile: string[],
): string {
  const line = (k: EnvKey) => {
    const hidden = k.kind === 'secret' || k.kind === 'id';
    const value = hidden
      ? k.set
        ? '있음'
        : '없음'
      : k.set
        ? `${env[k.key]}   (기본값 ${k.fallback || '없음'})`
        : k.fallback || '없음';
    const mark = k.required && !k.set ? '✗' : k.set ? '●' : ' ';
    return `${mark} ${k.key.padEnd(28)} ${value}\n    ${k.about}`;
  };
  const all = named(keys);
  const missing = all.filter((k) => k.required && !k.set);
  const known = new Set([
    ...all.map((k) => k.key),
    ...scriptKeys.map(([k]) => k),
  ]);
  const prefixes = keys
    .filter((k) => k.kind === 'prefix')
    .map((k) => k.key.slice(0, -1));
  const unknown = inFile.filter(
    (k) => !known.has(k) && !prefixes.some((p) => k.startsWith(p)),
  );
  return [
    '●: .env 에서 정함 / 표시 없음: 기본값 / ✗: 꼭 필요한데 없음',
    '',
    ...all.map(line),
    '',
    missing.length
      ? `꼭 필요한데 없는 키: ${missing.map((k) => k.key).join(', ')}`
      : '꼭 필요한 키는 모두 있음',
    ...problems.map((p) => `잘못된 값: ${p}`),
    ...(unknown.length
      ? [`.env 에 있지만 코드가 읽지 않는 키: ${unknown.join(', ')}`]
      : []),
    '제한 시간·횟수·토큰 한도 같은 나머지 값은 src/config/settings.ts 에 있음',
  ].join('\n');
}
