import {
  diffItems,
  validateEditedItem,
  EditableItem,
} from './reflection-edit.prompt';

const base: EditableItem = {
  title: 'A',
  category: 'learned',
  tags: ['x'],
  text: 'T',
  situation: '',
  action: '',
};

describe('reflection-edit', () => {
  it('바뀐 칸만 diff', () => {
    const d = diffItems(base, { ...base, category: 'problem', action: '복습' });
    expect(d).toHaveLength(2);
    expect(d[0]).toContain('분류');
    expect(diffItems(base, { ...base })).toEqual([]);
  });
  it('검증: 잘못된 분류·빈 내용 거절', () => {
    expect(() => validateEditedItem({ ...base, category: 'nope' })).toThrow();
    expect(() => validateEditedItem({ ...base, text: ' ' })).toThrow();
    expect(validateEditedItem({ ...base, tags: ['a', 3, ' '] }).tags).toEqual([
      'a',
    ]);
  });
});
