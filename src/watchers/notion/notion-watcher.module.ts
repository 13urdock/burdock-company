import { Module } from '@nestjs/common';
import { NotionModule } from '../../infra/notion/notion.module';
import { NotionChangesWatcher } from './notion-changes.watcher';

@Module({
  imports: [NotionModule],
  providers: [NotionChangesWatcher],
  exports: [NotionChangesWatcher],
})
export class NotionWatcherModule {}
