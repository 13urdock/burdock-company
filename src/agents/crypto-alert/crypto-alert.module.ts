import { Module } from '@nestjs/common';
import { LlmModule } from '../../infra/llm/llm.module';
import { CryptoAlertAgent } from './crypto-alert.agent';

@Module({
  imports: [LlmModule],
  providers: [CryptoAlertAgent],
  exports: [CryptoAlertAgent],
})
export class CryptoAlertModule {}
