import { describe, expect, it } from 'vitest';
import { addFloor, addWall, createBuildingFromDims } from './building';
import type { Doc } from './doc';
import { emptyNetwork } from './network';
import { upperRiserPath } from './upperRiser';

/** 8000×6000 の 2 階建て（壁厚 150）。1 階に x = 4000 の間仕切り */
function house(): { doc: Doc; f1: string; f2: string } {
  let b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
  const f1 = b.floors[0].id;
  b = addWall(b, f1, { x: 4000, y: 0 }, { x: 4000, y: 6000 }, { thickness: 120, kind: 'interior' }).b;
  const r = addFloor(b, { height: 2900 });
  return { doc: { building: r.b, network: emptyNetwork(), fixtures: {} } as unknown as Doc, f1, f2: r.floorId };
}

describe('上の階の器具の立て管の道（下・横・下）', () => {
  it('その階の床下まで下ろし、1 階のいちばん近い壁の、器具の側の面のすぐ横を通して 1 階の床下まで下ろす', () => {
    const { doc, f2 } = house();
    const p = upperRiserPath(doc, f2, { x: 3300, y: 3000, z: 3100 }, 300, []);
    // 下 → 横 → 下
    expect(p).toHaveLength(4);
    expect(p[1]).toEqual({ x: 3300, y: 3000, z: 2600 });
    // 間仕切り（x = 4000、厚さ 120）の西の面 3940 から 60mm
    expect(p[2].x).toBeCloseTo(3880, 0);
    expect(p[2].y).toBeCloseTo(3000, 0);
    expect(p[2].z).toBe(2600);
    expect(p[3]).toEqual({ ...p[2], z: -300 });
  });
  it('もう壁ぎわにある器具はまっすぐ下ろす', () => {
    const { doc, f2 } = house();
    expect(upperRiserPath(doc, f2, { x: 3860, y: 3000, z: 3100 }, 300, [])).toEqual([{ x: 3860, y: 3000, z: 3100 }, { x: 3860, y: 3000, z: -300 }]);
  });
  it('1 階の外側にある器具（バルコニー）は、いちばん近い外壁の家の内側の面へ', () => {
    const { doc, f2 } = house();
    const p = upperRiserPath(doc, f2, { x: -1200, y: 3000, z: 3100 }, 300, []);
    // 西の外壁（x = 0、厚さ 150）の内側の面 75 から 60mm
    expect(p.at(-2)!.x).toBeCloseTo(135, 0);
    expect(p.at(-1)!.z).toBe(-300);
  });
  it('ほかの立て管と 100mm 以内なら、壁に沿って 120mm ずらす', () => {
    const { doc, f2 } = house();
    const p = upperRiserPath(doc, f2, { x: 3300, y: 3000, z: 3100 }, 300, [{ x: 3880, y: 3000 }]);
    expect(p[2].x).toBeCloseTo(3880, 0);
    expect(Math.abs(p[2].y - 3000)).toBeCloseTo(120, 0);
  });
  it('1 階に壁が無ければまっすぐ', () => {
    const { doc, f2 } = house();
    const bare = { ...doc, building: { ...doc.building, walls: {} } };
    expect(upperRiserPath(bare, f2, { x: 3300, y: 3000, z: 3100 }, 300, [])).toHaveLength(2);
  });
});
