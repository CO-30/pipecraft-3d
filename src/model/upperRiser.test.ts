import { describe, expect, it } from 'vitest';
import { addFloor, addWall, createBuildingFromDims, wallsOnFloor } from './building';
import type { Doc } from './doc';
import { emptyNetwork } from './network';
import { addShaftNotes } from './shaft';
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

describe('上の階の立て管の道（レビューの指摘）', () => {
  it('外壁が 1 周つながっていない（東の外壁が無い）ときは、外壁の内外を数えず建物の中心の側の面へ', () => {
    const { doc, f1, f2 } = house();
    const b = doc.building;
    const east = wallsOnFloor(b, f1).find((w) => w.kind === 'exterior' && b.corners[w.a].x === 8000 && b.corners[w.b].x === 8000)!;
    const { [east.id]: _gone, ...walls } = b.walls;
    const p = upperRiserPath({ ...doc, building: { ...b, walls } }, f2, { x: -1200, y: 3000, z: 3100 }, 300, []);
    expect(p.at(-1)!.x).toBeCloseTo(135, 0);
  });
  it('いちばん近い壁の場所がほかの立て管で埋まっていれば、次に近い壁へ（部屋の中をまっすぐ下ろさない）', () => {
    const { doc, f2 } = house();
    const taken = Array.from({ length: 13 }, (_, i) => ({ x: 3880, y: 3000 + (i - 6) * 120 }));
    const p = upperRiserPath(doc, f2, { x: 3300, y: 3000, z: 3100 }, 300, taken);
    expect(p).toHaveLength(4);
    expect(p.at(-1)!.x).toBeCloseTo(3300, 0);
    expect([135, 5865].some((y) => Math.abs(p.at(-1)!.y - y) < 1)).toBe(true);
  });
  it('排水は横の管に勾配（slope）を付けて下げる', () => {
    const { doc, f2 } = house();
    const p = upperRiserPath(doc, f2, { x: 3300, y: 3000, z: 3100 }, 300, [], { slope: 0.02 });
    expect(p[1].z).toBe(2600);
    expect(p[2].z).toBeCloseTo(2600 - 580 * 0.02, 1);
    expect(p[3].z).toBe(-300);
  });
});

describe('1 階のパイプスペース（PS）があれば、立て管をそこへ集める（2026-12-23 受理された実物）', () => {
  // PS は北西の角の小部屋（x 0〜700、y 5300〜6000）
  const ps = { x: 350, y: 5650 };
  const withPs = () => { const h = house(); return { ...h, doc: addShaftNotes(h.doc, h.f1, [ps]) }; };
  it('近い壁ではなく、PS を通して下ろす', () => {
    const { doc, f2 } = withPs();
    const p = upperRiserPath(doc, f2, { x: 3300, y: 5000, z: 3100 }, 300, []);
    expect(p).toHaveLength(4);
    expect(p[2]).toEqual({ ...ps, z: 2600 });
    expect(p[3]).toEqual({ ...ps, z: -300 });
  });
  it('2 本目からは PS の中で 120mm ずつ離し、壁に当たらない', () => {
    const { doc, f2 } = withPs();
    const taken: { x: number; y: number }[] = [];
    for (let i = 0; i < 6; i++) {
      const e = upperRiserPath(doc, f2, { x: 3300, y: 5000, z: 3100 }, 300, taken).at(-1)!;
      for (const q of taken) expect(Math.hypot(q.x - e.x, q.y - e.y)).toBeGreaterThanOrEqual(119);
      expect(Math.hypot(e.x - ps.x, e.y - ps.y)).toBeLessThan(400);
      expect(e.x).toBeGreaterThan(75 + 50);
      expect(e.y).toBeLessThan(6000 - 75 - 50);
      taken.push({ x: e.x, y: e.y });
    }
  });
  it('PS の中の 3 本目までは、縦にも横にも並べない（床下からまっすぐ来た管が、手前の立て管にぶつからない）', () => {
    const { doc, f2 } = withPs();
    const taken: { x: number; y: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const e = upperRiserPath(doc, f2, { x: 3300, y: 5000, z: 3100 }, 300, taken).at(-1)!;
      for (const q of taken) { expect(Math.abs(q.x - e.x)).toBeGreaterThanOrEqual(100); expect(Math.abs(q.y - e.y)).toBeGreaterThanOrEqual(100); }
      taken.push({ x: e.x, y: e.y });
    }
  });
  it('PS が遠い（4.5m 超）器具は、これまでどおり近い壁ぎわへ', () => {
    const { doc, f2 } = withPs();
    expect(upperRiserPath(doc, f2, { x: 7000, y: 1000, z: 3100 }, 300, []).at(-1)!.x).not.toBeCloseTo(ps.x, 0);
  });
});
