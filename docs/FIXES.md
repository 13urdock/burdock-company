# 고쳐야 할 오류 · 변경 요청

Claude Code는 작업 시작 시 이 목록을 확인한다. 고치면 상태를 `완료`로 바꾸고 날짜·커밋을 적는다.

| # | 상태 | 제목 | 등록 |
|---|---|---|---|
| F-1 | 방향 변경 (2026-12-06): 항목 1개 = 페이지 1개로 구현 (main). Discord 실검증 대기 | 일간 회고가 Notion 제목에 내용을 전부 넣음 → 제목은 요약, 본문은 일간 회고 템플릿 | 2026-12-01 |
| F-2 | 구현됨 (2026-12-05, 워크트리, 미커밋) · Discord 10분 대기 실검증 대기 | 회고 확인 타임아웃이 60초라 추천 질문에 답 쓰다가 끊김 → 10분 + "추가 내용 반영해서 다시 정리" | 2026-12-01 |

---

## F-1. 일간 회고 Notion 저장 구조 수정

> **2026-12-06 Annie 결정: "항목 1개 = 페이지 1개".** 아래의 "하루 1페이지" 방식(및 같은 날 이어쓰기/수정)은 이 결정으로 대체됨.
> 구현: 항목마다 짧은 제목(`DraftReflection.title`) + `분류`·`태그`·`날짜` property + 일간회고 템플릿 본문(`buildItemBlocks`).
> 12/05 하루 페이지는 `scripts/notion-split-daily.ts`로 항목별 페이지로 분리.

### 현상 (Annie 보고)
`!회고`로 Notion 일간 DB에 저장하면 **제목에 내용을 다 넣는다.** 본문은 비어 있다.

### 원인 (코드 확인, 워크트리 기준)
- `agents/reflection/reflection.agent.ts` `saveAll()` — 회고 항목(`reflections[]`)마다 `notion.createPage('daily', ...)`를 호출해
  **항목 하나 = 페이지 하나**로 저장한다. 하루에 페이지가 여러 개 생긴다.
- `infra/notion/notion.map.ts` `daily.build()` — 항목의 `what`(다듬은 회고 문장)을 그대로 title(`what` property)에 넣고,
  `children`(본문 블록)은 만들지 않는다.
- `reflection.prompt.ts` — LLM 출력에 "하루 제목"이나 "템플릿 섹션"이 없다.

### 원하는 동작
1. **하루 = 페이지 1개** (5AM 경계 기준 날짜).
2. **제목**: 그날 뭘 했는지 한눈에 알 수 있는 짧은 요약. 예) `회고봇 하네스 완성 · 차 블로그 설계` (30자 안팎, 문장 아님).
3. **본문**: Annie가 Notion 일간 회고 DB에 만들어 둔 **일간회고 템플릿** 구조 그대로 채운다.
4. property: `날짜` = 그날, `분류` = 그날 항목들의 category 합집합(keep/learned/problem), `태그` = 태그 합집합.

### 고치는 순서
1. **템플릿 구조 확인 (standalone, 읽기 전용)**
   - `scripts/notion-inspect.ts`를 확장해 일간 DB의 템플릿을 덤프한다.
   - Notion API에 DB 템플릿 조회 / 템플릿 적용 생성 기능이 있는지 **구현 전에 공식 문서로 확인**한다
     (data source 템플릿 목록, `pages.create`의 템플릿 지정 파라미터 — 있다고 단정하지 말 것).
   - API로 못 읽으면 Annie에게 템플릿 페이지 링크(또는 템플릿으로 만든 빈 페이지)를 받아 `blocks.children.list`로 헤딩 구조를 덤프한다.
2. **방식 결정**
   - A. API가 템플릿 적용을 지원하면: 템플릿으로 페이지 생성 → 섹션별로 블록 추가.
   - B. 지원하지 않으면: 덤프한 헤딩 구조를 `notion.map.ts`에 상수(`DAILY_TEMPLATE`)로 두고 `children` 블록을 직접 만든다.
     템플릿이 바뀌면 이 상수만 고치면 되게 한 곳에 둔다.
3. **프롬프트·타입 변경**: LLM 출력을 `{ title, sections: { <템플릿 섹션>: string[] }, reflections, followUps }` 형태로.
   섹션 키는 템플릿 헤딩과 1:1. 사실을 지어내지 않는 규칙 유지.
4. **저장 변경**: `saveAll()` → 페이지 1개 생성. `ReflectionOutput.savedPageIds`는 1개가 된다.
5. **미리보기 변경**: Discord 미리보기를 "제목 + 섹션별 내용" 형태로.

### 영향 범위
`reflection.agent.ts`, `reflection.prompt.ts`, `reflection.types.ts`, `reflection.organizer.ts`, `infra/notion/notion.map.ts`, `notion.service.ts`(children 지원).
다른 봇은 아직 `createPage('daily')`를 쓰지 않음.

### 확인할 것
- `!회고` 1회 → Notion에 그날 페이지 **1개**, 제목은 짧은 요약, 본문은 템플릿 섹션 순서대로.
- 원본 메모 삭제는 **Notion 저장 성공 뒤에만** (기존 규칙 유지).
### 같은 날 `!회고`를 다시 하면 (Annie 결정 2026-12-01: 내용에 따라 이어쓰기 또는 수정)
- 그날 페이지가 이미 있으면 새 페이지를 만들지 않는다 (날짜 property로 조회 → 있으면 그 페이지 사용).
- 기존 본문 블록을 읽어(`blocks.children.list`) 새 항목과 함께 LLM에 넣고, 항목마다 판단하게 한다:
  - **이어쓰기(append)**: 기존에 없던 새 내용 → 해당 템플릿 섹션 끝에 추가
  - **수정(update)**: 기존 항목을 보충·정정하는 내용 → 그 블록을 고친 문장으로 교체 (`blocks.update`, 대상 blockId 지정)
  - LLM 출력 예: `{ title, ops: [{ op: 'append', section, text } | { op: 'update', blockId, text }] }`
- 제목도 새 내용을 반영해 다시 요약한다 (항상 덮어쓰기).
- 미리보기는 "추가 N개 / 수정 M개 (수정 전 → 후)"로 보여주고 확인받는다.
- blockId는 LLM이 지어내면 안 된다 → 기존 블록 목록에 있는 id인지 검증하고, 없으면 해당 op는 append로 바꾼다.

---

## F-2. 회고 확인 대기 시간 + 추가 내용 반영

### 현상 (Annie 보고)
정리 결과와 함께 "이 부분을 더 채우면 좋을 것 같아"(followUps)가 나온다. 그 답을 쓰는 동안
"Notion에 저장할까?" 버튼이 타임아웃돼서 `!회고`를 다시 해야 한다.

### 원인 (코드 확인, 워크트리 기준)
- `core/channel/discord-interactive.channel.ts:19` — `spec.timeoutMs ?? 60_000` → 기본 **60초**.
- `infra/discord/confirm-buttons.ts:15, :50` — 기본값도 60초.
- `core/agent/flow/preview-confirm-save.ts` — `ctx.channel.ask()`에 `timeoutMs`를 넘길 방법이 없다.
- 그리고 대기 중에 쓴 답은 지금 정리에 반영되지 않는다. 버튼이 "저장 / 취소" 둘뿐이라 결국 다시 `!회고`를 해야 한다.

### 고치는 방법
1. `previewConfirmSave` opts에 `timeoutMs?: number`를 추가하고 `ask()`로 전달한다.
   회고 봇은 두 확인 단계 모두 **600_000 (10분)**. 다른 봇의 기본값(60초)은 바꾸지 않는다.
2. 저장 확인 단계의 질문을 yes/no 대신 **choice 3개**로 바꾼다 (`ask({ type: 'choice' })`는 이미 있음):
   - `저장` — 지금 정리대로 저장
   - `추가한 내용 반영해서 다시 정리` — 대기 중 새로 들어온 메모까지 다시 읽어 정리 → 다시 미리보기
   - `취소`
   다시 정리는 최대 3회로 제한(무한 반복 방지).
3. followUps가 있을 때 안내 문구에 "답을 다 쓰고 '반영해서 다시 정리'를 눌러줘. 10분 기다릴게."를 넣는다.
4. 확인할 것: 대기 중 Annie가 보낸 일반 메시지가 지금처럼 Entry로 저장되는지 (`DiscordGateway` 확인).
   저장된다면 2번의 "다시 정리"는 `entries.findToday()`를 다시 부르면 된다.

### 확인할 것
- followUps가 나온 뒤 3~5분 동안 답을 쓰고 "반영해서 다시 정리" → 새 답이 정리 결과에 들어감.
- 10분 동안 아무것도 안 누르면 타임아웃 메시지 + 원본 메모 보존.
- 버튼 대기 10분이 Discord 쪽 제한에 걸리지 않는지 실제로 확인 (메시지 버튼 대기는 interaction 토큰의 15분 제한과는 별개로 알고 있지만, 구현 후 10분 대기로 직접 검증).
- `!회고` 외 다른 명령의 확인 버튼 시간은 그대로 60초.
