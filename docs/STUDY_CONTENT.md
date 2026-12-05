# 학습 기록 → 플랫폼별 콘텐츠

작성: 2026-12-01. 관련: `LEARNING_BOT.md`(학습 세션), `COMPOSITION_DESIGN.md`(블록·레시피), `NAVER_BLOG_AUTOMATION.md`(post.md 형식).

## 0. 목적

Annie가 학습봇과 **질문하고 학습한 과정**을 그대로 기록해 두고, 그 기록으로
기술 블로그 글과 테크 인스타 콘텐츠 등을 만든다. 어떤 플랫폼용으로 만들지는 학습 기록에 붙은 **플랫폼 태그**가 정한다.

```
#학습 세션 ──(!공부끝)──▶ Notion 학습 DB (NOTION_DB_STUDY) 페이지 1개
                                │  분야·플랫폼 태그
                                ▼
                  !콘텐츠 → 플랫폼 태그마다 변환 → 플랫폼별 초안 파일
```

## 1. Notion 학습 DB — `NOTION_DB_STUDY`

`.env` 키 `NOTION_DB_STUDY`는 main의 `.env`에 있음 (워크트리 `.env`에는 아직 없음 → 병합 시 추가).
통합(`NOTION_REFLECTION_TOKEN`)이 이 DB에 연결돼 있는지 `notion-inspect`로 먼저 확인.

| property | 타입 | 값 |
|---|---|---|
| `글 제목` | title | 세션 주제를 글 제목처럼. 예) `디스코드 메시지 한 줄이 봇까지 가는 길` |
| `분야` | multi_select | `agent`, `ai`, `art`, `economics`, `cs` |
| `플랫폼` | multi_select | `instagram`, `burdocklab`, `substack`, `teablog`, `ecoblog`, `devblog` |

(property 이름·타입은 Annie 설명 기준. 구현 전에 `scripts/notion-inspect.ts` 대상에 `NOTION_DB_STUDY`를 추가해 실제 값 확인)
날짜 property는 없음 → 생성 시각(created_time)을 쓴다.

### 페이지 본문 (학습 세션 1회 = 페이지 1개)
콘텐츠의 원재료이므로 **결론만이 아니라 과정**을 남긴다.

1. 오늘의 질문 — Annie가 궁금했던 것 (Annie 말 그대로)
2. 처음 예측 — 코드 보기 전 Annie의 추측
3. 실제 흐름 (L1) — 파일:라인 단위 호출 순서
4. 왜 이렇게 만들었나 (L2)
5. 기술 개념 (L3) / 학문적 배경 (L4) — 출처 포함
6. 헷갈렸던 점 → 바로잡은 점 — 예측과 실제의 차이 (콘텐츠에서 가장 쓸모 있는 부분)
7. 오늘 배운 점 1개 — Annie 말투, 한두 문장
8. 다음에 볼 것

### 태그를 다는 방법
- `!공부끝` 때 봇이 `분야`·`플랫폼`을 **제안**하고, 버튼으로 확인 → 저장.
- 저장 후 Annie가 Notion에서 태그를 직접 고쳐도 된다. 콘텐츠 생성은 **실행 시점의 태그**를 읽는다.

## 2. 플랫폼별 콘텐츠 생성

### 트리거
- `!콘텐츠` — 학습 DB에서 아직 콘텐츠를 만들지 않은 페이지 목록 → 번호 선택
- `!콘텐츠 <Notion 링크>` — 특정 페이지
- 이미 만든 페이지·플랫폼 조합은 `AgentState`(agentId `study-content`, key = pageId)에 기록해 중복 생성하지 않음.

### 레시피 모양 (`COMPOSITION_DESIGN.md` 구조)
```
source.notion-study(pageId)            read   — 페이지 property + 본문
  → 플랫폼 태그마다:
     transform.to-<platform>(config)    LLM    — 플랫폼별 프롬프트·형식
     sink.<출력처>                       write  — 파일 저장
  → Discord로 "만든 파일 목록" 알림
```
12월 블록 구조 전에 만든다면 하나의 봇(`agents/study-content`)으로 만들되,
플랫폼별 변환 함수와 출력 함수를 분리해 두어 나중에 그대로 블록이 되게 한다.

### 플랫폼별 출력 (초안 — 형식은 Annie 확인 후 확정)

| 플랫폼 | 무엇 | 출력 위치 | 상태 |
|---|---|---|---|
| `devblog` | 개발 기술 블로그 글 (네이버) | `src/blog/<날짜-슬러그>/post.md` | 블로그 ID·톤 미정 |
| `ecoblog` | 경제 블로그 글 (네이버 `wooeconomist`) | `src/blog/<날짜-슬러그>/post.md` | 기존 형식 그대로 |
| `teablog` | 차 블로그 글 (네이버) | `src/blog/<날짜-슬러그>/post.md` | 블로그 ID 미정 |
| `instagram` | 테크 인스타 'AI 비서 만들기 Day N' 콘텐츠 | `content/instagram/<날짜-슬러그>.md` | 형식 미정 |
| `substack` | 뉴스레터 글 (마크다운) | `content/substack/<날짜-슬러그>.md` | 자동 발행 없음 |
| `burdocklab` | Annie 개인 아카이브 사이트 글 | `content/burdocklab/<날짜-슬러그>.md` | 사이트 입력 형식 미정 |

- 네이버 블로그 3종은 기존 `post.md` 형식(`제목:`/`본문:`/`해시태그:`, 마크업, `[이미지N - 메모]`)을 따른다 →
  기존 `blog images` / `blog post` 파이프라인에 그대로 들어감. 이미지·발행은 Annie가 판단.
- 인스타 방향(기존 합의): 대상은 AI 채팅으로 자동화를 해본 대학생. **가르치는 톤이 아니라** 왜 만들었는지(동기) →
  오늘 장면 → 이야기 속에서 자연스럽게 드러나는 배운 점. 산출물: 캐러셀 슬라이드 문구 + 캡션 + 해시태그 + 찍을 장면 메모.
- Substack·burdocklab은 자동 발행 API를 확인하지 않았으므로 **파일까지만** 만든다.

### 규칙
- 학습 페이지에 있는 내용만 쓴다. 사실·경험을 지어내지 않는다. 비어 있으면 그 부분은 `[Annie 보충]` 자리로 남긴다.
- Annie의 1인칭 경험담 톤. 학습 중 헷갈렸던 점(본문 6번)을 이야기의 중심으로 쓴다.
- 코드 인용은 짧게(블로그 15줄 이하, 인스타는 코드 대신 그림·한 줄 설명).
- 외부 글·문서를 인용할 때는 출처 링크, 긴 인용 금지.
- 플랫폼별 프롬프트는 `agents/study-content/prompts/<platform>.prompt.ts`로 분리.

## 3. 만드는 순서

| 순서 | 작업 | 확인할 것 |
|---|---|---|
| 1 | `notion-inspect`에 `NOTION_DB_STUDY` 추가 | property 이름·타입·옵션이 위 표와 일치 |
| 2 | 학습봇 `!공부끝` → 학습 DB 저장 (본문 8섹션 + 태그 제안·확인) | Notion에 페이지 1개, 태그 반영 |
| 3 | standalone `scripts/study-to-content.ts <pageId> <platform>` | 플랫폼 하나(devblog)로 post.md 생성, 기존 파서 통과 |
| 4 | 나머지 플랫폼 변환 추가 (instagram 우선) | 플랫폼별 파일 생성 |
| 5 | `!콘텐츠` 봇 + 중복 생성 방지 | 같은 페이지 두 번 실행 시 이미 만든 플랫폼은 건너뜀 |

## 4. 보류 (2026-12-01 결정: 플랫폼별 툴·계정이 연결된 뒤에 정한다)
지금은 플랫폼별 형식을 확정하지 않는다. §3의 1~3단계(학습 DB 저장, devblog 한 개로 standalone 검증)까지만 진행하고,
아래는 각 플랫폼 툴이 연결되는 시점에 Annie와 정한다. 그 전에는 플랫폼 변환 함수를 만들지 않는다.
- devblog·teablog의 네이버 블로그 ID와 글 톤
- instagram 산출물 형식 (캐러셀 장수, 릴스 대본 포함 여부)
- burdocklab 사이트에 넣는 형식 (마크다운? 사이트 DB?)
