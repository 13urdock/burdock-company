/**
 * Unsplash 검색 + 다운로드 (+ API 가이드라인에 따른 download 트래킹 호출)
 */
import * as fs from 'fs';

export interface UnsplashPhoto {
  id: string;
  desc: string;       // alt_description / description
  rawUrl: string;
  credit: string;     // "Photo by 이름 on Unsplash"
  downloadLocation?: string;
}

function key() {
  const k = process.env.UNSPLASH_ACCESS_KEY;
  if (!k) throw new Error('.env 에 UNSPLASH_ACCESS_KEY 없음');
  return k;
}

export async function searchUnsplash(
  query: string,
  orientation: 'landscape' | 'portrait' | 'squarish' = 'landscape',
  perPage = 10,
): Promise<UnsplashPhoto[]> {
  const url =
    `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}` +
    `&per_page=${perPage}&orientation=${orientation}&content_filter=high&client_id=${key()}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Unsplash ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j: any = await r.json();
  return (j.results ?? []).map((p: any) => ({
    id: p.id,
    desc: [p.alt_description, p.description].filter(Boolean).join(' / ') || '(설명 없음)',
    rawUrl: p.urls?.raw,
    credit: `Photo by ${p.user?.name ?? '?'} on Unsplash`,
    downloadLocation: p.links?.download_location,
  }));
}

/** 사진을 받아 저장. width 는 긴 변 기준, square=true 면 1:1 로 잘라서 받는다. */
export async function downloadUnsplash(photo: UnsplashPhoto, outPath: string, opts: { width?: number; square?: boolean } = {}) {
  const w = opts.width ?? 1600;
  const params = opts.square ? `&w=${w}&h=${w}&fit=crop&crop=entropy` : `&w=${w}`;
  const r = await fetch(`${photo.rawUrl}${photo.rawUrl.includes('?') ? '' : '?'}${params}&fm=jpg&q=85`);
  if (!r.ok) throw new Error(`이미지 다운로드 실패 ${r.status}`);
  fs.writeFileSync(outPath, Buffer.from(await r.arrayBuffer()));
  // Unsplash API 가이드라인: 실제로 사용하는 사진은 download_location 을 호출해야 함
  if (photo.downloadLocation) fetch(`${photo.downloadLocation}&client_id=${key()}`).catch(() => {});
}
