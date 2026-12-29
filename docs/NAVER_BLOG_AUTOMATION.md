# 네이버 블로그 자동화 — 진행 정리

원본: claude.ai 프로젝트 문서(2026-09-05 세션). 2026-12-01 저장소로 이전하며 이후 변경점을 맨 위에 추가.
지금 구조는 2026-12-29 개편 기준이고, 문서와 코드가 다르면 코드가 맞다.

## ★ 지금 쓰는 법 (2026-12-29 개편, 아래 본문보다 우선)

Discord #메인에서 `!블로그`. 새 글의 원고는 #블로그 포럼에 올라가고 댓글로 고친다. 나머지 결과는 #메인에 남는다. 봇이 도는 PC 에 크롬 창이 뜬다.

| 명령 | 하는 일 |
|---|---|
| `!블로그 쓰기 <주제>` | 새 글 쓰기 (아래 "새 글 쓰기"). "○○로 블로그 글 써줘" 라고 말해도 된다 |
| `!블로그 고치기 <폴더>` | 봇이 쓴 원고를 말로 고치기 |
| `!블로그 근거 <폴더>` | 팩트마다 어떤 출처의 어떤 문장인지 |
| `!블로그` | 남은 글과 빠진 이미지를 보여주고 버튼으로 고르기. "블로그 글 저장해줘" 같은 말도 여기로 온다 |
| `!블로그 이미지` / `저장` / `이미지 저장` | 바로 실행. 뒤에 폴더 이름을 붙이면 그 글만 |
| `!블로그 로그인` | 뜬 창에서 직접 로그인하고 Yes. 글쓰기 화면이 열리는지 확인한 뒤 세션을 저장 |

터미널의 `blog [write|images|post|all|login] [주제나 폴더]` 는 같은 봇을 터미널 화면으로 부른다 (`scripts/blog.ts`).

| 파일 | 역할 |
|---|---|
| `src/agents/blog/blog.agent.ts` 외 | 봇, 이미지 만들기, 썸네일, 프롬프트 |
| `src/agents/blog/blog.post-flow.ts` | 포럼에서 쓰기: 글 열기, 댓글 처리 |
| `src/agents/blog/blog.write-flow.ts` | 포럼이 없을 때(터미널)의 순서 |
| `src/infra/discord/discord-forum.ts` | 포럼 글 열기, 태그, 꺼져 있던 동안의 댓글 |
| `src/agents/blog/blog.writer.ts`, `blog.plan.ts`, `writer.prompt.ts` | 자료 조사, 기획, 쓰기·고치기 반복, 프롬프트 |
| `src/shared/blog/draft.ts` | 원고의 자료 구조, 이미지·광고·링크 자리 순서, `post.md` 로 바꾸기 |
| `src/shared/blog/draft-rules.ts` | 코드로 세는 홈판 규칙 전부 |
| `src/shared/blog/post-md.ts`, `post-store.ts` | 원고 읽기, 원고 폴더 |
| `src/infra/naver/naver-editor.ts` | 편집기 화면 조작 (§2, §3 의 셀렉터) |
| `src/infra/naver/naver-blog.service.ts` | 로그인 세션, 여러 편을 창 하나에서 저장 |
| `src/infra/llm/text-llm.service.ts` | 블로그용 LLM. `LLM_PROVIDERS` 순서로 시도. 회고 같은 개인 기록에는 쓰지 않는다 |
| `src/infra/unsplash/`, `src/infra/browser/` | 사진 검색, HTML → PNG |

### 포럼에서 주고받기 (2026-12-29)
`.env` 의 `DISCORD_CHANNEL_BLOG` = 포럼 채널 ID. 비어 있거나 포럼이 아니거나 권한이 없으면 부른 자리에서 아래 순서대로 묻는다.

1. #메인에서 주제를 주면 포럼에 글을 열고 `settings.blog.forumTag`(경제 블로그) 태그를 붙인다. 포럼에 직접 글을 열어도 된다 (제목 + 내용 = 주제)
2. 기획 → 원고 전문 → 검사 결과가 같은 글에 올라오고 글 제목이 원고 제목으로 바뀐다. 기획에서 멈춰 묻지 않는다
3. 댓글: 고칠 점이나 겪은 일 → 고쳐서 다시 올림 / 질문 → 답만 / 주제 변경 → 다시 조사 / `근거` / `저장` → 이미지 만들고 네이버 임시저장

- 댓글을 기다리며 멈춰 있지 않는다. 글과 원고 폴더의 연결은 `src/blog/_posts/<글 id>.json` 에 있어서 껐다 켜도 이어진다
- 봇이 꺼져 있는 동안 달린 댓글은 켤 때 처리한다 (봇의 마지막 말 뒤에 온 것만). 고정 글은 건너뛴다
- 규칙이 경제 글 기준이라 차·체험단 태그가 붙은 글은 쓰지 않고 알려준다. 태그는 이름으로 찾는다 (이모지·띄어쓰기는 무시)
- 봇 역할에 필요한 권한: 채널 보기, 메시지 기록 보기, 게시물 만들기, 스레드에서 메시지 보내기

### 새 글 쓰기 (홈판 규칙)
포럼에서는 3번과 5번의 버튼 대신 댓글로 한다.

1. 웹 검색으로 팩트를 모은다. 출처마다 번호가 붙는다
2. 기획: 주제 하나, 질문 하나, 팩트 3~5개. 자료에 없는 숫자나 출처 번호를 쓰면 코드가 거절하고 다시 받는다
3. 기획을 보여주고 묻는다 (이대로 / 경험·고칠 점 / 그만두기). 20분 답이 없으면 기획대로 원고까지만 쓴다
4. 초안 → 코드가 규칙을 센다 → 어긋난 목록만 모델에게 돌려준다. 최대 `maxRewrites` 번. 숫자 규칙을 다 지키면 두 번째 모델 호출이 내용(지어낸 경험, 과장, 근거와 다른 말)을 본다
5. 원고 전체와 남은 문제를 #메인에 보여준다. 버튼을 눌러야 이미지·네이버 저장으로 넘어간다

모델은 원고를 JSON 조각(8단계)으로만 낸다. 줄 간격, 이미지 위치, 광고·링크 자리는 `draft.ts` 가 넣으므로 틀릴 수 없다.
규칙을 바꿀 때: 셀 수 있으면 `draft-rules.ts` 에 넣고 `draft.spec.ts` 에 어긋난 예를 하나 추가한다. 셀 수 없을 때만 `writer.prompt.ts`.
`draft.fixture.ts` 는 모든 규칙을 동시에 지키는 원고다. 이것이 실패하면 규칙끼리 부딪친다는 뜻이다.
첫 단락·제목·어투·인용구 모양은 편마다 코드가 돌려 쓴다 (`src/blog/_turn.json`).
작업 기록은 원고 옆 `work.json`. `post.md` 를 직접 고친 글은 봇이 다시 쓰지 않는다. 고치면 옛 이미지는 `_before/` 로 옮긴다.

가이드에 없어서 정한 것: 문단은 5줄까지, 한 줄은 45자까지(권장 20~40자), 제목 글자 수는 공백 포함. 뉴스 캡처는 구할 수 없어 일반 사진으로 대신한다.

### 원고
- 글 하나 = 폴더 하나: `src/blog/<YYYY-MM-DD-슬러그>/post.md`. 폴더 밖 `.md` 는 자동으로 옮긴다. `_` 로 시작하는 폴더는 건너뛴다.
- `제목:` / `본문:` / `해시태그:` 섹션. 표기법은 `post-md.ts` 맨 위 주석.
- `[이미지N - 메모]` 다음 줄에 `검색 키워드: ...` 또는 `검색 키워드: 직접 제작 — ...`. 키워드가 없는 자리는 글자로 남는다 (직접 넣을 자리).
- 이미지를 다시 만들려면 그 파일을 지우고 `!블로그 이미지`. 인포그래픽은 `imageN.html` 을 고치고 `imageN.png` 만 지우면 그 HTML 로 다시 그린다.

### 저장이 됐다고 보는 기준
- 제목 전체가 원고와 같다. 다르면 지우고 다시 치고, 3번 안 되면 그 글은 실패
- '임시저장된 글 N개' 가 늘었다. 아니면 실패
- 사진은 네이버 주소를 가진 이미지가 늘었는지, 글은 모든 줄이 있는지, 서식·정렬이 됐는지 본다. 안 됐으면 저장은 하고 결과에 '확인 필요' 로 적는다
- 저장된 원고는 `src/blog/_done/` 으로 옮긴다 (지우지 않는다. 남겨 두면 다음에 같은 글이 또 저장된다). 실패한 글은 그대로 둔다
- 로그인이 풀렸으면 남은 글은 시작하지 않는다
- 글마다 마지막 화면: `data/blog-shots/`

### 확인한 것과 안 한 것
가짜 편집기(같은 셀렉터를 가진 HTML)로 정상·사진 실패·제목 누락·차단 페이지·로그인 만료·저장 안 됨·잘린 HTML·로그인을 확인했다. 진짜 네이버에서는 개편 뒤 아직 돌리지 않았다.
포럼은 가짜 Discord 로만, 새 글 쓰기는 가짜 LLM 응답으로만 확인했다. 진짜 모델이 몇 번 만에 규칙을 맞추는지, 글이 읽을 만한지는 아직 모른다.

---

## 0. 목표와 스코프 결정

- **목적**: 관심 분야 뉴스·인기글 수집 → 글감 발굴 → 자연스러운 글 재작성 → 어울리는 이미지 → **네이버 블로그에 서식까지 갖춰 자동 입력**. Annie의 진짜 pain은 "서식·이미지 넣는 노가다"이므로 그 부분을 없애는 것이 핵심.
- **운영 방식(결정)**: **반자동**. 자동으로 채우고 **"임시저장"까지만 자동**, 최종 **발행 버튼은 사람이** 누른다.
  - 네이버는 공식 글쓰기 API를 2020년에 폐쇄 → 발행 경로가 SmartEditor를 Playwright로 조작하는 것뿐.
  - 실제 운영 계정이라 제재 리스크가 있고, 제재는 대부분 "봇 클릭"보다 **콘텐츠 품질(유사문서·어뷰징)**에서 온다. 임시저장까지만 하면 리스크가 줄고 초반 품질 검수도 가능.
- **웹 접속**: Playwright. 로그인 세션은 로컬 `storageState`로 저장·재사용.

### 하네스 유형 판정
기존 6유형 어디에도 안 맞음. B(스케줄 브리핑)와 골격은 비슷하나 출력이 Discord push가 아니라 Playwright로 외부 사이트를 조작하는 **"발행형"** → 새 유형 후보. 규약 #8(standalone 먼저)에 따라 `scripts/`에서 먼저 검증.

---

## 1. 준비

처음 한 번: `npm install` + `npx playwright install chromium`. 파일 목록은 맨 위 표.
`.env`: `NAVER_BLOG_ID`, `UNSPLASH_ACCESS_KEY`, (선택) `LLM_PROVIDERS` 와 그 키. 전체는 `npm run settings`.

### .gitignore (자격·산출물 커밋 금지)
```
data/naver-session.json
data/editor-*.txt
data/editor-*.html
data/format-*.html
data/onboarding.html
data/*.png
data/image/_unsplash-*.jpg
```

---

## 2. SmartEditor ONE 셀렉터 (재사용 핵심 자산)

에디터는 `PostWriteForm.naver` **iframe** 안. 프레임 기준으로 조작.
해시 클래스(`save_btn__xxxx`)는 재배포 때 바뀌므로 **`data-*`/`se-` 클래스만** 사용.

| 대상 | 셀렉터 |
|---|---|
| 에디터 프레임 | url에 `PostWriteForm.naver` 포함하는 frame |
| 제목 | `.se-documentTitle .se-text-paragraph` |
| 본문 문단 | `.se-component.se-text .se-text-paragraph` / `.se-text-paragraph` |
| 임시저장 버튼 | `button[data-click-area="tpb.save"]` |
| 임시저장 개수 | `button[data-click-area="tpb*s.count"]` (aria-label "임시저장된 글 보기, N개"의 N) |
| 도움말 패널 닫기 | `button.se-help-panel-close-button` ← 저장 버튼을 가림, 반드시 닫기 |
| 이어쓰기 확인창 취소 | `button.se-popup-button-cancel` (확인=`...-confirm`) |
| 글자크기 열기 | `button[data-group="propertyToolbar"][data-name="font-size"]` |
| 글자크기 옵션 | `button[data-name="font-size"][data-role="option"][data-value="fs19"]` |
| 배경색 열기 | `button[data-group="propertyToolbar"][data-name="background-color"]` |
| 배경색 스와치 | `button.se-color-palette[data-color="#fff8b2"]` |
| 볼드 | `button[data-group="propertyToolbar"][data-name="bold"]` |
| 사진 버튼 | `button[data-name="image"][data-group="documentToolbar"]` |
| 인용구 변환(텍스트 유지) | 선택 시 뜨는 플로팅 `button[data-group="contentsToolbar"][data-name="to-quotation"]` |
| 인용구 스타일 토글 | 인용구 안 선택 시 `button[data-name="quotation-layout"][data-value="..."]` |

인용구 스타일 값: `default`=1, `quotation_line`=2(소제목용), `quotation_bubble`=3, `quotation_underline`=4, `quotation_postit`=5, `quotation_corner`=6.

> **중복 셀렉터 주의**: 텍스트를 선택하면 플로팅 툴바(contentsToolbar)에 같은 버튼이 하나 더 생긴다. `button[data-name="bold"]`만 쓰면 2개가 잡혀 strict mode 위반 → **`data-group`으로 한정**.

---

## 3. 삽질로 얻은 교훈 (다시 헤매지 말 것)

1. **로그인**: 자동 ID/PW 입력은 봇 감지 → 최초 1회 사람이 로그인, 이후 `storageState`. `chromium.launch({ headless:false, args:['--disable-blink-features=AutomationControlled'] })`.
2. **저장 blocker 2개**: ① 도움말(What's New) 패널이 '저장' 버튼을 가림, ② 임시저장 글이 있으면 "이어서 작성?" 확인창. 로드 직후 늦게 뜨므로 **폴링하며** 둘 다 닫기.
3. **제목 필수**: 비면 임시저장이 막힘 → 입력 후 값 확인 + 재시도.
4. **인용구**: 상단 툴바 인용구는 빈 인용구를 새로 삽입. 텍스트 유지 변환은 플로팅 `to-quotation`. 스타일은 인용구 안 선택 → `quotation-layout` 토글.
5. **플로팅 툴바 중복**: §2 경고.
6. **팝오버 항목**(글자크기·배경색·인용구 옵션)은 열렸을 때만 DOM에 존재. 열고 나서 클릭.
7. **본문 추가 버튼**(`se-canvas-bottom-button`)은 숨김이라 안 씀. 새 줄은 Enter.
8. **이미지**: '사진' 클릭 → 숨은 `<input type=file>` → `page.waitForEvent('filechooser')` + `setFiles(path)`. 업로드 반영 대기 필요.
9. **임시저장 확인**: 팝업 제거 + 업로드 대기 → 저장 → **개수 증가**로 성공 판정, 아니면 재시도.
10. GUI가 필요한 단계(로그인, 실제 저장)는 `headless: false`로 Annie PC에서 실행.

---

## 4. 다음 목표 — 콘텐츠 생성 앞단

- 경제 공부 정리 → post.md 변환기 (`studyNotes → toPost`). 원칙: 정리에 있는 내용만 사용(사실 지어내지 않음), 블로그 톤 재구성.
- 차 블로그: 영문 차 기사 → 고르기 → 한국어 초안. 이미지·저장은 Annie 직접. 상세는 `COMPOSITION_DESIGN.md` §6-2.
- 이후: 글감 수집 자동화(네이버 검색 API + DataLab), 하네스 편입(`sink.naver-draft` 블록).
