import {
  DAILY_TEMPLATE,
  DailyPageSummary,
} from '../../infra/notion/notion.map';
import { DateRange, shortLabel } from '../../shared/reflection/date-range';

/** 본문까지 보여줄 최대 항목 수. 넘으면 제목만 (Notion 호출 수·메시지 길이 보호) */
export const DETAIL_LIMIT = 8;
/** 항목 1개 본문 최대 글자 수 */
const BODY_CHARS = 400;

export interface LookupView {
  range: DateRange;
  pages: DailyPageSummary[];
  /** page id → 본문 줄. 없는 id = 제목만 / null = 불러오기 실패 */
  bodies: Map<string, string[] | null>;
  /** 분류 필터 (빈 배열 = 전부) */
  categories: string[];
  /** 범위에 오늘이 들어가면, 아직 정리 안 된 오늘 메모 수 (모르면 null) */
  unsavedToday: number | null;
}

const label = (c: string) => DAILY_TEMPLATE.labels[c] ?? c;

/** 조회 결과 → Discord 메시지 텍스트 (길면 채널이 2000자 단위로 나눠 보낸다) */
export function formatLookup(v: LookupView): string {
  const { range, pages } = v;
  const period =
    range.from === range.to ? range.from : `${range.from} ~ ${range.to}`;
  const filter = v.categories.length
    ? ` · ${v.categories.map(label).join('/')}만`
    : '';
  const head = `📖 **회고 조회: ${range.label}** (${period})${filter} · ${pages.length}개`;

  const out: string[] = [head];
  if (pages.length === 0) {
    out.push('이 기간에 저장된 회고가 없어.');
  } else {
    let lastDate = '';
    for (const p of pages) {
      if (p.date !== lastDate) {
        out.push('', `**${p.date ? shortLabel(p.date) : '(날짜 없음)'}**`);
        lastDate = p.date;
      }
      const cats = p.categories.length
        ? `[${p.categories.map(label).join(', ')}] `
        : '';
      const link = p.url ? ` [열기](<${p.url}>)` : '';
      out.push(`• ${cats}${p.title}${link}`);
      if (v.bodies.has(p.id)) {
        const body = v.bodies.get(p.id);
        if (body === null) out.push('   (본문을 못 불러왔어)');
        else if (body && body.length) {
          const text = body.join(' / ');
          out.push(
            `   ${text.length > BODY_CHARS ? text.slice(0, BODY_CHARS) + '…' : text}`,
          );
        }
      }
    }
    if (pages.length > DETAIL_LIMIT)
      out.push(
        '',
        `_항목이 ${DETAIL_LIMIT}개보다 많아서 제목만 보여줬어. 하루를 지정하면 본문까지 보여줄게._`,
      );
  }

  if (v.unsavedToday)
    out.push(
      '',
      `📝 아직 정리 안 된 오늘 메모 ${v.unsavedToday}개가 있어 (!회고 로 정리하면 여기 나와).`,
    );
  return out.join('\n');
}

export const USAGE = [
  '기간을 알아듣지 못했어. 이렇게 써줘:',
  '`!회고 @조회` (최근 7일) · `!회고 @조회 어제` · `!회고 @조회 지난주` · `!회고 @조회 11월`',
  '`!회고 @조회 12/1` · `!회고 @조회 12/1~12/7` · `!회고 @조회 지난주 배운 것`',
].join('\n');
