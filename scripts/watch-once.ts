/**
 * 감시자 standalone 검증 (Discord·NestJS·DB 없이). 감시자를 두 번 돌려서 무엇을 알릴지 출력만 한다.
 * 저장소는 메모리라 실제 봇의 기준값(cursor·RSI 구간)은 건드리지 않는다.
 *
 * 실행 (PowerShell, C:\dev\current\agent):
 *   npx ts-node scripts/watch-once.ts crypto     # 업비트 공개 시세 → RSI·24h 등락 (키 필요 없음)
 *   npx ts-node scripts/watch-once.ts notion     # Notion DB 들 → 1회차는 기준만, 2회차는 최근 N분 변화
 *   $env:WATCH_LOOKBACK_MIN=120; npx ts-node scripts/watch-once.ts notion   # 2시간 전부터 본다
 */
import 'dotenv/config';
import type { WatcherContext } from '../src/core/events/event.types';
import { CryptoMarketWatcher } from '../src/watchers/crypto/crypto-market.watcher';
import { NotionChangesWatcher } from '../src/watchers/notion/notion-changes.watcher';
import { NotionService } from '../src/infra/notion/notion.service';

async function main() {
  const which = process.argv[2];
  const mem = new Map<string, unknown>();
  const ctx: WatcherContext = {
    store: {
      get: async <T>(k: string) => (mem.get(k) as T) ?? null,
      set: async (k, v) => void mem.set(k, v),
    },
    now: () => new Date(),
    log: (m) => console.log(`  [log] ${m}`),
  };

  const watcher = which === 'crypto' ? new CryptoMarketWatcher() : which === 'notion' ? new NotionChangesWatcher(new NotionService()) : null;
  if (!watcher) {
    console.log('사용법: npx ts-node scripts/watch-once.ts crypto|notion');
    process.exit(1);
  }
  const off = watcher.disabledReason?.();
  if (off) console.log(`(주의) 봇에서는 꺼져 있음: ${off}`);

  console.log('1회차 (기준값 잡기):');
  console.log(JSON.stringify(await watcher.poll(ctx), null, 2));

  if (which === 'crypto') {
    // 기준을 '중립' 으로 되돌려서, 지금 과매수/과매도면 알림이 어떻게 나오는지 본다
    for (const k of mem.keys()) if (k.startsWith('zone:')) mem.set(k, 'neutral');
  } else {
    const back = Number(process.env.WATCH_LOOKBACK_MIN ?? 60) * 60_000;
    for (const k of mem.keys()) mem.set(k, new Date(Date.now() - back).toISOString());
  }
  console.log('2회차 (변화로 잡힐 것들):');
  console.log(JSON.stringify(await watcher.poll(ctx), null, 2));
}

main().catch((e) => {
  console.error('실패:', e?.message ?? e);
  process.exit(1);
});
