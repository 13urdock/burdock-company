import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { settings } from '../../config/settings';
import { HtmlRenderer, Size, SQUARE } from '../../infra/browser/html-to-png';
import { TextLlm } from '../../infra/llm/text-llm.service';
import {
  downloadUnsplash,
  searchUnsplash,
  UnsplashPhoto,
} from '../../infra/unsplash/unsplash.client';
import {
  BlogPost,
  imageFile,
  ImageManifest,
  ImageRecord,
  ImageSlot,
  readManifest,
  thumbnailFile,
  writeManifest,
} from '../../shared/blog/post-store';
import { errorMessage } from '../../shared/unknown';
import {
  INFOGRAPHIC_PROMPT,
  infographicMessage,
  PICK_PHOTO_PROMPT,
  pickPhotoMessage,
  SEARCH_QUERY_PROMPT,
  searchQueryMessage,
} from './blog.prompt';
import { thumbnailHtml } from './thumbnail';

export interface ImageResult {
  made: string[];
  failed: string[];
}

/**
 * 원고의 이미지 자리를 채운다. 이미 있는 파일은 다시 만들지 않는다 (다시 만들려면 파일을 지운다).
 *  - 검색 키워드      → Unsplash 사진
 *  - 직접 제작 — ...  → LLM 이 쓴 HTML 을 캡처. imageN.html 을 고치고 imageN.png 를 지우면 그 HTML 로 다시 그린다
 *  - 썸네일           → 사진 + 제목
 * 한 장이 실패해도 나머지는 만든다.
 */
@Injectable()
export class BlogImages {
  constructor(private readonly llm: TextLlm) {}

  async fill(p: BlogPost, log: (m: string) => void): Promise<ImageResult> {
    const result: ImageResult = { made: [], failed: [] };
    const manifest = readManifest(p.dir);
    const renderer = new HtmlRenderer();
    const make = async (
      label: string,
      fn: () => Promise<ImageRecord>,
      put: (m: ImageManifest, r: ImageRecord) => void,
    ) => {
      try {
        put(manifest, await fn());
        writeManifest(p.dir, manifest); // 한 장마다 적어서 중간에 멈춰도 이어 간다
        result.made.push(label);
      } catch (e) {
        log(`${p.name} ${label} 실패: ${errorMessage(e)}`);
        result.failed.push(`${label}: ${errorMessage(e).slice(0, 120)}`);
      }
    };

    try {
      for (const s of p.images) {
        if (!s.keyword || imageFile(p.dir, s.slot)) continue;
        await make(
          `이미지${s.slot}`,
          () =>
            s.mode === 'make'
              ? this.infographic(p, s, renderer)
              : this.photo(p, s),
          (m, r) => (m.slots[String(s.slot)] = r),
        );
      }
      // 본문 사진 뒤에 만든다: 거기서 성공한 영어 검색어를 다시 쓸 수 있다
      if (!thumbnailFile(p.dir))
        await make(
          '썸네일',
          () => this.thumbnail(p, manifest, renderer, log),
          (m, r) => (m.thumbnail = r),
        );
    } finally {
      await renderer.close();
    }
    return result;
  }

  private async photo(p: BlogPost, s: ImageSlot): Promise<ImageRecord> {
    const file = `image${s.slot}.jpg`;
    const purpose = `inline photo in the article body${s.memo ? ` (${s.memo})` : ''}`;
    const query = await this.searchQuery(p, s.keyword, purpose);
    const photo = await this.fetchPhoto(
      query,
      s.keyword,
      path.join(p.dir, file),
      sizeIn(s.keyword),
    );
    return { file, source: 'unsplash', credit: photo.credit, query };
  }

  private async infographic(
    p: BlogPost,
    s: ImageSlot,
    renderer: HtmlRenderer,
  ): Promise<ImageRecord> {
    const file = `image${s.slot}.png`;
    const htmlPath = path.join(p.dir, `image${s.slot}.html`);
    const size = sizeIn(s.keyword) ?? SQUARE;
    if (!fs.existsSync(htmlPath)) {
      const answer = await this.llm.complete(
        INFOGRAPHIC_PROMPT,
        infographicMessage({
          request: s.keyword,
          title: p.post.title,
          body: p.post.plainBody,
          size,
        }),
        settings.blog.infographicMaxTokens,
      );
      fs.writeFileSync(htmlPath, extractHtml(answer), 'utf8');
    }
    await renderer.toPng(
      fs.readFileSync(htmlPath, 'utf8'),
      path.join(p.dir, file),
      size,
    );
    return { file, source: 'generated' };
  }

  private async thumbnail(
    p: BlogPost,
    manifest: ImageManifest,
    renderer: HtmlRenderer,
    log: (m: string) => void,
  ): Promise<ImageRecord> {
    const hint = p.images.find((s) => s.mode === 'search')?.keyword ?? '';
    const first = await this.searchQuery(
      p,
      `${p.post.title} ${hint}`.trim(),
      'square blog thumbnail background; title text will be overlaid at bottom-left, so a calm, slightly dark lower area is ideal',
    );
    // 한글 검색어는 결과가 없을 때가 많다 → 본문에서 성공한 영어 검색어 → 무난한 배경
    const used = Object.values(manifest.slots)
      .map((r) => r.query ?? '')
      .filter((q) => /^[\x20-\x7E]+$/.test(q));
    const photoFile = path.join(p.dir, '_thumb-photo.jpg');
    let last: unknown;
    for (const q of new Set([first, ...used, 'dark abstract background'])) {
      try {
        const photo = await this.fetchPhoto(
          q,
          `Thumbnail background for: ${p.post.title}`,
          photoFile,
          SQUARE,
        );
        await renderer.toPng(
          thumbnailHtml(photoFile, p.post.title),
          path.join(p.dir, 'thumbnail.png'),
        );
        return {
          file: 'thumbnail.png',
          source: 'unsplash',
          credit: photo.credit,
          query: q,
        };
      } catch (e) {
        last = e;
        log(`${p.name} 썸네일 "${q}" 실패: ${errorMessage(e)}`);
      }
    }
    throw last;
  }

  /** LLM 이 안 되면 원래 키워드로 찾는다 */
  private async searchQuery(
    p: BlogPost,
    keyword: string,
    purpose: string,
  ): Promise<string> {
    const hint = keyword
      .replace(/\([^)]*\d+\s*[x×]\s*\d+[^)]*\)/g, '') // (800x1200px) 같은 크기 표시
      .trim();
    const answer = await this.llm
      .complete(
        SEARCH_QUERY_PROMPT,
        searchQueryMessage({ title: p.post.title, purpose, hint }),
        50,
      )
      .catch(() => '');
    const query = answer
      .trim()
      .split('\n')[0]
      .replace(/^["']|["']$/g, '');
    return query || hint;
  }

  private async fetchPhoto(
    query: string,
    intent: string,
    outPath: string,
    size?: Size,
  ): Promise<UnsplashPhoto> {
    const shape =
      size === SQUARE
        ? 'squarish'
        : size && size.height > size.width
          ? 'portrait'
          : 'landscape';
    let found = await searchUnsplash(query, shape);
    if (!found.length)
      found = await searchUnsplash(
        query.split(' ').slice(0, 2).join(' '),
        shape,
      );
    if (!found.length) throw new Error(`Unsplash 결과 없음: "${query}"`);
    const photo = await this.pickPhoto(found, intent);
    await downloadUnsplash(photo, outPath, size);
    return photo;
  }

  private async pickPhoto(
    found: UnsplashPhoto[],
    intent: string,
  ): Promise<UnsplashPhoto> {
    if (found.length === 1) return found[0];
    const answer = await this.llm
      .complete(
        PICK_PHOTO_PROMPT,
        pickPhotoMessage(
          intent,
          found.map((f) => f.desc),
        ),
        10,
      )
      .catch(() => '');
    return found[Number(answer.match(/\d+/)?.[0] ?? 0)] ?? found[0];
  }
}

/** '환산표 (1200x800px)' → 1200x800. 없으면 undefined */
export function sizeIn(keyword: string): Size | undefined {
  const m = keyword.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/);
  return m ? { width: +m[1], height: +m[2] } : undefined;
}

/** 응답에서 HTML 만. 끝까지 온 문서가 아니면 throw (반쪽짜리 그림을 막는다) */
export function extractHtml(answer: string): string {
  const html = (
    answer.match(/```(?:html)?\s*\n([\s\S]*?)```/i)?.[1] ?? answer
  ).trim();
  if (!/^<(!doctype|html)/i.test(html) || !/<\/html>$/i.test(html))
    throw new Error('LLM 응답이 완성된 HTML 이 아님');
  return html;
}
