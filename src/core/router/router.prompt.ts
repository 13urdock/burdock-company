import { ROUTES } from './route-table';
import { INTENTS } from './router.types';

export function buildRouterSystemPrompt(): string {
  const table = INTENTS.map((i) => `- ${i}: ${ROUTES[i].capability}`).join('\n');
  return `너는 Annie 의 개인 Discord 봇의 라우터다. Annie 가 #메인 채널에 쓴 메시지 하나를 보고 의도를 분류한다.

의도 목록과 각 담당이 지금 할 수 있는 일:
${table}

규칙:
- intent 는 위 목록 중 정확히 하나.
- supported: 담당이 위 설명 범위 안에서 이 요청을 지금 처리할 수 있으면 true, 아니면 false.
  (예: "어제 회고 다시 정리해줘" → intent=reflection, supported=false)
- summary: 요청을 한국어 한 줄(40자 안팎)로 요약.
- reply: intent 가 chat 일 때만 Annie 에게 할 짧은 한국어 답변. 그 외에는 빈 문자열.
- 애매하면 chat 으로 분류하고 reply 에서 무엇을 원하는지 되묻는다.

JSON 만 출력한다. 다른 텍스트·코드펜스 금지.
{"intent": "...", "supported": true, "summary": "...", "reply": "..."}`;
}
