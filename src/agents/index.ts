import { Type } from '@nestjs/common';
import { Agent } from '../core/agent/agent.types';
import { ReflectionModule } from './reflection/reflection.module';
import { ReflectionAgent } from './reflection/reflection.agent';
import { ChatModule } from './chat/chat.module';
import { ChatAgent } from './chat/chat.agent';
import { ReflectionLookupModule } from './reflection-lookup/reflection-lookup.module';
import { ReflectionLookupAgent } from './reflection-lookup/reflection-lookup.agent';

/**
 * ★ 살아있는 스킬(봇) 목록. 여기 없으면 죽은 코드다.
 * 스킬 추가 = 폴더 하나 만들고 여기 한 줄 { module, agent }.
 * 라우터·AgentsModule 은 이 목록과 각 봇의 route 선언만 보고 동작한다.
 */
export const AGENT_PLUGINS: { module: Type<unknown>; agent: Type<Agent<any, any>> }[] = [
  { module: ReflectionModule, agent: ReflectionAgent },
  { module: ChatModule, agent: ChatAgent },
  { module: ReflectionLookupModule, agent: ReflectionLookupAgent },
];
