import { describe, expect, it } from 'vitest';
import { emptyDoc } from '../state/store';
import { addShaftNotes, isShaftText, readShafts, shaftsOn } from './shaft';

describe('パイプスペース（PS）', () => {
  it('「PS」「P.S」「パイプスペース」を読む。ほかの語の一部は読まない', () => {
    for (const s of ['PS', 'ＰＳ', 'P.S', 'P.S.', 'パイプスペース']) expect(isShaftText(s)).toBe(true);
    for (const s of ['PSI', 'UPS', 'EPS', '階段']) expect(isShaftText(s)).toBe(false);
  });
  it('図面の文字から位置を読み、メモとして置ける。2 回置いても増えない', () => {
    const pts = readShafts([{ x: 3474, y: 6570, s: 'PS' }, { x: 3480, y: 6570, s: 'PS' }, { x: 90000, y: 0, s: 'PS' }], { x0: 0, x1: 10000, y0: 0, y1: 10000 });
    expect(pts).toEqual([{ x: 3474, y: 6570 }]);
    const d0 = emptyDoc(), f = d0.building.floors[0].id;
    const d = addShaftNotes(addShaftNotes(d0, f, pts), f, pts);
    expect(shaftsOn(d, f)).toEqual(pts);
    expect(Object.values(d.notes!)[0].text).toBe('パイプスペース');
  });
});
