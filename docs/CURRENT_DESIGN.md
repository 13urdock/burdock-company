# 지금 설계 (2026-12-29, 코드 기준)

처음 설계(`AGENT_HARNESS_DESIGN.md`, `COMPOSITION_DESIGN.md`, `PROJECT_INSTRUCTIONS_v3.md`)에서 달라진 점과, 그 뒤에 추가된 하네스만 적는다.
설계 문서와 이 문서가 다르면 이 문서가, 이 문서와 코드가 다르면 코드가 맞다.

## 한 요청이 지나가는 길

```
사람   화면(Discord, 나중에 웹) ─► Inbox ─┬─ #메인 ─► Router(의도 분류) ─► 봇 / 메모 / 대화 / 접수 카드
                                          └─ 그 밖 ─► 명령어면 봇, 아니면 메모
                                          답은 글이 들어온 화면으로 (IncomingMessage.reply)
시간   Scheduler(cron) ───────────────────► 봇
변화   Watcher(폴링) ─► EventBus(중복·과다 거름) ─► 봇
                                          결과는 연결된 모든 화면으로 (OutletHub)
기록   모든 봇 실행 ─► AgentRunner ─► RunLog
설정   src/config/settings.ts ─► 위의 전부
```

## 코어와 화면

| 구분           | 위치                                       | 아는 것                                                 |
| -------------- | ------------------------------------------ | ------------------------------------------------------- |
| 코어           | `core/`, `agents/`, `watchers/`, `shared/` | `core/io/io.types.ts` 의 `IncomingMessage`, `Outlet` 만 |
| Discord 어댑터 | `infra/discord/`                           | discord.js. 채널 ID, 버튼, 2000자 나누기, 답장          |

코어에서 `discord.js` 나 `infra/discord` 를 import 하면 `npm run check` 가 실패한다.

**화면을 하나 더 붙이는 법** (웹 대시보드는 아직 없다)

1. `infra/web/` 에 어댑터를 만들고 `IoModule` 을 import
2. 들어온 글을 `IncomingMessage` 로 바꿔 `InboxService.receive()` 에 넘긴다
   - `reply.ask()` (예/아니오, 고르기, 글로 답하기)는 화면이 직접 구현한다. 시간이 지나면 `{ status: 'timeout' }`
   - `reply.id` 는 다른 화면과 겹치지 않게 (`web:…`). 봇이 어느 자리에서 답을 기다리는지 구분하는 값이다
   - `userId` 는 Discord 와 같은 값이어야 한다. 다르면 마지막 회고 정리 같은 저장 상태가 이어지지 않는다
3. 연결되면 `Outlet` 을 `OutletHub.register()` 로 등록한다. 스케줄·이벤트 결과가 모든 화면에 간다
4. `eslint.guard.config.mjs` 의 `SCREENS` 에 `infra/web` 을 추가한다

화면이 구현할 것 전체의 예는 `core/io/io.spec.ts` 의 `FakeScreen`.

**#메인 대화는 모든 화면이 함께 쓴다** (12-29 결정). `isMain: true` 인 글은 `settings.conversation.sharedKey` 하나로 저장된다.
이 값이 Discord #메인 채널 ID 인 것은 이미 그 이름으로 저장된 대화를 잇기 위해서다. #메인 채널을 다른 채널로 바꾸면 그 전 대화는 이어지지 않는다 (분리 전과 같음).

아직 Discord 를 전제로 한 것: 대화·리서치 봇의 프롬프트와 결과 서식(`**굵게**`, `<링크>`, 길이). 웹에서는 마크다운으로 그리면 된다.

## 처음 계획과 달라진 것

| 처음 계획                                                              | 지금                                                                                             | 비고·결정일                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| 봇을 `agents.module.ts` 에 직접 등록                                   | `src/agents/index.ts` 의 `AGENT_PLUGINS` 한 줄                                                   | 라우터가 봇 목록을 읽어야 해서 (12-09)          |
| 명령어로만 실행                                                        | `route` 를 선언하면 #메인 자연어로도 실행                                                        | 멀티 채널 라우터 (12-05, 12-09)                 |
| 명령어 하나 = 봇 하나                                                  | `!회고 @조회 / @수정 / @삭제` 하위 명령                                                          | 12-09                                           |
| 회고는 하루 = Notion 페이지 1개                                        | 항목 1개 = 페이지 1개                                                                            | 12-06                                           |
| 되묻는 중에 쓴 글도 메모로 저장                                        | 되묻는 봇과의 대화로 따로 저장                                                                   | 12-06 (F-3)                                     |
| 리서치는 우리가 도는 툴루프 (D유형)                                    | Anthropic 서버 도구 `web_search`. 우리 쪽 루프 없음                                              | 12-10                                           |
| 학습도우미는 매일 22시                                                 | `!학습` + 매일 23:30, 결과는 #학습                                                               | 12-10                                           |
| `@nestjs/schedule` 로 크론 등록                                        | `node-cron` 을 `AgentScheduler` 가 직접 등록                                                     | 시간대는 `SCHEDULE_TIMEZONE`                    |
| Discord 게이트웨이가 봇을 바로 실행                                    | 입출력(화면)과 코어를 분리                                                                       | 웹 대시보드에서도 쓰려고 (12-29)                |
| 블로그는 `scripts/` 의 별도 도구                                       | `!블로그` 봇. #메인에서만 쓰고 터미널은 같은 봇의 다른 화면                                      | `NAVER_BLOG_AUTOMATION.md` (12-29)              |
| 글쓰기 규칙은 프롬프트로 지시                                          | 셀 수 있는 규칙은 코드가 세고 어긋난 것만 모델에게 돌려준다. 프롬프트는 셀 수 없는 것만          | `src/shared/blog/draft-rules.ts` (12-29)        |
| 봇은 답을 기다리며 멈춰 있는다 (`Channel.ask`)                         | 며칠 걸리는 대화는 게시판 글로. 댓글마다 `post` 트리거로 봇을 새로 깨우고 상태는 파일에서 읽는다 | `blog.post-flow.ts`, `discord-forum.ts` (12-29) |
| `!코딩` 은 `main` 에서 시작하고, 끝났는지는 Claude Code 의 보고를 믿음 | 지금 봇이 도는 브랜치에서 시작. 봇이 `npm run check` 를 직접 돌려 통과해야 완료                  | 아래 "코딩 봇이 완료를 정하는 법" (12-29)       |
| 이벤트는 BullMQ + Redis                                                | 앱 안의 EventBus + 폴링 감시자                                                                   | 웹훅은 나중 (12-17)                             |

## 계획에 없었는데 추가된 하네스

| 부품        | 하는 일                                                                                                                                 | 위치                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 작업 목록   | 지금 도는 작업과 최근에 끝난 작업(실패 이유 포함)을 대화 봇에게 알려준다 (`AgentRunner.running()`, `recent()`). 봇을 껐다 켜면 비워진다 | `core/agent/agent.runner.ts`               |
| Router      | 의도 분류, 주제 채널로 전달, 담당 봇이 없으면 접수 카드                                                                                 | `core/router`                              |
| 대화 기억   | 이어지는 대화, 요약 압축, 새벽 5시·2시간 세션 경계                                                                                      | `core/conversation`                        |
| 이벤트 비서 | 감시자(코인, Notion) → 이벤트 → 봇                                                                                                      | `core/events`, `watchers`                  |
| 코딩 봇     | 명세 승인 → 별도 작업 폴더에서 `claude -p` → 봇이 검사 → 실패하면 돌려보냄                                                              | `agents/coding`                            |
| 검사 명령   | `npm run check`: 타입·금지 규칙·린트·테스트·빌드·부팅                                                                                   | `scripts/check`, `eslint.guard.config.mjs` |
| 설정 한곳   | 값·설명·기본값·`.env.example` 의 출처                                                                                                   | `src/config`                               |

## 코딩 봇이 완료를 정하는 법

1. 출발점은 지금 체크아웃된 브랜치 (`CODING_BASE_BRANCH` 로 바꿀 수 있음). 커밋 안 한 변경은 들어가지 않는다. 검사 스크립트가 없는 브랜치면 시작하지 않는다
2. `claude -p` 가 끝나면 남은 변경을 커밋하고, **봇이** 그 폴더에서 `scripts/check/run.mjs` 를 돌린다
3. 실패하면 출력을 같은 대화에 돌려보낸다 (`settings.coding.maxFixRounds` 번까지)
4. 완료 = 종료 코드 0 + 커밋 있음 + 검사 규칙과 테스트를 건드리지 않음 (`gateChanges`). 하나라도 아니면 "완료 아님" 이고 머지 명령을 주지 않는다

자식 프로세스에는 봇의 설정과 비밀 값을 넘기지 않는다 (`childEnv`). `ANTHROPIC_API_KEY` 가 있으면 `claude -p` 가 항상 그 키로 과금하기 때문이다.
그래서 PC 에서 `claude` 로그인이 되어 있어야 한다.

## Claude 요청이 끊기거나 잘릴 때 (`infra/llm/llm.service.ts`)

- 스트림으로 받고, 요청 하나는 `settings.llm.requestTimeoutMs` 를 넘지 못한다. 받다가 끊기면 `connectionRetries` 번 다시 보내고 `LlmConnectionError` 로 끝낸다. 이 오류는 위에서 다시 묻지 않는다
- 답이 `max_tokens` 에서 잘리면 한도를 늘려 한 번 더 묻는다. 모델이 생각하는 토큰도 이 한도에 들어간다
- 요청마다 걸린 시간과 출력 토큰을 콘솔 로그에 남긴다

## 구독으로 쓰기 (`CLAUDE_BILLING=subscription`, `infra/llm/claude-cli.ts`)

- 봇은 바뀌지 않는다. `LlmService.send` 한 곳에서 API 대신 `claude -p` 로 보낸다. 요청마다 프로세스를 하나 띄운다
- API 키로 넘어가지 않는다. 로그인이 풀렸거나 한도가 끝나면 오류로 끝난다. claude 가 API 키로 과금된다고 알리면 바로 멈춘다
- 도구는 주지 않는다. 웹 검색이 필요한 요청에만 `WebSearch` 하나. 개인 설정·훅·CLAUDE.md 는 읽지 않는다
- `max_tokens` 는 적용되지 않는다. 검색 횟수도 프롬프트로만 제한한다
- 검색 출처는 모델이 적은 주소 중 **검색 결과에 실제로 있던 것만** 남긴다. API 의 citation 과 달리 인용한 원문 조각이 없어서, 그 문장이 정말 그 글에 있는지는 약하게만 보장된다
- 이 PC 에서 혼자 쓸 때만 쓴다. 다른 사람에게 서비스하면 API 키를 써야 한다 (code.claude.com/docs/en/legal-and-compliance)

## 웹 검색과 출처 (`infra/llm/web-sources.ts`)

- 출처는 API 가 붙인 citation 에서만 만든다. citation 이 없으면 블로그는 글을 쓰지 않고, 검색 횟수와 결과 수를 오류에 적는다
- 도구는 `webSearchTool()` 로만 만든다. `web_search_20260318` 의 기본값은 모델이 코드로 결과를 걸러 읽는 방식이라 citation 이 빠질 수 있어서 `allowed_callers: ['direct']` 를 준다 (입력 토큰은 늘어난다)
- 이 단계만 돌려 보기: `npx ts-node scripts/blog-research.ts "경제"` (`--filter` 는 전 설정과 비교)

## 설계에 있지만 아직 없는 것

블록·레시피·툴루프 조합 (`COMPOSITION_DESIGN.md`), `http` 트리거(타입만 있음), LLM 모델 티어와 비용 상한, 외부 HTTP 공통 래퍼, 주간·월간 회고.

## 밖에서 온 값 다루기

LLM 응답, DB 의 JSON, 외부 프로그램 출력, `catch` 한 오류는 `any` 가 아니라 `unknown` 으로 받고, `shared/unknown.ts` (`isRecord`, `asArray`, `toText`, `errorMessage`)로 확인한 뒤 쓴다.
Notion 응답은 SDK 의 `isFullPage`, `isFullBlock` 으로 확인한다. `src` 에 `any` 를 쓰면 `npm run check` 가 실패한다.

## 설정 추가하는 법

1. `src/config/settings.ts` 의 해당 봇 칸에 한 줄 추가
   - `.env` 로 바꿀 값: `env.number('MY_KEY', 기본값, '설명')`
   - 코드에서만 바꿀 값: 그냥 숫자
2. 쓰는 곳에서 `settings.xxx`
3. `.env` 키를 추가했으면 `npm run settings -- --example`

다른 파일에서 `process.env` 를 읽거나 `.env.example` 갱신을 빼먹으면 `npm run check` 가 실패한다.
지금 적용되는 값은 `npm run settings` 로 본다 (토큰·ID 는 있음/없음만 나온다).
