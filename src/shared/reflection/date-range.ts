/**
 * "어제", "지난주", "12/1~12/7" 같은 말 → 날짜 범위. LLM 없이 규칙으로만 (순수 함수).
 *
 * 모든 날짜는 'YYYY-MM-DD' 문자열로 다룬다. 기준인 today 는 5AM 경계가 이미 적용된
 * Day.dateString 이라서, 새벽 3시에 "어제"라고 하면 그 전날이 나온다 (day-boundary.ts).
 * 계산은 UTC 로만 해서 PC 시간대·서머타임에 흔들리지 않게 한다.
 */

export interface DateRange {
  /** 포함 */
  from: string;
  /** 포함 */
  to: string;
  /** 사람이 읽는 이름 ("지난주", "12/01") */
  label: string;
}

/** 한 번에 조회할 수 있는 최대 일수 (Notion 호출량·Discord 메시지 길이 보호) */
export const MAX_RANGE_DAYS = 92;
/** 인자 없이 조회하면 보여줄 기간 */
export const DEFAULT_DAYS = 7;

// --- 날짜 계산 (UTC) ---

function toUtc(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

/** 0=일 … 6=토 */
export function weekday(date: string): number {
  return toUtc(date).getUTCDay();
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);
}

/** 존재하는 날짜인지 (2/30 같은 것 거르기) */
export function isValidDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function ymd(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 연도 없는 날짜 → today 이전(포함)의 가장 가까운 그 날짜. "12/28" 을 1월에 말하면 작년 12/28 */
function resolveYearless(m: number, d: number, today: string): string | null {
  const y = Number(today.slice(0, 4));
  for (const year of [y, y - 1]) {
    if (!isValidDate(year, m, d)) continue;
    const s = ymd(year, m, d);
    if (s <= today) return s;
  }
  return null;
}

const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];
export function weekdayKo(date: string): string {
  return WEEKDAY_KO[weekday(date)];
}
export function shortLabel(date: string): string {
  return `${date.slice(5, 7)}/${date.slice(8, 10)} (${weekdayKo(date)})`;
}

function single(date: string, label?: string): DateRange {
  return { from: date, to: date, label: label ?? shortLabel(date) };
}

// --- 파싱 ---

/** 문장 안의 절대 날짜들. 찾은 자리는 지워서 다음 패턴이 다시 잡지 않게 한다 */
function findDates(text: string, today: string): string[] {
  const found: { at: number; date: string }[] = [];
  let rest = text;
  const take = (re: RegExp, toDate: (m: RegExpExecArray) => string | null) => {
    rest = rest.replace(re, (...args) => {
      const m = args.slice(0, -2) as unknown as RegExpExecArray;
      const at = args[args.length - 2] as number;
      const date = toDate(m);
      if (date) found.push({ at, date });
      return ' '.repeat(String(m[0]).length); // 위치 유지
    });
  };
  // 2026-12-01, 2026.12.1, 2026/12/01
  take(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/g, (m) => {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isValidDate(y, mo, d) ? ymd(y, mo, d) : null;
  });
  // 12월 1일
  take(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, (m) =>
    resolveYearless(Number(m[1]), Number(m[2]), today),
  );
  // 12/1, 12.1 (앞뒤가 숫자가 아닐 때만)
  take(/(?<![\d.])(\d{1,2})[/.](\d{1,2})(?![\d.])/g, (m) =>
    resolveYearless(Number(m[1]), Number(m[2]), today),
  );
  return found.sort((a, b) => a.at - b.at).map((f) => f.date);
}

/** 상대 표현. 순서 중요: 더 구체적인 것부터 */
function findRelative(t: string, today: string): DateRange | null {
  let m: RegExpExecArray | null;

  if ((m = /(?:최근|지난)\s*(\d{1,3})\s*일/.exec(t))) {
    const n = Number(m[1]);
    if (n >= 1)
      return {
        from: addDays(today, -(n - 1)),
        to: today,
        label: `최근 ${n}일`,
      };
  }
  if ((m = /(\d{1,3})\s*일\s*전/.exec(t)))
    return single(addDays(today, -Number(m[1])), `${m[1]}일 전`);
  if (/오늘/.test(t)) return single(today, '오늘');
  if (/엊그제|그저께|그제/.test(t)) return single(addDays(today, -2), '그저께');
  if (/어제/.test(t)) return single(addDays(today, -1), '어제');

  const monday = addDays(today, -((weekday(today) + 6) % 7)); // 월요일 시작
  if (/(?:지난|저번)\s*주/.test(t))
    return {
      from: addDays(monday, -7),
      to: addDays(monday, -1),
      label: '지난주',
    };
  if (/이번\s*주|금주/.test(t))
    return { from: monday, to: today, label: '이번 주' };

  const y = Number(today.slice(0, 4));
  const mo = Number(today.slice(5, 7));
  if (/(?:지난|저번)\s*달/.test(t)) {
    const [py, pm] = mo === 1 ? [y - 1, 12] : [y, mo - 1];
    return {
      from: ymd(py, pm, 1),
      to: ymd(py, pm, lastDayOfMonth(py, pm)),
      label: '지난달',
    };
  }
  if (/이번\s*달|이달/.test(t))
    return { from: ymd(y, mo, 1), to: today, label: '이번 달' };

  // "11월" (일 없이) → 그 달 전체. 아직 안 온 달이면 작년
  if ((m = /(?<!\d)(\d{1,2})\s*월(?!\s*\d)/.exec(t))) {
    const month = Number(m[1]);
    if (month >= 1 && month <= 12) {
      const year = ymd(y, month, 1) <= today ? y : y - 1;
      const end = ymd(year, month, lastDayOfMonth(year, month));
      return {
        from: ymd(year, month, 1),
        to: end < today ? end : today,
        label: `${year}년 ${month}월`,
      };
    }
  }
  return null;
}

/**
 * 문장 → 날짜 범위. 날짜 표현을 못 찾으면 null (호출부가 기본값 또는 LLM 으로 넘어간다).
 *  - 날짜 2개 → 그 사이 ("12/1~12/7", "12월 1일부터 12월 3일까지")
 *  - 날짜 1개 + "부터" → 그날부터 오늘까지
 *  - 날짜 1개 → 그 하루
 *  - 상대 표현 (오늘/어제/그저께/N일 전/최근 N일/이번 주/지난주/이번 달/지난달/N월)
 */
export function parseDateRange(text: string, today: string): DateRange | null {
  const t = text.trim();
  const dates = findDates(t, today);
  if (dates.length >= 2) {
    const [a, b] = [dates[0], dates[1]].sort();
    return { from: a, to: b, label: `${shortLabel(a)} ~ ${shortLabel(b)}` };
  }
  if (dates.length === 1) {
    if (/부터|이후/.test(t))
      return {
        from: dates[0],
        to: today,
        label: `${shortLabel(dates[0])} ~ 오늘`,
      };
    return single(dates[0]);
  }
  return findRelative(t, today);
}

/** 기간 말고는 아무 조건도 없는 요청인지 ("회고 보여줘", "") → 기본 기간으로 */
export function hasNoDateHint(text: string): boolean {
  const rest = text
    .replace(/!회고|@\S+/g, '')
    .replace(/\d+\s*번/g, '') // 항목 번호 ("2번") — pick-page 가 따로 읽는다
    // 분류 필터 말 먼저 (parseCategoryFilter 가 따로 읽는다)
    .replace(/배운|문제|잘한|learned|problem|keep/gi, '')
    // 조회 요청에 흔히 붙는 말
    .replace(
      /회고|조회|저장된|저장한|기록|보여\s*줘|보여|알려\s*줘|불러\s*와|찾아\s*줘|줘|좀|내|나의|뭐|했지|했더라|있어|목록|전부|만|것|거|들|였던|이었던|인|다|지워\s*줘|지워|삭제|수정|고쳐\s*줘|고쳐|바꿔\s*줘|바꿔|[?!.~,\s]/g,
      '',
    );
  return rest.length === 0;
}

export function defaultRange(today: string): DateRange {
  return {
    from: addDays(today, -(DEFAULT_DAYS - 1)),
    to: today,
    label: `최근 ${DEFAULT_DAYS}일`,
  };
}

/** 범위가 쓸 수 있는지. 문제가 있으면 사람이 읽을 이유, 없으면 null. 미래는 오늘까지로 자른다 */
export function checkRange(
  r: DateRange,
  today: string,
): { range: DateRange } | { error: string } {
  if (r.from > r.to)
    return { error: `시작(${r.from})이 끝(${r.to})보다 늦어.` };
  if (r.from > today) return { error: `${r.from} 은 아직 안 온 날이야.` };
  const to = r.to > today ? today : r.to;
  const days = daysBetween(r.from, to) + 1;
  if (days > MAX_RANGE_DAYS)
    return {
      error: `${days}일은 너무 길어. 한 번에 ${MAX_RANGE_DAYS}일까지만 볼 수 있어.`,
    };
  return { range: { ...r, to } };
}

/** "배운 것만", "문제였던 거" → Notion 분류 값. 없으면 빈 배열 (= 전부) */
export function parseCategoryFilter(text: string): string[] {
  const out: string[] = [];
  if (/배운|learned/i.test(text)) out.push('learned');
  if (/문제|problem/i.test(text)) out.push('problem');
  if (/잘한|keep/i.test(text)) out.push('keep');
  return out;
}
