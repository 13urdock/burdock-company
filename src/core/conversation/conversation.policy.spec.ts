import {
  isSessionExpired,
  selectForCompaction,
  toApiMessages,
} from './conversation.policy';
import { settings } from '../../config/settings';

const at = (s: string) => new Date(s); // 로컬 시각 기준

describe('isSessionExpired', () => {
  it('같은 하루 안, 2시간 미만이면 이어진다', () => {
    expect(
      isSessionExpired(at('2026-12-08T22:00:00'), at('2026-12-08T23:30:00')),
    ).toBe(false);
  });
  it('2시간 무응답이면 새 세션', () => {
    expect(
      isSessionExpired(at('2026-12-08T10:00:00'), at('2026-12-08T12:00:00')),
    ).toBe(true);
  });
  it('자정은 경계가 아니다 (새벽 1시는 아직 전날)', () => {
    expect(
      isSessionExpired(at('2026-12-08T23:50:00'), at('2026-12-09T00:30:00')),
    ).toBe(false);
  });
  it('오전 5시 경계를 넘으면 2시간 안이어도 새 세션', () => {
    expect(
      isSessionExpired(at('2026-12-09T04:50:00'), at('2026-12-09T05:10:00')),
    ).toBe(true);
  });
});

describe('selectForCompaction', () => {
  const turns = (n: number) => Array.from({ length: n }, (_, i) => i);
  it('기준 미만이면 압축 안 함', () => {
    expect(
      selectForCompaction(turns(settings.conversation.compactAt - 1)),
    ).toEqual([]);
  });
  it('기준 이상이면 최근 KEEP_RAW 개만 남기고 오래된 쪽을 고른다', () => {
    const n = settings.conversation.compactAt;
    const picked = selectForCompaction(turns(n));
    expect(picked).toEqual(turns(n - settings.conversation.keepRaw));
  });
});

describe('toApiMessages', () => {
  it('맨 앞 assistant 는 버리고, 연속된 같은 role 은 합친다', () => {
    expect(
      toApiMessages([
        { role: 'assistant', content: '안녕' },
        { role: 'user', content: 'a' },
        { role: 'user', content: 'b' },
        { role: 'assistant', content: 'c' },
        { role: 'user', content: '  ' },
        { role: 'user', content: 'd' },
      ]),
    ).toEqual([
      { role: 'user', content: 'a\n\nb' },
      { role: 'assistant', content: 'c' },
      { role: 'user', content: 'd' },
    ]);
  });
});
