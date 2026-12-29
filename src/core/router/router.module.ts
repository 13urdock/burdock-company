import { Module } from '@nestjs/common';
import { AgentsModule } from '../agent/agents.module';
import { LlmModule } from '../../infra/llm/llm.module';
import { EntriesModule } from '../../shared/entries/entries.module';
import { ConversationModule } from '../conversation/conversation.module';
import { OutletModule } from '../io/outlet.module';
import { RouterService } from './router.service';
import { IntentClassifier } from './intent-classifier';
import { CapabilityGapService } from './capability-gap.service';
import { AlertNotifier } from './alert-notifier';

@Module({
  imports: [
    AgentsModule,
    LlmModule,
    EntriesModule,
    ConversationModule,
    OutletModule,
  ],
  providers: [
    RouterService,
    IntentClassifier,
    CapabilityGapService,
    AlertNotifier,
  ],
  exports: [RouterService],
})
export class RouterModule {}
