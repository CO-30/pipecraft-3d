import { describe, expect, test } from 'vitest';
import { underlayDrawOpacity } from './underlay';

/**
 * 「配管だけ」など建物を薄くする表示のとき、下絵（図面PDF）も淡くする。
 * 事務担当の「Jww で不要なものを消して清書する」に 1 タップで近づけるため。
 */
const show = { exteriorWall: 'show', interiorWall: 'show', floor: 'show' } as const;

describe('underlayDrawOpacity', () => {
  test('ふだん（建物=show、「すべて」「建物だけ」）は下絵の濃さそのまま', () => {
    expect(underlayDrawOpacity(0.6, show)).toBe(0.6);
  });
  test('建物を薄くしているとき（配管だけ・設備だけ）は下絵を 1/4 に', () => {
    expect(underlayDrawOpacity(0.6, { ...show, exteriorWall: 'ghost', interiorWall: 'ghost', floor: 'ghost' })).toBeCloseTo(0.15);
  });
  test('建物のどれか 1 つでも薄く・非表示なら淡くする（個別トグルでも同じ見た目の規則）', () => {
    expect(underlayDrawOpacity(0.6, { ...show, interiorWall: 'hide' })).toBeCloseTo(0.15);
  });
  test('建物を消しているときも下絵は淡く残す（位置の手がかり）', () => {
    expect(underlayDrawOpacity(0.8, { ...show, exteriorWall: 'hide', interiorWall: 'hide', floor: 'hide' })).toBeCloseTo(0.2);
  });
});
