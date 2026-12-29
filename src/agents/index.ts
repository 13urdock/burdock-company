import { Type } from '@nestjs/common';
import { Agent } from '../core/agent/agent.types';
import { ReflectionModule } from './reflection/reflection.module';
import { ReflectionAgent } from './reflection/reflection.agent';
import { ChatModule } from './chat/chat.module';
import { ChatAgent } from './chat/chat.agent';
import { ReflectionLookupModule } from './reflection-lookup/reflection-lookup.module';
import { ReflectionLookupAgent } from './reflection-lookup/reflection-lookup.agent';
import { ReflectionEditModule } from './reflection-edit/reflection-edit.module';
import { ReflectionEditAgent } from './reflection-edit/reflection-edit.agent';
import { ReflectionDeleteModule } from './reflection-delete/reflection-delete.module';
import { ReflectionDeleteAgent } from './reflection-delete/reflection-delete.agent';
import { ResearchModule } from './research/research.module';
import { ResearchAgent } from './research/research.agent';
import { CodingModule } from './coding/coding.module';
import { CodingAgent } from './coding/coding.agent';
import { LearningModule } from './learning/learning.module';
import { LearningAgent } from './learning/learning.agent';
import { BlogModule } from './blog/blog.module';
import { BlogAgent } from './blog/blog.agent';
import { CryptoAlertModule } from './crypto-alert/crypto-alert.module';
import { CryptoAlertAgent } from './crypto-alert/crypto-alert.agent';
import { NotionDigestModule } from './notion-digest/notion-digest.module';
import { NotionDigestAgent } from './notion-digest/notion-digest.agent';

/**
 * ★ 살아있는 스킬(봇) 목록. 여기 없으면 죽은 코드다.
 * 스킬 추가 = 폴더 하나 만들고 여기 한 줄 { module, agent }.
 * 라우터·AgentsModule 은 이 목록과 각 봇의 route 선언만 보고 동작한다.
 */
export const AGENT_PLUGINS: {
  module: Type<unknown>;
  agent: Type<Agent>;
}[] = [
  { module: ReflectionModule, agent: ReflectionAgent },
  { module: ChatModule, agent: ChatAgent },
  // !회고 하위 명령들 (@조회 / @수정 / @삭제) — 각각 독립 스킬
  { module: ReflectionLookupModule, agent: ReflectionLookupAgent },
  { module: ReflectionEditModule, agent: ReflectionEditAgent },
  { module: ReflectionDeleteModule, agent: ReflectionDeleteAgent },
  // 채널별 스킬: #리서치 !리서치 / #개발 !코딩 / #학습 !학습
  { module: ResearchModule, agent: ResearchAgent },
  { module: CodingModule, agent: CodingAgent },
  { module: LearningModule, agent: LearningAgent },
  // #메인 에서 바로: !블로그
  { module: BlogModule, agent: BlogAgent },
  // 이벤트 비서: 감시자(src/watchers)가 변화를 알리면 실행 (명령어 없음)
  { module: CryptoAlertModule, agent: CryptoAlertAgent },
  { module: NotionDigestModule, agent: NotionDigestAgent },
];
