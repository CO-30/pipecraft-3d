import { describe, expect, it } from 'vitest';
import { fitColumn } from './planFloors';
import { STANDARD_PROFILE } from '../model/municipality';
import { addFloor, addWall, emptyBuilding } from '../model/building';
import { addPolyline, emptyNetwork } from '../model/network';
import type { Doc } from '../model/doc';
import { renderWaterPlanSheet } from './waterPlanSheet';
import { findTextOutside, findTextOverlaps } from './labelLayout';
import type { Op, Sheet } from './sheet';

const box = (w: number, h: number) => ({ minX: 0, minY: 0, maxX: w, maxY: h });
const area = { x1: 12, y1: 12, x2: 408, y2: 285 };
const line = (w: number, h: number) => [[{ x: 0, y: 0 }, { x: w, y: h }]];

describe('階を縦に並べる（fitColumn）', () => {
  it('1 階のすぐ下に 2 階。同じ x は同じ横位置', () => {
    const at = fitColumn([box(10000, 8000), { ...box(9000, 7000), minX: 1000 }], 100, area, [], 6, [line(10000, 8000), line(9000, 7000)])!;
    expect(at[1].y - at[0].y).toBeCloseTo(80 + 6);
    expect(at[1].x - at[0].x).toBeCloseTo(10);
  });
  it('枠に収まらない縮尺は null', () => {
    expect(fitColumn([box(10000, 20000), box(10000, 20000)], 100, area, [], 6, [[], []])).toBeNull();
  });
  it('題名・凡例などの枠に線が重ならない左右の位置を選ぶ。選べなければ null', () => {
    const boxes = [box(10000, 12000), box(10000, 12000)], shapes = [line(10000, 12000), line(10000, 12000)];
    const right = { x1: 200, y1: 12, x2: 408, y2: 285 };
    const at = fitColumn(boxes, 100, area, [right], 6, shapes)!;
    expect(at[0].x + 100).toBeLessThanOrEqual(200);
    expect(fitColumn(boxes, 100, area, [{ x1: 12, y1: 12, x2: 408, y2: 285 }], 6, shapes)).toBeNull();
  });
});

describe('給水平面図の階の並び（自動・上下・左右）', () => {
  const house = (w: number, h: number): Doc => {
    let b = addFloor(emptyBuilding(), { height: 3000 }).b;
    b = addFloor(b, { height: 2800 }).b;
    for (const f of b.floors) {
      const p = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
      for (let k = 0; k < 4; k++) b = addWall(b, f.id, p[k], p[(k + 1) % 4], { kind: 'exterior' }).b;
    }
    const z2 = b.floors[1].elevation + 500;
    return { building: b, network: addPolyline(emptyNetwork(), [{ x: 1000, y: 1000, z: -300 }, { x: 3000, y: 1000, z: -300 }, { x: 3000, y: 1000, z: z2 }, { x: 3000, y: 3000, z: z2 }], { system: 'water', diameter: 13, material: 'PB' }).net, fixtures: {}, site: { designGL: 0 } };
  };
  const meta = { siteName: 'テスト工事', date: new Date(2026, 11, 1) };
  type T = Extract<Op, { t: 'text' }>;
  /** 階の名前（図の下、大きさ 3.2） */
  const name = (sh: Sheet, s: string) => sh.ops.find((o): o is T => o.t === 'text' && o.s === s && o.size === 3.2)!;
  const draw = (doc: Doc, floors?: 'column' | 'row') => renderWaterPlanSheet(doc, STANDARD_PROFILE, { ...meta, floors })!;
  const isColumn = (sh: Sheet) => name(sh, '2階').y - name(sh, '1階').y > 20 && Math.abs(name(sh, '2階').x - name(sh, '1階').x) < 20;
  const isRow = (sh: Sheet) => name(sh, '1階').x - name(sh, '2階').x > 20;

  it('指定が無ければ上下、「左右」を選ぶと 2 階が左・1 階が右', () => {
    const doc = house(9000, 7000);
    expect(isColumn(draw(doc))).toBe(true);
    expect(isColumn(draw(doc, 'column'))).toBe(true);
    expect(isRow(draw(doc, 'row'))).toBe(true);
    for (const f of [undefined, 'column', 'row'] as const) {
      expect(findTextOverlaps(draw(doc, f))).toEqual([]);
      expect(findTextOutside(draw(doc, f)).filter((s) => !s.startsWith('本図は'))).toEqual([]);
    }
  });

  it('奥行きの深い建物は、自動なら大きく描ける左右にする。「上下」を選べば上下のまま', () => {
    const doc = house(9000, 24000);
    expect(isRow(draw(doc))).toBe(true);
    expect(isColumn(draw(doc, 'column'))).toBe(true);
  });
});
