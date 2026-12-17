import { Module } from '@nestjs/common';
import { StateModule } from '../state/state.module';
import { EventBus } from './event-bus.service';
import { WatcherService, WATCHERS } from './watcher.service';
import { Watcher } from './event.types';
import { WATCHER_PLUGINS } from '../../watchers/index';

/** 감시자 목록은 src/watchers/index.ts 한 곳. 여기는 DI 연결만 (AgentsModule 과 같은 방식) */
@Module({
  imports: [StateModule, ...WATCHER_PLUGINS.map((p) => p.module)],
  providers: [
    EventBus,
    WatcherService,
    {
      provide: WATCHERS,
      useFactory: (...ws: Watcher[]) => ws,
      inject: WATCHER_PLUGINS.map((p) => p.watcher),
    },
  ],
  exports: [EventBus, WatcherService],
})
export class EventsModule {}
