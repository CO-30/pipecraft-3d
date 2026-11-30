import { describe, expect, it } from 'vitest';
import { hitSite, insertVertex, moveVertex, rectAroundBuilding, removeVertex, roadLines, setBoundary, setRoad, siteArea } from './site';
import { addFloor, addWall, emptyBuilding } from './building';
import type { SiteSettings } from './doc';

const sq: { x: number; y: number }[] = [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 8000 }, { x: 0, y: 8000 }];
const base = (): SiteSettings => ({ boundary: sq.map((p) => ({ ...p })), roads: [{ edge: 1, width: 5000, name: '町道292号' }], boundaryFrom: 'drawing' });

describe('敷地境界の編集（純関数）', () => {
  it('面積（㎡ ではなく mm²）。向きによらず正', () => {
    expect(siteArea(sq)).toBe(80_000_000);
    expect(siteArea([...sq].reverse())).toBe(80_000_000);
  });

  it('setBoundary: 3 点未満・自己交差は文字（理由）を返し、手で描いたら boundaryFrom は hand', () => {
    expect(typeof setBoundary({}, sq.slice(0, 2))).toBe('string');
    expect(typeof setBoundary({}, [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }, { x: 0, y: 10 }])).toBe('string');
    const s = setBoundary({ designGL: -500 }, sq) as SiteSettings;
    expect(s.boundary).toHaveLength(4);
    expect(s.boundaryFrom).toBe('hand');
    expect(s.designGL).toBe(-500);
    // 消すと道路も消える
    const c = setBoundary(base(), null) as SiteSettings;
    expect(c.boundary).toBeUndefined();
    expect(c.roads).toBeUndefined();
  });

  it('moveVertex: 点を動かす。ねじれる動かし方は拒む（理由を返す）。動かしたら hand', () => {
    const s = moveVertex(base(), 2, { x: 12000, y: 9000 }) as SiteSettings;
    expect(s.boundary![2]).toEqual({ x: 12000, y: 9000 });
    expect(s.boundaryFrom).toBe('hand');
    expect(s.roads).toEqual(base().roads);
    expect(typeof moveVertex(base(), 2, { x: -3000, y: 4000 })).toBe('string');
  });

  it('insertVertex: 辺の途中に点を足すと、その辺の道路は 2 本の辺の両方に付き、後ろの辺の番号は 1 つずれる', () => {
    const s0: SiteSettings = { ...base(), roads: [{ edge: 1, width: 5000 }, { edge: 2, width: 4000 }] };
    const s = insertVertex(s0, 1) as SiteSettings;
    expect(s.boundary).toHaveLength(5);
    expect(s.boundary![2]).toEqual({ x: 10000, y: 4000 });
    expect(s.roads).toEqual([{ edge: 1, width: 5000 }, { edge: 2, width: 5000 }, { edge: 3, width: 4000 }]);
  });

  it('removeVertex: 点を消すと前後の辺が 1 本になり、どちらかが道路ならその辺が道路。後ろの番号は 1 つ戻る。三角形からは消せない', () => {
    const five: SiteSettings = { boundary: [...sq.slice(0, 2), { x: 10000, y: 4000 }, ...sq.slice(2)], roads: [{ edge: 2, width: 5000 }, { edge: 4, width: 3000 }] };
    const s = removeVertex(five, 2) as SiteSettings;
    expect(s.boundary).toHaveLength(4);
    expect(s.roads).toEqual([{ edge: 1, width: 5000 }, { edge: 3, width: 3000 }]);
    // 0 番の点を消す: 最後の辺と 0 番の辺が 1 本（新しい最後の辺）になる
    const s0 = removeVertex({ boundary: five.boundary, roads: [{ edge: 0, width: 4000 }, { edge: 2, width: 5000 }] }, 0) as SiteSettings;
    expect(s0.boundary![0]).toEqual({ x: 10000, y: 0 });
    expect(s0.roads).toEqual([{ edge: 3, width: 4000 }, { edge: 1, width: 5000 }]);
    // 三角形からは消せない（4 点 → 3 点は消せる）
    expect((removeVertex(base(), 0) as SiteSettings).boundary).toHaveLength(3);
    expect(typeof removeVertex({ boundary: sq.slice(0, 3) }, 0)).toBe('string');
  });

  it('setRoad: 辺を道路にする・幅員と名前を直す・道路でなくする', () => {
    const a = setRoad({ boundary: sq }, 0, {}) as SiteSettings;
    expect(a.roads).toEqual([{ edge: 0 }]);
    const b = setRoad(a, 0, { width: 4500, name: '市道' });
    expect(b.roads).toEqual([{ edge: 0, width: 4500, name: '市道' }]);
    const c = setRoad(b, 0, { width: undefined });
    expect(c.roads).toEqual([{ edge: 0, name: '市道' }]);
    expect(setRoad(b, 0, null).roads).toEqual([]);
    // 道路を手で直したら、読み込み直しで上書きしない印（hand）
    expect(setRoad(base(), 1, { width: 4000 }).boundaryFrom).toBe('hand');
  });

  it('roadLines: 道路は敷地の外向きに。中心線は幅員の半分、向こう側は幅員の所。幅員が無ければ中心線・向こう側は無い', () => {
    for (const pts of [sq, [...sq].reverse()]) {
      // どちらも 1 番の辺が x=10000（逆回りでも外向き）
      const r = roadLines(pts, { edge: 1, width: 5000 })!;
      expect(r.out.x).toBeCloseTo(1);
      expect(r.center![0].x).toBeCloseTo(12500);
      expect(r.far![1].x).toBeCloseTo(15000);
    }
    const n = roadLines(sq, { edge: 1 })!;
    expect(n.center).toBeUndefined();
    expect(n.far).toBeUndefined();
    expect(roadLines(sq, { edge: 9 })).toBeNull();
  });

  it('rectAroundBuilding: いちばん下の階の壁のまわりに離れをとった四角（壁が無ければ null）', () => {
    let b = addFloor(emptyBuilding()).b;
    expect(rectAroundBuilding(b)).toBeNull();
    b = addWall(b, b.floors[0].id, { x: 0, y: 0 }, { x: 6000, y: 0 }).b;
    b = addWall(b, b.floors[0].id, { x: 6000, y: 0 }, { x: 6000, y: 4000 }).b;
    expect(rectAroundBuilding(b, 1000)).toEqual([{ x: -1000, y: -1000 }, { x: 7000, y: -1000 }, { x: 7000, y: 5000 }, { x: -1000, y: 5000 }]);
  });
  it('hitSite: 点を辺より優先し、どちらも遠ければ null', () => {
    expect(hitSite(sq, { x: 10050, y: 7900 }, 200)).toEqual({ kind: 'vertex', i: 2 });
    expect(hitSite(sq, { x: 10100, y: 4000 }, 200)).toEqual({ kind: 'edge', i: 1 });
    expect(hitSite(sq, { x: 5000, y: 4000 }, 200)).toBeNull();
    expect(hitSite(undefined, { x: 0, y: 0 }, 200)).toBeNull();
  });
});
