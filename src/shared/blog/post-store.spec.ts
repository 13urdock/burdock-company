import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { archivePost, imageFile, loadPosts, readPost } from './post-store';

let root: string;
const put = (rel: string, text = 'x') => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const POST =
  '제목:\n글\n\n본문:\n가\n[이미지1]\n검색 키워드: 산\n[이미지2 - 직접]\n';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('post-store', () => {
  it('폴더 밖의 md 는 폴더로 옮기고, _ 폴더와 post.md 없는 폴더는 뺀다', () => {
    put('b.md', POST);
    put('a/post.md', POST);
    put('_done/old/post.md', POST);
    put('_template/post.md', POST);
    put('empty/memo.txt');
    expect(loadPosts(root).map((p) => p.name)).toEqual(['a', 'b']);
    expect(fs.existsSync(path.join(root, 'b.md'))).toBe(false);
  });

  it('같은 이름의 폴더가 있으면 md 를 덮어쓰지 않는다', () => {
    put('a/post.md', POST);
    put('a.md', '새 글');
    loadPosts(root);
    expect(fs.readFileSync(path.join(root, 'a/post.md'), 'utf8')).toBe(POST);
    expect(fs.existsSync(path.join(root, 'a.md'))).toBe(true);
  });

  it('빠진 이미지를 알려준다. 키워드가 없는 자리는 뺀다', () => {
    put('a/post.md', POST);
    const dir = path.join(root, 'a');
    expect(readPost(dir).missing).toEqual(['썸네일', '이미지1']);
    put('a/thumbnail.png');
    put('a/image1.webp'); // 직접 넣은 사진
    expect(readPost(dir).missing).toEqual([]);
  });

  it('깨진 images.json 은 무시하고, 기록이 폴더 밖을 가리켜도 안쪽만 본다', () => {
    put('a/post.md', POST);
    put('a/images.json', '{깨짐');
    expect(readPost(path.join(root, 'a')).missing).toHaveLength(2);
    put('secret.png');
    put('a/images.json', '{"slots":{"1":{"file":"../secret.png"}}}');
    expect(imageFile(path.join(root, 'a'), 1)).toBeUndefined();
  });

  it('제목이 비었거나 이미지 번호가 겹치면 오류', () => {
    put('a/post.md', '제목:\n\n본문:\n[이미지1]\n[이미지1]\n');
    expect(readPost(path.join(root, 'a')).errors).toHaveLength(2);
  });

  it('저장한 글은 _done 으로 옮기고 같은 이름을 덮어쓰지 않는다', () => {
    for (const want of ['a', 'a-2', 'a-3']) {
      put('a/post.md', want);
      const to = archivePost({ name: 'a', dir: path.join(root, 'a') });
      expect(path.relative(root, to)).toBe(path.join('_done', want));
      expect(fs.readFileSync(path.join(to, 'post.md'), 'utf8')).toBe(want);
    }
  });
});
