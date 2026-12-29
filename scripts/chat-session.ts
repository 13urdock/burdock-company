/**
 * #메인 이어지는 대화 standalone 검증 (Discord 없이, 실제 DB + 실제 LLM).
 * 스크린샷에서 실패했던 대화를 그대로 재현해서, 앞 대화를 기억하는지 본다.
 *
 * 실행 (PowerShell, C:\dev\current\agent):
 *   npx prisma migrate dev --name add_conversation   # 처음 한 번 (테이블 생성)
 *   npx ts-node scripts/chat-session.ts               # 대화 재현
 *   npx ts-node scripts/chat-session.ts --show        # 저장된 세션·턴만 출력 (LLM 호출 없음)
 *
 * 테스트 대화는 channelId 'script-test' 로 저장되고, 시작할 때 지운다 (실제 #메인 기록은 안 건드림).
 * 필요한 .env: ANTHROPIC_API_KEY, DATABASE_URL (값은 출력하지 않음)
 */
import 'dotenv/config';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { LlmService } from '../src/infra/llm/llm.service';
import { ConversationService } from '../src/core/conversation/conversation.service';
import { ChatAgent } from '../src/agents/chat/chat.agent';
import { IntentClassifier } from '../src/core/router/intent-classifier';
import { AgentRegistry } from '../src/core/agent/agent.registry';
import { getDay } from '../src/core/time/day-boundary';
import type { Channel } from '../src/core/channel/channel.types';
import { settings } from '../src/config/settings';

const CHANNEL = 'script-test';
const SCRIPT = [
  '네 모델은 뭐야 지금?',
  'haiku인지 sonnet인지 그런 거',
  '응 맞아',
  '방금 내가 뭐 물어봤었지?',
];

async function main() {
  const prisma = new PrismaService();
  const llm = new LlmService();
  const conversations = new ConversationService(prisma, llm);

  if (process.argv.includes('--show')) {
    const convs = await prisma.conversation.findMany({
      where: { channelId: CHANNEL },
      include: { turns: { orderBy: { id: 'asc' } } },
    });
    console.dir(convs, { depth: 3 });
    return;
  }

  // 이전 테스트 기록 정리 (턴은 onDelete: Cascade 로 같이 지워짐)
  await prisma.conversation.deleteMany({ where: { channelId: CHANNEL } });

  const chat = new ChatAgent(llm, conversations);
  // 분류기는 등록된 스킬로 의도 목록을 만든다. 여기선 대화 봇만 등록 (chat 분류만 보면 됨)
  const classifier = new IntentClassifier(llm, new AgentRegistry([chat]));
  const channel: Channel = {
    kind: 'interactive',
    id: CHANNEL,
    send: async (t) => console.log(`  봇: ${t}`),
    ask: async () => ({ status: 'unsupported' }),
  };

  for (const text of SCRIPT) {
    console.log(`\nAnnie: ${text}`);
    // 라우터가 하는 일을 그대로: 세션 → 직전 대화 → 기록 → 분류 → 대화 봇
    const conv = await conversations.current(CHANNEL);
    const w = await conversations.window(conv.id);
    await conversations.addTurn(conv.id, 'user', text);
    const c = await classifier.classify(
      text,
      w.turns.slice(-settings.conversation.classifierTurns),
    );
    console.log(`  (분류: ${c.intent})`);
    if (c.intent !== 'chat') continue;

    const r = await chat.run({
      userId: 'script',
      input: {
        conversationId: conv.id,
        text,
        capabilities: '- (테스트: 기능 목록 생략)',
        running: [],
        recent: [],
      },
      channel,
      day: getDay(new Date()),
      now: () => new Date(),
      log: (m) => console.log(`  [log] ${m}`),
    });
    console.log(`  (${r.summary})`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
