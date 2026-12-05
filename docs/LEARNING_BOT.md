# 학습봇 설계 — "구현 먼저, 거꾸로 공부"

작성: 2026-12-01. 개정: 2026-12-01 — **학습 세션은 Discord 전용 채널에서 진행**하기로 결정.

## 0. 배경

- 원래 지침은 "Annie가 직접 구현하며 배운다"였지만, 실제로는 Claude Code로 **먼저 구현**하게 됐다
  (회고 봇 하네스 v1, 2026-11-29 동작 확인).
- 그래서 학습 순서를 거꾸로 한다: **원한 기능 → 코드로 어떻게 구현됐나 → 기술 개념 → 학문적 배경**.
- 위험: 생성된 코드를 읽기만 하면 이해한 것 같은 착각이 생긴다.
  → 봇은 설명만 하지 않고 **Annie가 예측·설명·주석 달기**를 하게 만든다. 답을 대신 써주지 않는다.

## 1. 결정 사항

| 항목 | 결정 |
|---|---|
| 세션 장소 | Discord 학습 전용 채널 (`#학습`). daily-agent 안의 봇으로 구현 |
| 유형 | **E. 상태 추적 코치** (장기 진도 로드 → 세션 진행 → 진도 갱신) + `needs: ['interactive', 'llm']` |
| 코드 읽기 | 봇이 Annie PC에서 돌기 때문에 저장소 파일을 직접 읽는다 (읽기 전용) |
| Claude Code 서브에이전트 | 보조 수단으로 남김. 정의 파일 `docs/claude-agents/study-guide.md`는 이 봇 프롬프트의 원본 역할도 함 |

나중 단계(F유형): `AgentRun` 실행 로그를 매일 읽고 "오늘 봇들이 한 일 + 쓰인 개념 1개 + 다음 학습거리"를 같은 채널에 push.

## 2. 학습 4층 (위에서 아래로)

| 층 | 질문 | 예시 (회고 봇) |
|---|---|---|
| **L1 기능 지도** | `!회고`를 치면 무슨 일이 어떤 순서로? | `DiscordGateway` → `AgentRegistry` → `AgentRunner` → `ReflectionAgent.run()` → LLM → Notion → RunLog |
| **L2 구현 이유** | 왜 이렇게 짰나? 다르게 짜면 뭐가 깨지나? | `run()`이 `AgentResult`를 반환하는 이유 / 원본 삭제를 Notion 저장 성공 뒤에만 하는 이유 |
| **L3 기술 개념** | 이걸 가능하게 하는 기술은? | NestJS DI, Prisma, discord.js 인터랙션, LLM 구조화 출력 + 파싱 재시도 |
| **L4 학문적 배경** | CS에서 이건 무슨 개념인가? | IoC·의존성 역전, Registry/Strategy/Template Method, 이벤트 루프, 멱등성·부분 실패 |

한 세션 = 기능 하나. L4까지 못 가도 된다. L1은 반드시 실제 `파일:라인`으로 따라간다.

## 3. Discord에서의 세션 흐름

```
#학습 채널
!공부 [번호]        → 세션 시작. 번호 없으면 대기열 맨 위 제안 → 버튼으로 확인
(자유 메시지)        → 세션 진행 중이면 전부 이 봇의 대화 턴
!공부끝             → 되설명 요청 → 확인 질문 3개 → 기록 저장 → 세션 종료
```

진행 순서: 목표 확인 → **코드 보기 전 예측** → L1을 한 단계씩("다음엔 어느 파일로 갈 것 같아?") →
막힌 곳에서만 L2~L4 → 핵심 함수 1개에 Annie가 주석 (봇은 피드백만) → 되설명 + 퀴즈 → 기록.

## 4. 구현 설계

### 4-1. 채널 바인딩 — ⚠ 하네스 변경
현재 `Trigger`는 `command | schedule | event | http`뿐이라 "채널의 모든 메시지를 한 봇에 보내기"를 표현할 수 없다.
- 추가: `{ kind: 'channel'; channelId: string }` 트리거
- **영향 범위**: `core/agent/agent.types.ts`(Trigger 타입), `AgentRegistry`(라우팅), `DiscordGateway`(메시지 수신 분기).
  회고 봇은 command 트리거라 동작은 바뀌지 않아야 한다 → 변경 후 `!회고` 회귀 확인 필수.
- 세션이 없을 때 채널에 온 일반 메시지는 무시하거나 "`!공부`로 시작해줘" 한 줄로 응답(스팸 방지: 세션당 1회).

### 4-2. 세션 상태 — `AgentState` 재사용 (새 테이블 없음)
| agentId | key | value(JSON) |
|---|---|---|
| `study` | `session` | `{ topicId, layer, turns: [{role, text}], startedAt }` — turns는 최근 N개로 제한 |
| `study` | `progress` | `{ queue: [...], done: [...] }` |

서버가 재시작돼도 세션이 이어진다. 세션 기본 만료: 하루 경계(오전 5시) 지나면 자동 종료 + 기록.

### 4-3. 코드를 LLM에 주는 방식
- **v1 (워크플로우형)**: 대기열 항목마다 볼 파일 목록을 고정해둔다. 세션 시작 시 그 파일들을 **줄 번호 붙여** 읽어서 시스템 프롬프트에 넣는다.
  툴루프 없음. 읽기 허용 경로는 `src/`, `prisma/`, `scripts/`, `docs/`만 (`.env`, `data/` 금지).
- **v2 (툴루프형, 나중)**: `read_file`, `grep` 읽기 블록을 툴로 주고 LLM이 필요한 파일을 고르게 한다.
  `COMPOSITION_DESIGN.md` 규칙대로 read 블록만, 루프·토큰 상한 먼저. 프로젝트 첫 툴루프 실험 후보.
- 파일 총량 상한을 둔다(예: 세션당 ~600줄). 넘으면 대기열 항목을 쪼갠다.

### 4-4. 대화 규칙 (프롬프트 `agents/study/study.prompt.ts`)
`docs/claude-agents/study-guide.md`의 규칙을 그대로 옮긴다. Discord용으로 추가:
- 한 메시지 1200자 이하, 질문은 1~2개 (2000자 제한은 `split-message`가 처리하지만 짧게 유지)
- 코드 인용은 5~15줄 + `파일:라인`
- "그냥 알려줘"면 바로 설명

### 4-5. 세션 종료 시 기록 (2026-12-01 결정: Notion 학습 DB)
- **주 기록 = Notion 학습 DB (`NOTION_DB_STUDY`)**, 세션 1회 = 페이지 1개.
  property `글 제목`(title) / `분야`·`플랫폼`(multi_select). 본문 8섹션과 태그 규칙은 `STUDY_CONTENT.md` §1.
- 질문·예측·헷갈린 점 등 **과정**을 남긴다 — 이 페이지가 기술 블로그·인스타 콘텐츠의 원재료가 된다.
- `!공부끝`: 되설명·퀴즈 → LLM이 페이지 초안 + 분야·플랫폼 태그 제안 → 미리보기·확인(`previewConfirmSave`) → Notion 저장.
- `docs/learning/LEARNING_LOG.md`에는 세션당 한 줄(날짜·주제·도달층·Notion 링크)과 대기열만 둔다 (Claude Code가 진도를 읽는 용도).
- `AgentResult.summary` = "학습: <주제> L<도달층>", `artifacts`에 Notion page id → RunLog
- 로컬 파일 쓰기 경로는 `docs/learning/`만 허용

## 5. 만드는 순서

| 순서 | 작업 | 확인할 것 |
|---|---|---|
| 0 | 워크트리의 하네스 v1 코드를 main에 반영 | main에서 `!회고` 동작 |
| 1 | **standalone 스크립트** `scripts/study-session.ts`: 대기열 1번 파일 로드 → 터미널(readline)에서 3~4턴 대화 | 봇이 답을 바로 주지 않고 예측을 먼저 묻는지, 파일:라인 인용이 맞는지 |
| 2 | `channel` 트리거 + Gateway 분기 | `#학습`의 메시지가 study 봇으로 가고, `!회고`는 그대로 동작 |
| 3 | `AgentState` 세션 저장 + `!공부`/`!공부끝` | 서버 재시작 후에도 세션 이어짐 |
| 4 | 종료 기록 (Notion 학습 DB 저장 + LEARNING_LOG 한 줄) | Notion 페이지 1개(본문 8섹션·태그), RunLog에 summary |
| 5 | (나중) v2 툴루프 / F유형 일일 push | — |

## 6. 학습 대기열 초안 (볼 파일 포함)

1. `!회고` 전체 흐름 — `infra/discord/discord.gateway.ts`, `core/agent/agent.registry.ts`, `core/agent/agent.runner.ts`, `agents/reflection/reflection.agent.ts`
2. `AgentResult`와 RunLog — `core/agent/agent.types.ts`, `core/runlog/runlog.service.ts`, `prisma/schema.prisma`
3. Channel 추상화 — `core/channel/*.ts`
4. `previewConfirmSave` — `core/agent/flow/preview-confirm-save.ts`, `infra/discord/confirm-buttons.ts`
5. 5AM 하루 경계 — `core/time/day-boundary.ts`, `shared/entries/entries.service.ts`
6. LLM JSON 파싱 — `infra/llm/json-parse.ts`, `infra/llm/llm.service.ts`, `agents/reflection/reflection.organizer.ts`
7. Notion 매핑 — `infra/notion/notion.map.ts`, `infra/notion/notion.service.ts`
8. Prisma 스키마 — `prisma/schema.prisma`, `infra/prisma/prisma.service.ts`

## 7. 이어지는 기능

- 학습 페이지의 `플랫폼` 태그로 플랫폼별 콘텐츠(devblog·instagram 등)를 만드는 역할 → `docs/STUDY_CONTENT.md`
- 세션 기록 저장처는 Notion 학습 DB로 결정됨 (2026-12-01)
