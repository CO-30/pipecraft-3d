/** 床下点検口があれば、給水・給湯のヘッダーをその周りに置き、ヘッダーから器具へつなぐ（2026-12-22 ユーザー指定） */
import { describe, expect, it } from 'vitest';
import { FIXTURE_CATALOG } from './fixtures';
import { addHatchNotes } from './hatch';
import { routeSupplies } from './supplyRoute';
import { supplyHouse } from './testSupplyHouse';

const headersOf = (doc: ReturnType<typeof supplyHouse>['doc']) => Object.values(doc.fixtures).filter((f) => f.type === 'waterHeader' || f.type === 'hotWaterHeader');

describe('床下点検口の周りにヘッダー', () => {
  it('点検口が無いときと比べて、ヘッダーが点検口の近く（2m 以内）に来る。器具はヘッダーからつながる', () => {
    const { doc, floorId } = supplyHouse();
    const hatch = { x: 6000, y: 1500 };
    const plain = routeSupplies(doc);
    const withHatch = routeSupplies(addHatchNotes(doc, floorId, [hatch]));
    expect(withHatch.error).toBeUndefined();
    const hs = headersOf(withHatch.doc);
    expect(hs.length).toBeGreaterThan(0);
    for (const h of hs) expect(Math.hypot(h.x - hatch.x, h.y - hatch.y)).toBeLessThan(2000);
    // 点検口が無ければ別の所（引込の近く）だった
    expect(headersOf(plain.doc).some((h) => Math.hypot(h.x - hatch.x, h.y - hatch.y) >= 2000)).toBe(true);
    expect(withHatch.connected.water).toBe(plain.connected.water);
    expect(withHatch.connected.hot).toBe(plain.connected.hot);
    expect(withHatch.notes.some((n) => n.includes('床下点検口'))).toBe(true);
    expect(hs.map((h) => FIXTURE_CATALOG[h.type].label).sort()).toEqual(headersOf(plain.doc).map((h) => FIXTURE_CATALOG[h.type].label).sort());
  });
  it('建物の外の点検口（読み違い）は使わない', () => {
    const { doc, floorId } = supplyHouse();
    const a = routeSupplies(doc), b = routeSupplies(addHatchNotes(doc, floorId, [{ x: 20000, y: 1500 }]));
    expect(headersOf(b.doc).map((h) => [h.x, h.y])).toEqual(headersOf(a.doc).map((h) => [h.x, h.y]));
  });
});
