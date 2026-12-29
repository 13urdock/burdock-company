# 지금 설계 (2026-12-29, 코드 기준)

처음 설계(`AGENT_HARNESS_DESIGN.md`, `COMPOSITION_DESIGN.md`, `PROJECT_INSTRUCTIONS_v3.md`)에서 달라진 점과, 그 뒤에 추가된 하네스만 적는다.
설계 문서와 이 문서가 다르면 이 문서가, 이 문서와 코드가 다르면 코드가 맞다.

## 한 요청이 지나가는 길

```
사람   Discord ─► Gateway ─┬─ #메인 ─► Router(의도 분류) ─► 봇 / 메모 / 대화 / 접수 카드
                           └─ 그 밖 ─► 명령어면 봇, 아니면 메모
시간   Scheduler(cron) ───────────────► 봇
변화   Watcher(폴링) ─► EventBus(중복·과다 거름) ─► 봇
                                          모두 ─► AgentRunner ─► RunLog
설정   src/config/settings.ts ─► 위의 전부
```

## 처음 계획과 달라진 것

| 처음 계획 | 지금 | 비고·결정일 |
|---|---|---|
| 봇을 `agents.module.ts` 에 직접 등록 | `src/agents/index.ts` 의 `AGENT_PLUGINS` 한 줄 | 라우터가 봇 목록을 읽어야 해서 (12-09) |
| 명령어로만 실행 | `route` 를 선언하면 #메인 자연어로도 실행 | 멀티 채널 라우터 (12-05, 12-09) |
| 명령어 하나 = 봇 하나 | `!회고 @조회 / @수정 / @삭제` 하위 명령 | 12-09 |
| 회고는 하루 = Notion 페이지 1개 | 항목 1개 = 페이지 1개 | 12-06 |
| 되묻는 중에 쓴 글도 메모로 저장 | 되묻는 봇과의 대화로 따로 저장 | 12-06 (F-3) |
| 리서치는 우리가 도는 툴루프 (D유형) | Anthropic 서버 도구 `web_search`. 우리 쪽 루프 없음 | 12-10 |
| 학습도우미는 매일 22시 | `!학습` + 매일 23:30, 결과는 #학습 | 12-10 |
| `@nestjs/schedule` 로 크론 등록 | `node-cron` 을 `DiscordScheduler` 가 직접 등록 | 시간대는 `SCHEDULE_TIMEZONE` |
| 이벤트는 BullMQ + Redis | 앱 안의 EventBus + 폴링 감시자 | 웹훅은 나중 (12-17) |

## 계획에 없었는데 추가된 하네스

| 부품 | 하는 일 | 위치 |
|---|---|---|
| Router | 의도 분류, 주제 채널로 전달, 담당 봇이 없으면 접수 카드 | `core/router` |
| 대화 기억 | 이어지는 대화, 요약 압축, 새벽 5시·2시간 세션 경계 | `core/conversation` |
| 이벤트 비서 | 감시자(코인, Notion) → 이벤트 → 봇 | `core/events`, `watchers` |
| 코딩 봇 | 명세 승인 → 별도 작업 폴더에서 `claude -p` | `agents/coding` |
| 검사 명령 | `npm run check`: 타입·금지 규칙·테스트·빌드·부팅 | `scripts/check`, `eslint.guard.config.mjs` |
| 설정 한곳 | 값·설명·기본값·`.env.example` 의 출처 | `src/config` |

## 설계에 있지만 아직 없는 것

블록·레시피·툴루프 조합 (`COMPOSITION_DESIGN.md`), `http` 트리거(타입만 있음), LLM 모델 티어와 비용 상한, 외부 HTTP 공통 래퍼, 주간·월간 회고.

## 설정 추가하는 법

1. `src/config/settings.ts` 의 해당 봇 칸에 한 줄 추가
   - `.env` 로 바꿀 값: `env.number('MY_KEY', 기본값, '설명')`
   - 코드에서만 바꿀 값: 그냥 숫자
2. 쓰는 곳에서 `settings.xxx`
3. `.env` 키를 추가했으면 `npm run settings -- --example`

다른 파일에서 `process.env` 를 읽거나 `.env.example` 갱신을 빼먹으면 `npm run check` 가 실패한다.
지금 적용되는 값은 `npm run settings` 로 본다 (토큰·ID 는 있음/없음만 나온다).
