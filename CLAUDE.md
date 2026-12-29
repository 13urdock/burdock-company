# daily-agent — Claude Code 공통 지침

Annie의 개인 멀티 에이전트 시스템. NestJS 단일 앱(`C:\dev\current\agent`), Discord가 인터페이스.
목표는 두 가지: (1) 실제로 쓰는 개인 AI 인프라, (2) 프리랜서 에이전트 빌더 포트폴리오.
**성공 기준은 "끝까지 만들어서 동작시키는 것", 그리고 Annie가 그 구현을 이해하는 것.**

## 먼저 읽을 문서 (필요한 것만)

| 문서 | 언제 읽나 |
|---|---|
| **`docs/CURRENT_DESIGN.md`** | **지금 구조. 처음 설계와 달라진 점, 추가된 하네스, 설정 추가하는 법 — 구조를 건드리기 전** |
| `docs/PROJECT_INSTRUCTIONS_v3.md` | 하네스 규약 10개, 봇 카탈로그(6유형), 대화 방식 — 새 봇·설계 작업 전 |
| `docs/AGENT_HARNESS_DESIGN.md` | Agent/Registry/Runner/Channel 설계, 유형별 대표 봇, 폴더 구조 |
| `docs/COMPOSITION_DESIGN.md` | 12월 이후: 블록 + 레시피 + 툴루프 조합 구조, 블로그 레시피, 기사 수집 규칙 |
| `docs/NAVER_BLOG_AUTOMATION.md` | 네이버 블로그 봇(`!블로그`) 수정 시. 셀렉터·삽질 교훈 |
| **`docs/FIXES.md`** | **고쳐야 할 오류·변경 요청 목록. 작업 시작 시 확인** |
| `docs/LEARNING_BOT.md` | Discord `#학습` 채널 학습봇 설계 (세션 → Notion 학습 DB) |
| `docs/STUDY_CONTENT.md` | 학습 기록(`NOTION_DB_STUDY`)의 플랫폼 태그로 블로그·인스타 등 콘텐츠 초안 만들기 |
| `docs/learning/LEARNING_LOG.md` | 지금까지 배운 것과 다음 학습거리 |

문서와 코드가 다르면 **코드가 기준**. 표를 믿지 말고 실제 파일을 읽는다.

## 고정 제약

- 하루의 시작은 **오전 5시** (`src/core/time/day-boundary.ts`). 날짜 범위 로직 전부에 적용
- 개발 환경 Windows. REST 테스트는 PowerShell `Invoke-RestMethod` (`curl` 아님)
- localhost에서 개발. 클라우드 배포는 프로젝트 완성 후
- **단일 NestJS 앱 유지.** `apps/` 분리나 별도 레포 금지
- 크립토·주식 모듈은 분석·교육 목적만. **주문 전송(실거래) 코드는 작성하지 않는다**
- `.env`, `data/naver-session.json`, 각종 키 파일은 커밋·출력 금지
- 설정값(시간·횟수·모델·토큰 한도·`.env` 키)은 `src/config/settings.ts` 에만 둔다. 확인은 `npm run settings`

## 하네스 규약 요약 (전문은 PROJECT_INSTRUCTIONS_v3)

1. 봇은 `Agent` 인터페이스 구현 (`src/core/agent/agent.types.ts`). 채널에 직접 붙지 않음
2. `run()`은 `AgentResult` 반환 (`void` 금지) — RunLog와 학습도우미가 읽는 값
3. 트리거는 봇 파일에서 선언, 라우팅은 Registry
4. 되물어야 하면 `needs: ['interactive']` 선언
5. 프롬프트는 별도 파일 (`*.prompt.ts`)
6. LLM JSON 파싱은 공통 유틸 (`src/infra/llm/json-parse.ts`)
7. 외부 API는 SDK 우선, raw fetch는 SDK 없을 때만
8. 새 봇·새 기능은 **standalone 스크립트로 먼저 검증** → NestJS 편입
9. 실패는 해당 봇에서 격리. 한 봇 예외가 Discord 클라이언트를 죽이지 않음
10. 알림은 스팸 필터. 같은 내용 반복 push 금지

## 완료 기준: `npm run check`

- 코드 작업은 `npm run check` 가 통과해야 끝난 것이다 (타입·금지 규칙·린트·테스트·빌드·부팅). 결과 표를 변경 요약에 붙인다.
- 같은 실수를 두 번 지적받으면 이 문서에 줄을 추가하기 전에 `eslint.guard.config.mjs` 규칙이나 테스트로 옮길 수 있는지 먼저 본다.
- 통과시키려고 규칙을 끄거나 예외를 늘리거나 테스트를 지우지 않는다. 예외가 정말 필요하면 이유를 적고 Annie에게 알린다.

## 작업 방식

- **배선까지가 한 단위.** 새 파일 → `@Module` provider 등록 → 부모 모듈 import → 실행 경로 확인.
  파일만 만들고 끝내면 죽은 코드가 된다 (과거 `reflection.agent.ts`에서 실제 발생).
- 코드를 바꾸면 **실행·검증 방법**(명령어, 기대 로그)까지 함께 제시한다.
- 동작 중인 모듈(entries, discord, reflection, notion, 블로그 봇)을 건드리면 영향 범위를 명시한다.
- 아키텍처 결정이 걸리면 코드 전에 결정 지점을 짚되, "지금은 A, B로 바꿀 신호는 X" 형태로 진행을 막지 않는다.
- 커밋 메시지는 영어로 쓴다.
- 코어(`core`, `agents`, `watchers`, `shared`)는 화면을 모른다. Discord 코드는 `infra/discord` 에만 (`docs/CURRENT_DESIGN.md` "코어와 화면").
- 추상화는 Rule of Three: 같은 패턴이 2~3번 실제로 나온 뒤에 뽑는다.
- 라이브러리 API가 불확실하면 추측 코드를 확정처럼 쓰지 않고 불확실하다고 표시한다.
- 근거 없는 긍정("좋은 아이디어예요")은 하지 않는다. "박다" 같은 남초 커뮤니티 밈 단어는 쓰지 않는다.

## 학습 우선 원칙 (구현 후 학습 방식)

Annie는 Claude Code로 먼저 구현하고, **"내가 원한 기능이 어떻게 구현됐는지 → 기술 → 학문적 배경"** 순서로 거꾸로 공부한다.
그래서 구현 작업이 끝날 때마다:

- 변경 요약 마지막에 **"학습 포인트"** 3줄 이하로 남긴다: 새로 등장한 개념, 읽어볼 파일:라인, 왜 이렇게 했는지.
- 큰 기능을 끝냈으면 `docs/learning/LEARNING_LOG.md`의 "학습 대기열"에 한 줄 추가한다.
- 학습 세션은 **Discord `#학습` 채널의 study 봇**에서 한다 (설계: `docs/LEARNING_BOT.md`).
  Claude Code 안에서 학습 요청이 오면 `study-guide` 서브에이전트 규칙(`docs/claude-agents/study-guide.md`)을 따른다:
  코드 수정 금지, 예측 먼저 묻기, 답 대신 써주지 않기.

## 현재 상태 메모 (2026-12-29 기준, 바뀌면 갱신)

- 지금 구조와 계획에서 달라진 점: `docs/CURRENT_DESIGN.md`
- 아직 `main` 에 없는 브랜치 (오른쪽이 왼쪽을 포함):
  `feat/skill-registry-reflection-lookup` → `feat/deterministic-check` → `refactor/cleanup` → `refactor/io-boundary` → `feat/blog-agent`
- Discord 에서 동작을 확인한 것: `!회고` 정리·저장, #메인 라우터와 이어지는 대화. 그 뒤에 만든 봇·감시자는 확인 전
- 블로그 글쓰기: `!블로그 쓰기 <주제>` → #블로그 포럼에 글 하나 (`DISCORD_CHANNEL_BLOG`, 경제 블로그 태그), 댓글로 수정·저장. 진짜 포럼에서는 확인 전. 셀 수 있는 규칙은 `src/shared/blog/draft-rules.ts`, 나머지는 `writer.prompt.ts`. 진짜 모델로는 확인 전
- 블로그: #메인 `!블로그`, 터미널 `bin/blog.cmd` 는 같은 봇. 원고 `src/blog/<날짜-슬러그>/post.md`, 저장한 글은 `src/blog/_done/`. 진짜 네이버에서는 개편 뒤 확인 전
- `!코딩`: 지금 브랜치에서 시작, 봇이 직접 돌린 `npm run check` 로 완료 판정 (`docs/CURRENT_DESIGN.md`). 진짜 git + 가짜 claude 로만 확인, 진짜 claude 로는 확인 전
- 다음 구조 작업: 블록 + 레시피 조합 구조 (`docs/COMPOSITION_DESIGN.md`)
- 열린 오류: `docs/FIXES.md`
- `!리서치` 의 Notion 저장에는 `NOTION_DB_RESEARCH` 가 필요하다 (`scripts/notion-setup-research-db.ts` 로 만든다)
