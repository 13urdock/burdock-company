# 학습 로그

세션 방식: `docs/LEARNING_BOT.md` · 진행: Discord `#학습` 채널 study 봇 (`!공부` / `!공부끝`) · 대기열 항목별 볼 파일은 LEARNING_BOT.md §6
· 세션 상세 기록은 Notion 학습 DB(`NOTION_DB_STUDY`). 여기엔 세션당 한 줄 + Notion 링크만

## 학습 대기열

- [ ] 1. `!회고` 전체 흐름 (L1 지도) — Gateway → Registry → Runner → ReflectionAgent
- [ ] 2. `AgentResult`와 RunLog — 왜 `void`를 버렸나
- [ ] 3. Channel 추상화 — interactive vs push, 크론에서 되묻기가 막히는 이유
- [ ] 4. `previewConfirmSave` 플로우 헬퍼
- [ ] 5. 5AM 하루 경계 (`core/time/day-boundary.ts`)
- [ ] 6. LLM JSON 파싱과 재시도 (`infra/llm/json-parse.ts`)
- [ ] 7. Notion 매핑 (`infra/notion/notion.map.ts`)
- [ ] 8. Prisma 스키마 (`Entry.kind`, `AgentRun`, `AgentState`)
- [ ] 9. 이어지는 대화 — LLM 은 stateless, messages 배열·컨텍스트 창·압축(compaction)·세션 경계 (`core/conversation/`, `agents/chat/`)
- [ ] 10. 설정을 한곳에서 읽기 — 단일 출처(single source of truth), 타입으로 추론되는 설정 객체, 린트로 우회 막기 (`src/config/`)
- [ ] 11. 코어와 화면 분리 — 포트와 어댑터(ports and adapters), 의존 방향, 가짜 화면으로 테스트하기 (`core/io/`, `infra/discord/`)
- [ ] 12. API 없는 사이트 다루기 — 브라우저 자동화, 고정 대기 대신 결과로 성공 판정, 가짜 화면으로 검증 (`infra/naver/`, `agents/blog/`)
- [ ] 13. LLM 출력 검증 반복 — 생성과 판정 분리, 구조화된 출력, 어긋난 것만 되돌려 주기, 끝내는 조건 (`agents/blog/blog.writer.ts`, `shared/blog/draft-rules.ts`)
- [ ] 14. 오래 걸리는 대화 — 기다리는 프로그램과 이벤트마다 깨어나는 프로그램, 상태를 밖에 저장하기, 놓친 이벤트 따라잡기 (`agents/blog/blog.post-flow.ts`, `infra/discord/discord-forum.ts`)
- [ ] 15. 에이전트의 말 대신 종료 코드로 완료 판정하기 — 검증자와 작업자 분리, 되먹임 고리, 검사 규칙을 바꿔서 통과하는 것 막기 (`agents/coding/coding.agent.ts` 의 `implement`, `worktree.ts` 의 `gateChanges`)
- [ ] 16. 네트워크가 끊길 때 — 제한 시간, 재시도가 겹쳐 곱해지는 문제, 다시 물을 오류와 그만둘 오류 (`infra/llm/llm.service.ts` 의 `send`)
- [ ] 17. 같은 요청을 두 길로 보내기 — 봇은 그대로 두고 어댑터만 바꾸기, 모르는 상태면 멈추기(fail closed) (`infra/llm/claude-cli.ts`)

## 세션 기록

| 날짜 | 기능 | 도달한 층 (L1~L4) | 헷갈린 점 | 다음에 이어볼 것 |
|---|---|---|---|---|

## 오늘 배운 점 (콘텐츠 소재)

<!-- 날짜 — 한두 문장 -->
