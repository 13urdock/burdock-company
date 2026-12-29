import * as fs from 'fs';
import { settings } from '../../config/settings';
import { asArray, isRecord, toText } from '../../shared/unknown';

/** Unsplash 검색·다운로드. 공식 가이드라인대로 실제로 쓰는 사진은 download_location 도 부른다 */
export interface UnsplashPhoto {
  desc: string;
  rawUrl: string;
  /** "Photo by 이름 on Unsplash" */
  credit: string;
  downloadLocation: string;
}

async function get(url: string): Promise<Response> {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(settings.blog.imageRequestTimeoutMs),
  });
  if (!r.ok)
    throw new Error(`Unsplash ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r;
}

function withKey(url: string): string {
  const key = settings.blog.unsplashKey;
  if (!key) throw new Error('.env 에 UNSPLASH_ACCESS_KEY 없음');
  return `${url}&client_id=${key}`;
}

export async function searchUnsplash(
  query: string,
  orientation: 'landscape' | 'portrait' | 'squarish',
): Promise<UnsplashPhoto[]> {
  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=10&orientation=${orientation}&content_filter=high`;
  const body: unknown = await (await get(withKey(url))).json();
  return asArray(isRecord(body) ? body.results : null)
    .filter(isRecord)
    .map((p) => {
      const user = isRecord(p.user) ? toText(p.user.name) : '';
      const desc = [p.alt_description, p.description].map(toText);
      return {
        desc: desc.filter(Boolean).join(' / ') || '(설명 없음)',
        rawUrl: isRecord(p.urls) ? toText(p.urls.raw) : '',
        credit: `Photo by ${user || '?'} on Unsplash`,
        downloadLocation: isRecord(p.links)
          ? toText(p.links.download_location)
          : '',
      };
    })
    .filter((p) => p.rawUrl);
}

/** crop 을 주면 그 크기로 잘라서, 아니면 가로 1600px 로 받는다 */
export async function downloadUnsplash(
  photo: UnsplashPhoto,
  outPath: string,
  crop?: { width: number; height: number },
): Promise<void> {
  const size = crop
    ? `&w=${crop.width}&h=${crop.height}&fit=crop&crop=entropy`
    : '&w=1600';
  const base = photo.rawUrl + (photo.rawUrl.includes('?') ? '' : '?');
  const r = await get(`${base}${size}&fm=jpg&q=85`);
  fs.writeFileSync(outPath, Buffer.from(await r.arrayBuffer()));
  if (photo.downloadLocation)
    await get(withKey(photo.downloadLocation)).catch(() => undefined);
}
