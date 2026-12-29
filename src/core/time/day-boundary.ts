import { settings } from '../../config/settings';
/**
 * 5AM 하루 경계. 날짜 로직은 전부 여기를 경유한다.
 * 새벽 0~4시대는 '전날'로 본다. (예: 11/30 03:00 → 11/29 의 하루)
 */
export interface Day {
  /** 논리적 하루의 시작 (startHour:00:00.000) */
  start: Date;
  /** 다음 하루 시작 직전 (익일 startHour-1:59:59.999) */
  end: Date;
  /** 'YYYY-MM-DD' — Notion 날짜 property 등에 사용 */
  dateString: string;
}

export function getDay(
  now: Date = new Date(),
  startHour = settings.dayStartHour,
): Day {
  const start = new Date(now);
  if (now.getHours() < startHour) start.setDate(start.getDate() - 1);
  start.setHours(startHour, 0, 0, 0);

  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  end.setMilliseconds(end.getMilliseconds() - 1);

  const y = start.getFullYear();
  const m = String(start.getMonth() + 1).padStart(2, '0');
  const d = String(start.getDate()).padStart(2, '0');

  return { start, end, dateString: `${y}-${m}-${d}` };
}
