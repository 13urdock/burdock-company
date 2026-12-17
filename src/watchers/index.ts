import type { Watcher } from '../core/events/event.types';

/**
 * 감시자 목록 (이벤트 출처). 새 감시자는 파일 하나 만들고 여기에 추가한다.
 * 봇 쪽은 { kind: 'event', topic } 트리거로 구독한다.
 */
export const WATCHER_PLUGINS: Watcher[] = [];
