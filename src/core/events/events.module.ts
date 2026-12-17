import { Module } from '@nestjs/common';
import { StateModule } from '../state/state.module';
import { EventBus } from './event-bus.service';
import { WatcherService, WATCHERS } from './watcher.service';
import { WATCHER_PLUGINS } from '../../watchers/index';

@Module({
  imports: [StateModule],
  providers: [EventBus, WatcherService, { provide: WATCHERS, useValue: WATCHER_PLUGINS }],
  exports: [EventBus, WatcherService],
})
export class EventsModule {}
