/**
 * 블로그 원고를 읽고 썸네일 + 본문 이미지를 준비한다 (standalone)
 *
 *   src/blog/<글>.md  또는  src/blog/<글>/post.md
 *     → src/blog/<글>/thumbnail.png      1080×1080, 사진 + 왼쪽 아래 흰 제목 (고정)
 *     → src/blog/<글>/image1.jpg         [이미지1] 검색 키워드 → Unsplash 에서 고름
 *     → src/blog/<글>/image2.png (+.html) [이미지2] '직접 제작' → AI 가 인포그래픽 HTML 작성 → PNG
 *     → src/blog/<글>/images.json        어떤 파일이 어느 자리인지 + 사진 출처
 *
 * AI 가 하는 일 (createLlm() — .env 의 LLM_PROVIDERS 순서로 시도, 리밋 시 다음 공급자):
 *   - 한글 키워드 → Unsplash 영어 검색어 변환 + 후보 중 글에 맞는 사진 고르기
 *   - '직접 제작' 지시 → 인포그래픽 HTML 작성
 *   AI 키가 하나도 없으면: 검색은 원래 키워드로 첫 결과 사용, 인포그래픽은 건너뜀(경고).
 *
 * 이미 만든 파일은 다시 만들지 않는다(비용 절약). 다시 만들려면 파일을 지우거나 --force.
 * 인포그래픽을 손으로 고치고 싶으면 imageN.html 을 수정 → imageN.png 삭제 → 다시 실행(AI 호출 없이 재렌더).
 *
 * 실행:
 *   npx ts-node scripts/blog-images.ts                 # 모든 글
 *   npx ts-node scripts/blog-images.ts --only <폴더명>
 *   npx ts-node scripts/blog-images.ts --force         # 전부 새로 만들기
 *   npx ts-node scripts/blog-images.ts --dry-run       # 계획만 출력
 */
import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { createLlm, extractCodeBlock, LlmProvider } from './blog/llm';
import { listPostDirs, normalizeLooseMarkdown, parsePostMd, readManifest, writeManifest, ParsedPost, ImageManifest } from './blog/post-md';
import { searchUnsplash, downloadUnsplash, UnsplashPhoto } from './blog/unsplash';
import { renderHtmlToPng, thumbnailHtml, closeRenderer, INFOGRAPHIC_SYSTEM } from './blog/render';

dotenv.config();

const ARGS = process.argv.slice(2);
const DRY_RUN = ARGS.includes('--dry-run');
const FORCE = ARGS.includes('--force');
const ONLY = ARGS.includes('--only') ? ARGS[ARGS.indexOf('--only') + 1] : undefined;

const llm: LlmProvider | null = createLlm();

// ───────────── AI 보조 함수 (실패해도 대체 경로로 진행) ─────────────

async function toSearchQuery(koreanHint: string, post: ParsedPost, purpose: string): Promise<string> {
  koreanHint = koreanHint.replace(/\([^)]*\d+\s*[x×]\s*\d+[^)]*\)/g, '').trim();
  if (!llm) return koreanHint;
  try {
    const out = await llm.complete({
      system: 'You turn Korean image requests into short English stock-photo search queries for Unsplash. Reply with the query only (2-5 words, no quotes).',
      prompt: `Blog title: ${post.title}\nPurpose: ${purpose}\nKorean request: ${koreanHint}\n\nUnsplash rarely has Korea-specific or dated news photos, so describe a generic, visually similar scene.`,
      maxTokens: 50,
    });
    const q = out.trim().split('\n')[0].replace(/^["']|["']$/g, '');
    return q || koreanHint;
  } catch (e: any) {
    console.log('  [AI] 검색어 변환 실패 → 원래 키워드 사용:', e?.message ?? e);
    return koreanHint;
  }
}

async function pickPhoto(cands: UnsplashPhoto[], intent: string): Promise<UnsplashPhoto> {
  if (!llm || cands.length <= 1) return cands[0];
  try {
    const list = cands.map((c, i) => `${i}: ${c.desc}`).join('\n');
    const out = await llm.complete({
      system: 'Pick the single best photo for the stated intent. Reply with the number only.',
      prompt: `Intent: ${intent}\nAvoid photos with visible text, logos or recognizable faces.\n\nCandidates:\n${list}`,
      maxTokens: 10,
    });
    const n = parseInt(out.replace(/\D/g, ''), 10);
    return cands[n] ?? cands[0];
  } catch {
    return cands[0];
  }
}

async function fetchPhoto(query: string, intent: string, outPath: string, square: boolean): Promise<UnsplashPhoto> {
  let cands = await searchUnsplash(query, square ? 'squarish' : 'landscape');
  if (!cands.length) cands = await searchUnsplash(query.split(' ').slice(0, 2).join(' '), square ? 'squarish' : 'landscape');
  if (!cands.length) throw new Error(`Unsplash 결과 없음: "${query}"`);
  const photo = await pickPhoto(cands, intent);
  await downloadUnsplash(photo, outPath, { width: square ? 1080 : 1600, square });
  return photo;
}

// ───────────── 글 1편 처리 ─────────────

async function processPost(dir: string) {
  const name = path.basename(dir);
  const mdPath = path.join(dir, 'post.md');
  if (!fs.existsSync(mdPath)) { console.log(`[건너뜀] ${name}: post.md 없음`); return; }
  const post = parsePostMd(fs.readFileSync(mdPath, 'utf8'));
  if (!post.title) { console.log(`[건너뜀] ${name}: 제목 없음`); return; }

  const slots = post.blocks.filter((b): b is Extract<typeof b, { type: 'image' }> => b.type === 'image');
  console.log(`\n===== ${name} — ${post.title} =====`);
  console.log(`  썸네일 1 + 이미지 ${slots.length} (검색 ${slots.filter((s) => s.mode === 'search').length} / 제작 ${slots.filter((s) => s.mode === 'make').length})`);
  if (DRY_RUN) {
    for (const s of slots) console.log(`   - 이미지${s.slot} [${s.mode}] ${s.keyword}`);
    return;
  }

  const manifest: ImageManifest = FORCE ? { slots: {} } : readManifest(dir);
  const exists = (f?: string) => !!f && fs.existsSync(path.join(dir, f));

  // 1) 본문 이미지
  for (const s of slots) {
    const key = String(s.slot);
    if (exists(manifest.slots[key]?.file)) { console.log(`  [유지] 이미지${s.slot}`); continue; }
    try {
      if (s.mode === 'search') {
        const file = `image${s.slot}.jpg`;
        const q = await toSearchQuery(s.keyword, post, `inline photo in the article body${s.memo ? ` (${s.memo})` : ''}`);
        const photo = await fetchPhoto(q, s.keyword, path.join(dir, file), false);
        manifest.slots[key] = { file, source: 'unsplash', credit: photo.credit, query: q };
        console.log(`  [OK] 이미지${s.slot} Unsplash (검색어 "${q}", ${photo.credit})`);
      } else {
        const file = `image${s.slot}.png`;
        const htmlPath = path.join(dir, `image${s.slot}.html`);
        let html: string;
        if (fs.existsSync(htmlPath) && !FORCE) {
          html = fs.readFileSync(htmlPath, 'utf8'); // 손으로 고친 HTML 재사용
          console.log(`  [재렌더] image${s.slot}.html`);
        } else {
          if (!llm) throw new Error('AI 키가 없어 인포그래픽을 만들 수 없음(.env 의 ANTHROPIC_API_KEY 등)');
          const out = await llm.complete({
            system: INFOGRAPHIC_SYSTEM,
            prompt: `Request (Korean): ${s.keyword}\n\n--- POST TITLE ---\n${post.title}\n\n--- POST BODY (the only allowed source of facts) ---\n${post.plainBody}`,
            maxTokens: 8000,
          });
          html = extractCodeBlock(out, 'html');
          if (!/<html|<body|<div/i.test(html)) throw new Error('AI 응답에 HTML 이 없음');
          fs.writeFileSync(htmlPath, html, 'utf8');
        }
        await renderHtmlToPng(html, path.join(dir, file));
        manifest.slots[key] = { file, source: 'generated' };
        console.log(`  [OK] 이미지${s.slot} 인포그래픽 제작 (${llm?.name ?? 'html 재사용'})`);
      }
    } catch (e: any) {
      console.log(`  [실패] 이미지${s.slot}:`, e?.message ?? e);
    }
    writeManifest(dir, manifest); // 하나씩 저장 → 중간에 죽어도 다음 실행에서 이어감
  }

  // 2) 썸네일 — 본문 이미지 뒤에 만든다. AI 검색어 변환이 실패해 한글 그대로 검색되면 Unsplash 결과가 0건이라,
  //    본문 이미지에서 이미 성공한 '영어' 검색어 → 일반 배경 순으로 재시도
  if (!exists(manifest.thumbnail?.file)) {
    const photoFile = path.join(dir, '_thumb-photo.jpg');
    const firstSearch = slots.find((s) => s.mode === 'search')?.keyword ?? '';
    const aiQ = await toSearchQuery(`${post.title} ${firstSearch}`.trim(), post, 'square blog thumbnail background; title text will be overlaid at bottom-left, so a calm, slightly dark lower area is ideal');
    const isAscii = (q?: string) => !!q && /^[\x20-\x7E]+$/.test(q);
    const used = Object.values(manifest.slots).map((x) => x.query).filter(isAscii) as string[];
    const queries = [...new Set([aiQ, ...used, 'dark abstract background'])];
    for (const q of queries) {
      try {
        const photo = await fetchPhoto(q, `Thumbnail background for: ${post.title}`, photoFile, true);
        await renderHtmlToPng(thumbnailHtml(photoFile, post.title), path.join(dir, 'thumbnail.png'));
        manifest.thumbnail = { file: 'thumbnail.png', source: 'unsplash', credit: photo.credit };
        console.log(`  [OK] 썸네일 (검색어 "${q}", ${photo.credit})`);
        break;
      } catch (e: any) {
        console.log(`  [재시도] 썸네일 검색어 "${q}" 실패:`, e?.message ?? e);
      }
    }
    if (!manifest.thumbnail) console.log('  [실패] 썸네일: 모든 검색어 실패');
  } else console.log('  [유지] 썸네일');
  writeManifest(dir, manifest);
}

(async () => {
  console.log(`[LLM] ${llm ? llm.name : '없음 — AI 없이 진행(인포그래픽 불가)'}`);
  normalizeLooseMarkdown();
  const dirs = listPostDirs(undefined, ONLY);
  if (!dirs.length) { console.log('처리할 글이 없습니다.'); return; }
  for (const d of dirs) await processPost(d);
  await closeRenderer();
  console.log('\n완료. 결과를 확인한 뒤 naver-write-post.ts 를 실행하세요.');
})().catch(async (e) => { console.error('실패:', e); await closeRenderer(); process.exit(1); });
