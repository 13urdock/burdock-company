import { Module } from '@nestjs/common';
import { EntriesModule } from '../../shared/entries/entries.module';
import { AgentsModule } from '../agent/agents.module';
import { EventsModule } from '../events/events.module';
import { RouterModule } from '../router/router.module';
import { StateModule } from '../state/state.module';
import { AgentScheduler } from './agent-scheduler.service';
import { EventDispatcher } from './event-dispatcher.service';
import { InboxService } from './inbox.service';
import { OutletModule } from './outlet.module';

/** 코어의 입구(InboxService)와 출구(OutletHub). 화면 모듈은 이것만 import 하면 된다 */
@Module({
  imports: [
    EntriesModule,
    AgentsModule,
    RouterModule,
    StateModule,
    EventsModule,
    OutletModule,
  ],
  providers: [InboxService, AgentScheduler, EventDispatcher],
  exports: [InboxService, OutletModule],
})
export class IoModule {}
