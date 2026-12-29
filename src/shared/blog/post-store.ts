import * as fs from 'fs';
import * as path from 'path';
import { parseJsonLoose } from '../../infra/llm/json-parse';
import { isRecord } from '../unknown';
import { BodyBlock, ParsedPost, parsePostMd } from './post-md';

/**
 * 원고 폴더. 글 1편 = 폴더 1개 (GitHub 에 올리지 않는다, .gitignore)
 *   src/blog/<글>/post.md, thumbnail.png, image1.jpg, images.json
 *   src/blog/_done/<글>/   네이버에 임시저장한 글. 지우지 않고 옮긴다
 * '_' 나 '.' 로 시작하는 폴더는 처리하지 않는다.
 */
export const BLOG_DIR = path.resolve(process.cwd(), 'src', 'blog');
const DONE = '_done';
export const DONE_DIR = path.join(BLOG_DIR, DONE);
const MANIFEST = 'images.json';

/** 이미지 만들기가 쓰고, 저장하기가 읽는 기록 */
export interface ImageManifest {
  thumbnail?: ImageRecord;
  slots: Record<string, ImageRecord>;
}
export interface ImageRecord {
  file: string;
  source: 'unsplash' | 'generated';
  /** 사진 출처 표기 */
  credit?: string;
  query?: string;
}

export type ImageSlot = Extract<BodyBlock, { type: 'image' }>;

export interface BlogPost {
  /** 폴더 이름 */
  name: string;
  dir: string;
  post: ParsedPost;
  images: ImageSlot[];
  /** 있으면 저장하지 않는다 */
  errors: string[];
  /** 아직 안 만든 이미지 ('썸네일', '이미지1' …) */
  missing: string[];
}

/** 폴더 밖에 놓인 글.md 는 글/post.md 로 옮기고, 처리할 글 전부를 읽는다 */
export function loadPosts(blogDir = BLOG_DIR): BlogPost[] {
  fs.mkdirSync(blogDir, { recursive: true });
  const visible = () =>
    fs
      .readdirSync(blogDir, { withFileTypes: true })
      .filter((e) => !/^[_.]/.test(e.name));
  for (const e of visible()) {
    if (!e.isFile() || !/\.md$/i.test(e.name)) continue;
    const dir = path.join(blogDir, e.name.replace(/\.md$/i, ''));
    const target = path.join(dir, 'post.md');
    if (fs.existsSync(target)) continue; // 덮어쓰지 않는다
    fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(path.join(blogDir, e.name), target);
  }
  return visible()
    .filter((e) => e.isDirectory())
    .map((e) => path.join(blogDir, e.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'post.md')))
    .sort()
    .map(readPost);
}

export function readPost(dir: string): BlogPost {
  const post = parsePostMd(fs.readFileSync(path.join(dir, 'post.md'), 'utf8'));
  const images = post.blocks.filter((b): b is ImageSlot => b.type === 'image');
  const errors: string[] = [];
  if (!post.title) errors.push('제목이 비어 있음');
  if (!post.blocks.length) errors.push('본문이 비어 있음');
  const nums = images.map((s) => s.slot);
  const twice = nums.filter((n, i) => nums.indexOf(n) !== i);
  if (twice.length)
    errors.push(`같은 번호의 이미지 자리가 여러 개: ${twice.join(', ')}`);

  const missing = images
    .filter((s) => s.keyword && !imageFile(dir, s.slot)) // 키워드를 비운 자리는 직접 넣겠다는 뜻
    .map((s) => `이미지${s.slot}`);
  if (!thumbnailFile(dir)) missing.unshift('썸네일');
  return { name: path.basename(dir), dir, post, images, errors, missing };
}

const existing = (dir: string, file: string | undefined) => {
  const full = file && path.join(dir, path.basename(file));
  return full && fs.existsSync(full) ? full : undefined;
};

export function thumbnailFile(dir: string): string | undefined {
  return existing(dir, readManifest(dir).thumbnail?.file ?? 'thumbnail.png');
}

/** 기록에 있는 파일, 없으면 직접 넣은 imageN.* */
export function imageFile(dir: string, slot: number): string | undefined {
  const pattern = new RegExp(`^image${slot}\\.(jpe?g|png|gif|webp)$`, 'i');
  return (
    existing(dir, readManifest(dir).slots[String(slot)]?.file) ??
    existing(
      dir,
      fs.readdirSync(dir).find((f) => pattern.test(f)),
    )
  );
}

export function readManifest(dir: string): ImageManifest {
  const file = path.join(dir, MANIFEST);
  if (!fs.existsSync(file)) return { slots: {} };
  let saved: unknown;
  try {
    saved = parseJsonLoose(fs.readFileSync(file, 'utf8'));
  } catch {
    return { slots: {} }; // 깨졌으면 없는 것으로. 파일 이름으로 다시 찾는다
  }
  if (!isRecord(saved)) return { slots: {} };
  const slots = isRecord(saved.slots) ? Object.entries(saved.slots) : [];
  return {
    thumbnail: isImageRecord(saved.thumbnail) ? saved.thumbnail : undefined,
    slots: Object.fromEntries(
      slots.filter((e): e is [string, ImageRecord] => isImageRecord(e[1])),
    ),
  };
}

export function writeManifest(dir: string, m: ImageManifest): void {
  fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(m, null, 2));
}

/** 원고가 바뀌면 봇이 만든 이미지는 옛 숫자를 담고 있다. 지우지 않고 _before 로 옮겨 다시 만들게 한다 */
export function setAsideImages(dir: string): void {
  const m = readManifest(dir);
  const made = [m.thumbnail, ...Object.values(m.slots)].flatMap(
    (r) => r?.file ?? [],
  );
  const html = made.map((f) => f.replace(/\.\w+$/, '.html'));
  const files = new Set([...made, ...html, MANIFEST]);
  for (const f of files) {
    const from = existing(dir, f);
    if (!from) continue;
    fs.mkdirSync(path.join(dir, '_before'), { recursive: true });
    fs.renameSync(from, path.join(dir, '_before', path.basename(f)));
  }
}

const isImageRecord = (v: unknown): v is ImageRecord =>
  isRecord(v) && typeof v.file === 'string';

/** 임시저장한 글을 _done 으로 옮긴다. 같은 이름이 있으면 뒤에 -2, -3 … */
export function archivePost(p: Pick<BlogPost, 'dir' | 'name'>): string {
  const done = path.join(path.dirname(p.dir), DONE);
  fs.mkdirSync(done, { recursive: true });
  let to = path.join(done, p.name);
  for (let n = 2; fs.existsSync(to); n++)
    to = path.join(done, `${p.name}-${n}`);
  fs.renameSync(p.dir, to);
  return to;
}
