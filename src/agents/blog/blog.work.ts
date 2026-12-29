import * as fs from 'fs';
import * as path from 'path';
import { parseJsonLoose } from '../../infra/llm/json-parse';
import { PostDraft, renderDraft } from '../../shared/blog/draft';
import {
  BLOG_DIR,
  DONE_DIR,
  setAsideImages,
} from '../../shared/blog/post-store';
import { isRecord, toText } from '../../shared/unknown';
import type { Research, WritePlan, WriteStyle } from './blog.plan';

/** 봇이 쓴 글의 작업 기록. post.md 옆에 두고, 나중에 고치거나 근거를 볼 때 읽는다 */
export interface Work {
  today: string;
  plan: WritePlan;
  style: WriteStyle;
  research: Research;
  draft: PostDraft;
  /** 고칠 때 Annie 가 적어준 말. 여기 나온 숫자와 경험은 원고에 써도 된다 */
  notes: string[];
}

const WORK_FILE = 'work.json';
/** 지금까지 쓴 편 수. 첫 단락·제목 유형을 차례로 바꾸는 데 쓴다 */
const TURN_FILE = path.join(BLOG_DIR, '_turn.json');

const render = (w: Work) => renderDraft(w.draft, w.style.quotes);

/** 새 폴더를 만들어 저장하고 폴더 이름을 돌려준다. 이미 저장한 글과도 이름이 겹치지 않게 한다 */
export function createWork(w: Work): string {
  const base = `${w.today}-${w.plan.slug}`;
  let name = base;
  const taken = (n: string) =>
    [BLOG_DIR, DONE_DIR].some((d) => fs.existsSync(path.join(d, n)));
  for (let n = 2; taken(name); n++) name = `${base}-${n}`;
  fs.mkdirSync(path.join(BLOG_DIR, name), { recursive: true });
  saveWork(name, w);
  return name;
}

export function saveWork(name: string, w: Work): void {
  const dir = path.join(BLOG_DIR, name);
  setAsideImages(dir);
  fs.writeFileSync(path.join(dir, 'post.md'), render(w), 'utf8');
  fs.writeFileSync(path.join(dir, WORK_FILE), JSON.stringify(w, null, 1));
}

/** 임시저장까지 끝난 글(_done)의 근거도 볼 수 있다. 봇이 쓴 글이 아니면 null */
export function loadWork(name: string): Work | null {
  if (name !== path.basename(name)) return null;
  for (const dir of [BLOG_DIR, DONE_DIR]) {
    const file = path.join(dir, name, WORK_FILE);
    if (!fs.existsSync(file)) continue;
    const saved = parseJsonLoose(fs.readFileSync(file, 'utf8'));
    // 이 파일은 봇만 쓴다. 큰 덩어리가 있는지만 본다
    if (
      isRecord(saved) &&
      isRecord(saved.plan) &&
      isRecord(saved.research) &&
      isRecord(saved.draft)
    )
      return saved as unknown as Work;
  }
  return null;
}

/** post.md 를 사람이 고쳤으면 true. 봇이 다시 쓰면 그 내용이 사라진다 */
export function editedByHand(name: string, w: Work): boolean {
  const file = path.join(BLOG_DIR, name, 'post.md');
  const now = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return now.trim() !== render(w).trim();
}

/** 네이버에 임시저장하고 _done 으로 옮긴 글인가 */
export const isSaved = (name: string) =>
  !fs.existsSync(path.join(BLOG_DIR, name)) &&
  fs.existsSync(path.join(DONE_DIR, name));

/** 게시판 글 하나와 원고 폴더의 연결. name 이 없으면 아직 원고가 안 나왔다 */
export interface PostRecord {
  topic: string;
  name?: string;
}
const recordFile = (id: string) =>
  path.join(BLOG_DIR, '_posts', `${id.replace(/[^\w-]/g, '_')}.json`);

export function savePostRecord(id: string, r: PostRecord): void {
  const file = recordFile(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(r));
}

export function loadPostRecord(id: string): PostRecord | null {
  const file = recordFile(id);
  if (!fs.existsSync(file)) return null;
  const r = parseJsonLoose(fs.readFileSync(file, 'utf8'));
  if (!isRecord(r)) return null;
  return { topic: toText(r.topic), name: toText(r.name) || undefined };
}

export function nextTurn(): number {
  let turn = 0;
  try {
    turn = Number(parseJsonLoose(fs.readFileSync(TURN_FILE, 'utf8'))) || 0;
  } catch {
    // 첫 글이거나 파일이 깨졌으면 처음부터
  }
  fs.mkdirSync(BLOG_DIR, { recursive: true });
  fs.writeFileSync(TURN_FILE, String(turn + 1));
  return turn;
}
