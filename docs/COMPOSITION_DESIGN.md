# 조합형 구조 설계 — 블록 + 레시피 + 툴루프

> 처음 설계 기록이다. 그 뒤에 달라진 점은 `CURRENT_DESIGN.md` 에 있다.

작성 기준: 2026-11-14 설계 대화 + 2026-11-24 기사 수집 대화 정리 (2026-12-01 문서화).
선행 문서: `AGENT_HARNESS_DESIGN.md` (Agent / Registry / Runner / AgentResult는 그대로 유지).
일정: 11월은 봇 3개를 먼저 만들고(Rule of Three), **12월부터** 이 구조로 공통 기능을 뽑는다.

---

## 0. 왜 바꾸나

지금 설계서는 **흐름 유형(A~F)** 단위라서 "블로그 봇"이 하나의 덩어리다. 주제를 바꾸려면 봇을 복제해야 한다.
Annie의 요구: **기능 단위로 해체하고 조합해서 쓴다.**
예) 블로그 자동화 함수 + 공부 정리/주제 모듈 → 다른 주제 블로그에 재사용.

결정된 조합 방식: **(a) 레시피 + (c) 툴루프 둘 다.**
- (a) 레시피: Annie가 코드로 순서를 고정해둔 조합표
- (c) 툴루프: 쓸 수 있는 블록 목록만 주고 LLM이 골라 호출
- 조건: **같은 블록을 두 방식이 똑같이 쓴다.** 블록을 두 벌 만들지 않는다.
- 기존 6유형(A~F)은 코드 구조가 아니라 "자주 쓰는 레시피 모양"으로 남는다.

```
          ┌──────── Block (기능 하나, 입출력 스키마 포함) ────────┐
          │ source.study-notes  transform.to-post  sink.naver-draft │
          └─────────────┬─────────────────────────────┬───────────┘
              (a) Recipe 조합기               (c) ToolLoop 조합기
              순서 코드로 고정                 LLM이 허용 블록 중 선택
                        └──────────► Agent ◄──────────┘
                    (Registry / Runner / AgentResult 그대로)
```

레시피·툴루프 모두 결과물이 `Agent`이므로 기존 `run()` 호환이 유지된다.

---

## 1. Block

```ts
// src/core/block/block.types.ts
import { z } from 'zod';

export interface Block<I, O, C = void> {
  id: string;                 // 'sink.naver-draft'
  description: string;        // 툴루프에서 LLM이 읽는 설명. (a)에서는 문서 역할
  input: z.ZodType<I>;        // 흐르는 데이터
  output: z.ZodType<O>;
  config?: z.ZodType<C>;      // 조합할 때 고정하는 값 (blogId, tone 등)
  effect: 'read' | 'write';   // 외부에 무언가를 쓰는가
  needs?: Capability[];
  run(input: I, config: C, ctx: BlockContext): Promise<O>;
}
```

- `input`/`config` 분리: "경제공부 블로그"와 "AI뉴스 블로그"는 같은 `toPost`를 쓰고 `config`(톤·주제)만 다르다.
- `effect`: 툴루프 안전장치 (§4).
- **중간 타입은 소수로 고정**: `ContentBundle`(소스 출력), `PostDoc`(변환 출력, 현재의 `post.md` 구조).
  새 중간 타입은 기존 둘로 표현할 수 없을 때만 추가. 중간 타입이 블록마다 다르면 조합이 안 되고 다시 봇 단위 코드가 된다.
- zod는 **아직 미설치**. 도입 시 버전 확인: v4는 `z.toJSONSchema()` 내장, v3는 `zod-to-json-schema` 패키지 필요 (구현 전 재확인).

## 2. (a) Recipe 조합기

```ts
// src/recipes/blog-economy-study.recipe.ts
export const economyStudyBlog = recipe('blog-economy-study', '경제공부 블로그')
  .trigger({ kind: 'command', name: '!경제블로그' })
  .step(studyNotes, { path: 'data/study-input.md' })
  .step(toPost,     { tone: '경제 공부 기록', blogId: 'wooeconomist' })
  .step(naverDraft, { blogId: 'wooeconomist' })
  .build(); // → Agent
```

- `.step()` 체인을 쓰는 이유: 앞 블록 `O`와 다음 블록 `I`가 안 맞으면 컴파일 에러. 배열로는 이 검사가 어렵다.
- `build()`는 각 step 사이에 output 스키마 검증 + `ctx.log`.
- 확인 단계(미리보기 → 확인 → 저장)는 `confirm` 블록으로 넣고, 그 레시피는 `needs: ['interactive']`가 전파된다.
- **범용 파이프라인 엔진(분기·병렬·재시도)을 먼저 만들지 않는다.** 직선 파이프라인으로 시작.

## 3. (c) ToolLoop 조합기

```ts
export const topicResearcher = toolLoop('topic-research', '주제 리서치')
  .trigger({ kind: 'command', name: '!리서치' })
  .goal('주어진 주제를 조사하고 출처가 있는 요약을 ContentBundle로 반환한다')
  .tools(bind(webSearch, {}), bind(fetchPage, {}), bind(studyNotes, { path: 'data/study-input.md' }))
  .limits({ maxIterations: 6, maxTokens: 40_000 })
  .returns(ContentBundleSchema)
  .build(); // → Agent

function toTool(b: Block<any, any, any>) {
  return {
    name: b.id.replace(/\./g, '_'),   // 툴 이름 규칙은 구현 전 Anthropic 문서로 재확인
    description: b.description,
    input_schema: zodToJsonSchema(b.input),
  };
}
```

- **루프 상한과 토큰 상한을 기능보다 먼저 코드로 강제한다.**
- 툴루프 결과도 `Agent`라서 `asBlock(topicResearcher)`로 레시피의 한 단계가 될 수 있다.

## 4. 안전 규칙 (a와 c가 만나는 지점)

- **툴루프에는 `effect: 'read'` 블록만 넘긴다.** 네이버 임시저장·Notion 저장처럼 외부에 쓰는 블록은 레시피 마지막 단계로 고정.
- `toolLoop().tools()`에 `write` 블록이 들어오면 `build()`에서 에러. 필요해지면 askYesNo 승인을 거치는 방식으로 연다.
- 큰 출력(글 본문, 이미지 목록)은 LLM 컨텍스트로 통째로 넘기지 않고 `{ ref: 'bundle_123', preview: '...' }`처럼 참조만 넘긴다.
- 순서: **(a)로 블록을 하나씩 검증한 뒤 (c)에 넘긴다.** 검증 안 된 블록 위에서 툴루프를 돌리면 실패 원인을 구분할 수 없다.

## 5. 폴더

```
src/
├─ core/
│  ├─ agent/     # 기존 그대로 (types, registry, runner)
│  ├─ block/     # block.types.ts, 중간 타입(content-bundle.ts, post-doc.ts)
│  └─ compose/   # recipe.ts, tool-loop.ts, as-block.ts, to-tool.ts
├─ blocks/       # 기능. 여기가 주로 늘어남
│  ├─ source/    # study-notes, reflections, news-topic, web-search ...
│  ├─ transform/ # to-post, summarize, classify ...
│  └─ sink/      # naver-draft, notion-page, discord-push ...
└─ recipes/      # 조합. 파일 하나 = 봇 하나
```

11월에 만든 것 중 12월 블록 후보: `completeJson`(변환, 모델 티어가 config), `NotionService.createPage`(출력·write),
`previewConfirmSave`(확인), `MarketService`(소스). 11월에는 블록 코드를 만들지 않고 "기능(서비스)과 순서(run)"만 분리해둔다.

---

## 6. 첫 레시피들 (우선순위: 차 블로그 > 일상 블로그)

### 6-1. 일상 블로그 레시피 (가장 작음, 구조 검증용)
```
!일상블로그 → 오늘 회고 읽기(소스) → 디스코드로 보여주기(출력)
```
- LLM·발행 없음. **글은 Annie가 직접 쓴다.** 봇은 오늘 회고만 보여준다.
- 주의: `!회고`는 Notion 저장 후 원본 메모를 지운다 → 회고는 **Notion 일간 DB에서 날짜로 읽는** 소스 블록이 필요.
  현재 `NotionService`에는 쓰기만 있으므로 날짜 조회 함수를 새로 만든다.

### 6-2. 차 블로그 레시피 (더 중요)
```
!차블로그
  → 영문 차 기사 수집       (소스, read)
  → 요약 목록 보여주기       (변환, 저렴한 모델)
  → Annie가 번호로 고르기    (choice 되묻기 → needs: ['interactive'])
  → 한국어 글 작성           (변환, 좋은 모델)
  → post.md 파일로 저장      (출력: src/blog/<날짜-슬러그>/post.md)
  → Discord로 "저장됨 + 경로" 알림
  이후 이미지 선택·네이버 임시저장(`blog post`)은 Annie가 직접
```
- **결정(2026-12-01): 완성 글은 `post.md` 파일로 받는다.** 기존 post.md 형식(`제목:`/`본문:`/`해시태그:`, 마크업)을 그대로 따르고,
  이미지 자리는 `[이미지N - 메모]`로 위치와 어울리는 이미지 메모만 남긴다(이미지는 Annie가 직접 고름).
  `blog images`를 돌릴지 여부는 Annie 선택 — 돌린다면 빈 `검색 키워드` 처리 동작을 먼저 확인할 것. 출력 블록 = `sink.post-md`(write).
- 실행은 명령어. 아침 자동 발송을 원하면 "목록 발송"과 "글쓰기(`!차글 2`)" 두 레시피로 분리 (크론은 되물을 수 없음).
- 다른 토픽 추가 = 같은 레시피에 설정만 추가. 로드맵의 "리서치 1토픽" 자리를 이 레시피가 대체.
- **미결정**
  1. ~~완성 글 출력처~~ → post.md로 결정 (위)
  2. 기사 출처(사이트·RSS 목록)
  3. 글쓰기 형식: 원문 통번역은 저작권 문제 소지 → "요약 + 출처 링크 + Annie 코멘트 자리" 형식 권장. 프롬프트 작성 시 확정

### 6-3. 경제공부 블로그 레시피
`studyNotes → toPost → naverDraft`. `NAVER_BLOG_AUTOMATION.md` §4의 "공부 정리 → 포스트 변환기"와 같은 작업.

---

## 7. 기사 수집 규칙 (2026-11-24 논의, Aside 연결)

- 1차는 일반 fetch(WebFetch/HTTP). **실패한 경우에만** 브라우저 자동화(Aside) 폴백.
- 브라우저 자동화의 정당한 용도: JS 렌더링 페이지 보기, **Annie가 이미 구독 중인** 콘텐츠 읽기.
  페이월·캡차·접근 거절·봇 차단 우회는 하지 않는다.
- 저장은 원문 전체가 아니라 **요약 + 링크**만.
- Aside가 크론 무인 실행이 되는지는 미확인 → 수동 명령으로 먼저 검증.

```ts
interface CollectedArticle {
  url: string;
  title: string;
  source: string;          // 사이트명
  publishedAt?: string;
  fetchedVia: 'fetch' | 'browser';
  summary: string;         // 원문 전체 저장 안 함
  lang: 'en' | 'ko';
}
```
(필드는 2026-11-24 제안을 기준으로 재구성. 구현 시 실제 소스에 맞춰 확정)

---

## 8. 시작 순서

| 순서 | 작업 | 확인할 것 |
|---|---|---|
| 0 | 워크트리의 하네스 v1(회고 봇) 코드를 main에 반영 | main에서 `!회고` 동작 |
| 1 | zod 설치 + `Block` 타입 + `RecipeBuilder` | `npm run build` 통과 |
| 2 | Notion 날짜 조회 소스 블록 + 일상 블로그 레시피 | `!일상블로그` → 오늘 회고가 Discord에 표시 |
| 3 | 기사 수집 소스 블록 (standalone 먼저) | 스크립트 단독으로 CollectedArticle[] 출력 |
| 4 | 차 블로그 레시피 | 번호 고르기 → 글 생성 → `src/blog/.../post.md` 생성, 기존 파서(`src/shared/blog/post-md.ts`)로 에러 없이 파싱됨 |
| 5 | `naver-write-post` → `sink.naver-draft` 블록 + 경제공부 레시피 | 블록 코드 수정 없이 레시피 파일만 추가로 동작 |
| 6 | ToolLoop + read 블록 2~3개 | 상한·예산에서 멈추는지부터 확인 |
