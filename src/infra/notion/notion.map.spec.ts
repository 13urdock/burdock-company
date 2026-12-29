import { buildItemBlocks, parseItemBlocks } from './notion.map';

/** Notion API 가 돌려주는 모양처럼 plain_text 를 채운다 */
const asRead = (blocks: any[]) =>
  blocks.map((b) => ({
    ...b,
    [b.type]: {
      rich_text: b[b.type].rich_text.map((t: any) => ({
        ...t,
        plain_text: t.text.content,
      })),
    },
  }));

describe('parseItemBlocks = buildItemBlocks 의 역함수', () => {
  it('모든 칸', () => {
    const item = {
      category: 'learned',
      text: 'DI 는 싱글턴',
      tags: ['nest', 'di'],
      situation: '모듈 두 곳에서 import',
      action: '문서 정리',
    };
    expect(parseItemBlocks(asRead(buildItemBlocks(item)))).toEqual({
      text: 'DI 는 싱글턴',
      situation: '모듈 두 곳에서 import',
      action: '문서 정리',
    });
  });
  it('빈 칸은 빈 문자열', () => {
    const item = {
      category: 'keep',
      text: '운동함',
      tags: [],
      situation: '',
      action: '',
    };
    expect(parseItemBlocks(asRead(buildItemBlocks(item)))).toEqual({
      text: '운동함',
      situation: '',
      action: '',
    });
  });
});
