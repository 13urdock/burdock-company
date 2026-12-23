# 네이버 블로그 자동화 — 진행 정리

원본: claude.ai 프로젝트 문서(2026-09-05 세션). 2026-12-01 저장소로 이전하며 이후 변경점을 맨 위에 추가.
코드 위치 `C:\dev\current\agent\scripts\` (단일 NestJS 앱의 standalone 스크립트). 블로그 계정: `wooeconomist`.

## ★ 2026-10 이후 바뀐 점 (아래 본문보다 우선)

- **입력 형식은 `post.md`.** `post.json`(§4)은 옛 형식으로 호환용만 남음.
  - 글 하나 = 폴더 하나: `src/blog/<YYYY-MM-DD-슬러그>/post.md`. 폴더 밖 `.md`는 자동으로 폴더로 이동.
  - `post.md` 구조: `제목:` / `본문:` / `해시태그:` 섹션.
  - 인라인 마크업: `**굵게**` (구 `(b)텍스트(b)`도 지원), `(색상명)텍스트(색상명)` 형광 배경, `(인용구N)텍스트` 인용구 스타일.
  - 형광 색상표(`scripts/blog/post-md.ts` `COLOR_MAP`): 주황 `#ffe3c8`, 노랑 `#fff8b2`, 연두 `#e3fdc8`, 하늘 `#bdfbfa`, 분홍 `#fdd5f5`. 표에 없는 색은 서식 없이 태그가 그대로 남음.
  - 이미지 자리: `[이미지N - 메모]` 다음 줄에 `검색 키워드: <영문 키워드>` 또는 `직접 제작`(AI 인포그래픽).
- **이미지**: `scripts/blog-images.ts`
  - 썸네일 1080×1080 (Unsplash 배경 + 좌하단 흰 제목), 본문 이미지는 Unsplash 또는 HTML→PNG 인포그래픽(Playwright).
  - 썸네일은 본문 이미지 뒤에 생성(성공한 영문 검색어를 폴백으로 재사용). 검색어의 `(800x1200px)` 같은 크기 표기는 제거.
- **LLM 추상화**: `scripts/blog/llm.ts` — `.env`의 `LLM_PROVIDERS` 순서(기본 `anthropic,gemini,kmu,openai`)로 시도, 실패 시 다음 제공자. KMU API 형식은 미확인.
- **발행**: `naver-write-post.ts`
  - 썸네일을 첫 이미지로 삽입, 서식 적용 후 임시저장. 여러 글을 **한 탭/세션에서 연속 처리**.
  - 본문 가운데 정렬: Ctrl+A → 상단 툴바 정렬 드롭다운 → 가운데 (제목은 왼쪽 유지). 남은 문단은 재시도.
  - 분홍 형광 누락 이슈: 배경색/글자색 팔레트 둘 다 분홍이 있어 **보이는 팔레트만** 클릭하도록 수정됨.
  - 결과를 Discord로 보고하고, **Discord 알림까지 성공한 글 폴더만 삭제**(실패 글은 재시도용으로 남김).
- **CLI**: `bin/blog.cmd` (PATH 등록) — `blog images` / `blog post` / `blog all [--keep]` / `blog login`.
  `.cmd`는 ASCII만 사용 (`chcp 65001` 뒤 한글이 cmd 파싱을 깨뜨린 전례).
- 수정 전 백업은 `*.before-*.bak`로 남김. 삭제가 필요한 임시 파일은 `_to_delete/`로 이동.
- 앞으로: 블록 구조 편입 계획은 `docs/COMPOSITION_DESIGN.md` (`sink.naver-draft`).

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

## 1. 스크립트 (PowerShell, 루트 `C:\dev\current\agent`)

전제: `npm i -D playwright` + `npx playwright install chromium`.

| 스크립트 | 역할 |
|---|---|
| `scripts/naver-login.ts` | 크롬 띄워 **수동 로그인** → 세션을 `data/naver-session.json`에 저장 |
| `scripts/blog-images.ts` | post.md의 이미지 자리 → 이미지·썸네일 생성 |
| `scripts/naver-write-post.ts` | 글 폴더들 → 서식 적용 → 임시저장 → Discord 보고 |
| `scripts/blog/post-md.ts` | post.md 파서 (마크업 → 블록) |
| `scripts/blog/llm.ts`, `unsplash.ts`, `render.ts` | LLM 폴백, Unsplash, HTML→PNG |

(09월의 `naver-editor-probe.ts`, `naver-publish-draft.ts`, `naver-format-*.ts`, `naver-image-test.ts`는 탐색용이었고 현재 저장소에는 없음)

### .env 키
```
NAVER_BLOG_ID=wooeconomist
UNSPLASH_ACCESS_KEY=...
LLM_PROVIDERS=anthropic,gemini,kmu,openai
DISCORD_CHANNEL_ID=...   # 블로그 결과 보고용
```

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

## 4. (구) post.json 블록 스키마 — 호환용

```json
{
  "title": "글 제목",
  "blocks": [
    { "type": "paragraph", "text": "일반 본문(글자 19)" },
    { "type": "heading",   "text": "소제목 = 인용구2(라인)" },
    { "type": "quote",     "style": "quotation_bubble", "text": "인용구" },
    { "type": "highlight", "text": "볼드 + 연한 배경 강조" },
    { "type": "image",     "source": "unsplash", "query": "savings money" },
    { "type": "image",     "source": "local", "path": "data/image/Tulip-craze.jpg" }
  ]
}
```
텍스트 블록을 순서대로 입력 → heading/quote/highlight는 **텍스트로 문단을 찾아** 서식 적용(text가 유일해야 함).

---

## 5. 다음 목표 — 콘텐츠 생성 앞단

- 경제 공부 정리 → post.md 변환기 (`studyNotes → toPost`). 원칙: 정리에 있는 내용만 사용(사실 지어내지 않음), 블로그 톤 재구성.
- 차 블로그: 영문 차 기사 → 고르기 → 한국어 초안. 이미지·저장은 Annie 직접. 상세는 `COMPOSITION_DESIGN.md` §6-2.
- 이후: 글감 수집 자동화(네이버 검색 API + DataLab), 하네스 편입(`sink.naver-draft` 블록).
