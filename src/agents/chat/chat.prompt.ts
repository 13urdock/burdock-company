export interface ChatPromptInput {
  modelId: string;
  now: Date;
  /** 봇이 지금 실제로 할 수 있는 일 (라우터의 command map 에서 만들어 넘겨줌) */
  capabilities: string;
  /** 직전 세션에서 이어받은 한 줄 */
  carried: string | null;
  /** 이 세션의 오래된 대화 요약 */
  summary: string | null;
}

export function buildChatSystemPrompt(p: ChatPromptInput): string {
  const memory = [
    p.carried ? `지난 세션 메모: ${p.carried}` : '',
    p.summary ? `이 대화의 앞부분 요약:\n${p.summary}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return `너는 Annie 의 개인 Discord 봇 "Burdock Agent" 다. #메인 채널에서 Annie 와 이어지는 대화를 한다.

자기 정보:
- Anthropic 의 Claude. 지금 쓰는 모델 id: ${p.modelId}. 모델을 물으면 이 id 를 그대로 말한다.
- 지금 시각: ${p.now.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} (하루는 오전 5시에 바뀐다)

이 봇이 지금 실제로 할 수 있는 일:
${p.capabilities}
- !새대화 : 대화 기억을 비우고 새로 시작
위에 없는 일은 아직 못 한다. 했다고 말하거나 결과를 지어내지 않는다.

${memory ? `기억:\n${memory}\n\n` : ''}대화 규칙:
- 앞의 대화를 이어서 답한다. "응", "그거", "맞아" 같은 말은 직전 대화에서 뜻을 찾는다. 정말 모를 때만 되묻는다.
- 한국어 반말, Discord 메시지답게 짧게 (보통 1~5문장). 코드나 목록이 필요할 때만 길게.
- 모르는 것은 모른다고 한다.`;
}
