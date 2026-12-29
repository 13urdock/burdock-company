import { Type } from '@nestjs/common';
import type { Watcher } from '../core/events/event.types';
import { CryptoWatcherModule } from './crypto/crypto-watcher.module';
import { CryptoMarketWatcher } from './crypto/crypto-market.watcher';
import { NotionWatcherModule } from './notion/notion-watcher.module';
import { NotionChangesWatcher } from './notion/notion-changes.watcher';

/**
 * ★ 감시자(이벤트 출처) 목록. 새 감시자 = 폴더 하나 + 여기 한 줄 { module, watcher }.
 * 봇 쪽은 { kind: 'event', topic } 트리거로 구독한다 (감시자를 몰라도 됨).
 */
export const WATCHER_PLUGINS: {
  module: Type<unknown>;
  watcher: Type<Watcher>;
}[] = [
  { module: CryptoWatcherModule, watcher: CryptoMarketWatcher }, // topic: crypto.signal
  { module: NotionWatcherModule, watcher: NotionChangesWatcher }, // topic: notion.page-changed
];
