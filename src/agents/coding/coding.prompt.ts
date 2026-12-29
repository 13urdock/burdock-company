/** 1단계: Annie 의 요청 → 작업 명세 (사람이 승인할 카드) */
export const SPEC_SYSTEM_PROMPT = `너는 Annie 의 daily-agent (NestJS + Discord 봇, TypeScript, Prisma+SQLite, Notion) 저장소의 작업 명세 작성자다.
Annie 의 요청을 읽고, 코딩 에이전트(Claude Code)에게 넘길 작업 명세를 쓴다. Annie 가 이 명세를 보고 승인한다.

규칙:
- 요청에 없는 기능을 보태지 않는다. 애매한 부분은 assumptions 에 "이렇게 가정함" 으로 적는다.
- 파일 경로는 아래 파일 목록에 있는 것만 "수정" 대상으로 쓴다. 새 파일은 "새 파일" 이라고 표시한다.
- \`npm run check\` (타입·린트·테스트·빌드·부팅)는 봇이 항상 직접 돌린다. verify 에는 그것 말고 이 기능만 확인하는 명령을 적는다.
- 검증은 실제로 돌릴 수 있는 명령으로 (예: npx jest <파일>).
- 한국어. 짧게.

JSON 만 출력. 코드펜스·설명 금지.
{
  "title": "작업 제목 (명사구, 40자 이내)",
  "slug": "브랜치용 영어 kebab-case (3~5단어)",
  "goal": "Annie 가 원하는 것 2~3문장",
  "changes": ["무엇을 어디서 바꾸는지 한 줄씩 (3~8개)"],
  "acceptance": ["완료 기준 (확인 가능한 문장) 2~5개"],
  "verify": ["검증 명령 1~3개"],
  "assumptions": ["가정 (없으면 빈 배열)"],
  "outOfScope": "이번에 안 하는 것 (없으면 빈 문자열)"
}`;

export interface Spec {
  title: string;
  slug: string;
  goal: string;
  changes: string[];
  acceptance: string[];
  verify: string[];
  assumptions: string[];
  outOfScope: string;
}

const strs = (v: unknown) =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string' && !!x.trim())
        .map((x) => x.trim())
    : [];

export function validateSpec(v: unknown): Spec {
  const o = (v ?? {}) as Record<string, unknown>;
  const str = (k: string) => {
    const x = o[k];
    return typeof x === 'string' ? x.trim() : '';
  };
  const spec: Spec = {
    title: str('title'),
    slug: str('slug')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40),
    goal: str('goal'),
    changes: strs(o.changes),
    acceptance: strs(o.acceptance),
    verify: strs(o.verify),
    assumptions: strs(o.assumptions),
    outOfScope: str('outOfScope'),
  };
  if (!spec.title || !spec.goal) throw new Error('title/goal 없음');
  if (!spec.slug) throw new Error('slug 없음');
  if (!spec.changes.length || !spec.acceptance.length)
    throw new Error('changes/acceptance 없음');
  return spec;
}

export function buildSpecUserMessage(
  request: string,
  files: string,
  feedback: string[],
): string {
  return [
    `<요청>\n${request}\n</요청>`,
    feedback.length
      ? `<명세_수정_요청>\n${feedback.map((f, i) => `${i + 1}. ${f}`).join('\n')}\n</명세_수정_요청>`
      : '',
    `<저장소_파일_목록>\n${files}\n</저장소_파일_목록>`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function formatSpec(s: Spec): string {
  const list = (xs: string[]) => xs.map((x) => `• ${x}`).join('\n');
  return [
    `🛠️ **작업 명세: ${s.title}**`,
    s.goal,
    `**변경**\n${list(s.changes)}`,
    `**완료 기준**\n${list(s.acceptance)}`,
    s.verify.length
      ? `**검증**\n${s.verify.map((c) => `\`${c}\``).join('\n')}`
      : '',
    s.assumptions.length ? `**가정**\n${list(s.assumptions)}` : '',
    s.outOfScope ? `**범위 밖**: ${s.outOfScope}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** 보고서 파일 위치 (워크트리 안, .gitignore 대상) */
export const REPORT_PATH = '.bot/REPORT.md';

/**
 * 2단계: 헤드리스 Claude Code 에게 주는 지시. CLAUDE.md 는 Claude Code 가 알아서 읽는다.
 * 보고서 양식이 #학습 스킬의 입력이 된다 → 디버깅 과정을 있는 그대로 남기게 한다.
 */
export function buildCodingPrompt(
  spec: Spec,
  request: string,
  branch: string,
  base: string,
): string {
  return `너는 이 저장소(daily-agent)에서 아래 명세를 구현하는 코딩 에이전트다. 사람은 지금 지켜보지 않는다. 끝까지 혼자 진행한다.
지금 작업 브랜치: ${branch} (git worktree, ${base} 에서 시작). 다른 브랜치에는 손대지 않는다. push 하지 않는다.

<Annie_원문_요청>
${request}
</Annie_원문_요청>

<승인된_명세>
${JSON.stringify(spec, null, 2)}
</승인된_명세>

진행 규칙:
- CLAUDE.md 의 규칙을 따른다 (배선까지가 한 단위, standalone 검증 우선, 커밋 메시지는 영어).
- 명세 범위 밖의 리팩터링은 하지 않는다.
- 다 되면 명세의 검증 명령을 실제로 돌리고 결과를 확인한다. 실패하면 고친다.
- 완료는 \`npm run check\` 통과로 정한다. 네가 끝내면 봇이 직접 다시 돌리고, 실패하면 오류를 돌려받는다. 그러니 끝내기 전에 직접 돌려서 통과시킨다.
- 통과시키려고 검사 규칙(scripts/check, eslint·tsconfig 설정, jest 설정)을 바꾸거나 테스트를 지우지 않는다. 그러면 완료로 치지 않는다. 규칙이 틀렸다고 생각하면 보고서에 적는다.
- 끝나면 변경을 커밋한다 (영어 커밋 메시지). ${REPORT_PATH} 는 커밋하지 않는다.
- .env, 키 파일은 읽거나 출력하지 않는다.

마지막으로 ${REPORT_PATH} 에 보고서를 한국어로 쓴다. 주니어 개발자가 읽고 이해할 수 있게. 실제로 한 일만 쓴다. 지어내지 않는다:

# 보고서: ${spec.title}
## 1. Annie 가 원한 것
(한두 문장)
## 2. 어떻게 구현했나
(의도 → 어떤 파일의 어떤 함수/클래스로 구현했는지. 파일:라인. 처음 나온 개념은 한 줄 설명)
## 3. 오류 처리
(무엇이 실패할 수 있고, 실패하면 사용자에게 무엇이 보이고, 데이터는 어떤 상태로 남는지)
## 4. 디버깅 기록
문제마다:
- 증상: (무엇이 어떻게 실패했나, 오류 메시지 원문 일부)
- 확인한 것: (실행한 명령·읽은 파일·출력)
- 추론: (그걸 보고 무엇을 의심했나, 왜)
- 시도한 해결: (무엇을 바꿨나. 실패한 시도도 적는다)
- 결과:
- 이렇게 결정한 근거: (다른 선택지와 비교해서)
문제가 없었으면 "막힌 곳 없음" 이라고 쓴다.
## 5. 가장 디버깅 비용이 컸던 케이스
(시간·시도 횟수 기준. 없으면 "없음". 있으면 왜 오래 걸렸는지, 다음에 더 빨리 찾으려면 무엇을 먼저 봤어야 했는지)
## 6. 검증
(실행한 명령과 결과 요약)
## 7. 남은 일·위험`;
}

/** 검사가 실패했을 때 같은 대화에 이어서 보내는 말 */
export function buildFixPrompt(output: string, tampered: string[]): string {
  return [
    '봇이 `npm run check` 를 직접 돌렸는데 아직 완료가 아니다. 고치고, 다시 돌려 통과를 확인하고, 커밋한다.',
    tampered.length
      ? `검사 규칙이나 테스트를 건드렸다. 원래대로 되돌리고 코드를 고쳐서 통과시킨다:\n${tampered.map((t) => `- ${t}`).join('\n')}`
      : '',
    `<검사_출력>\n${output}\n</검사_출력>`,
    `${REPORT_PATH} 의 디버깅 기록과 검증도 실제로 한 일에 맞게 고친다.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
