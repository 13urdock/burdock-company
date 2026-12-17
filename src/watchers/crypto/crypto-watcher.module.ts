import { Module } from '@nestjs/common';
import { CryptoMarketWatcher } from './crypto-market.watcher';

@Module({ providers: [CryptoMarketWatcher], exports: [CryptoMarketWatcher] })
export class CryptoWatcherModule {}
