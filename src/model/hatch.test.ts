import { describe, expect, it } from 'vitest';
import { addHatchNotes, hatchesOn, isHatchText, readHatches } from './hatch';
import { emptyDoc } from '../state/store';

describe('床下点検口', () => {
  it('「床下点検口」「床下収納」「点検口」を読む。「天井点検口」は読まない', () => {
    expect(isHatchText('床下点検口')).toBe(true);
    expect(isHatchText('床下 収納')).toBe(true);
    expect(isHatchText('点検口')).toBe(true);
    expect(isHatchText('天井点検口')).toBe(false);
    expect(isHatchText('浴室')).toBe(false);
  });
  it('図面の文字から位置を読む（範囲の外・同じ所の重複は除く）', () => {
    const pts = readHatches([{ x: 1000, y: 2000, s: '床下点検口' }, { x: 1300, y: 2100, s: '点検口' }, { x: 90000, y: 0, s: '床下点検口' }, { x: 5000, y: 5000, s: '天井点検口' }], { x0: -5000, x1: 20000, y0: -5000, y1: 20000 });
    expect(pts).toEqual([{ x: 1000, y: 2000 }]);
  });
  it('メモとして置き、その階の点検口として読める。2 回置いても増えない', () => {
    const d0 = emptyDoc();
    const f = d0.building.floors[0].id;
    const d1 = addHatchNotes(addHatchNotes(d0, f, [{ x: 1000, y: 2000 }]), f, [{ x: 1100, y: 2000 }]);
    expect(hatchesOn(d1, f)).toEqual([{ x: 1000, y: 2000 }]);
    expect(Object.values(d1.notes!)[0].text).toBe('床下点検口');
  });
});
