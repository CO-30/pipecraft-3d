import { describe, expect, it } from 'vitest';
import { emptyDoc } from '../state/store';
import { createBuildingFromDims } from './building';
import { applySite } from './siteApply';
import { manholeDepth, portNodes } from './fixtures';

describe('配置図の内容を工事に入れる（applySite）', () => {
  it('ます・メーター・立水栓を置き、敷地の高さを入れる。ますの深さはその場所の地面から', () => {
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    const doc0 = { ...emptyDoc(), building: b, site: { designGL: -600 } };
    const r = applySite(doc0, b.floors[0].id, {
      items: [{ type: 'manholeSewage', x: 1000, y: 7000 }, { type: 'publicSewage', x: -2000, y: 7000 }, { type: 'waterMeter', x: -1000, y: -800 }, { type: 'outdoorFaucet', x: 500, y: -500 }],
      levels: [{ x: 1000, y: 7000, gl: -500 }, { x: -2000, y: 7000, gl: -950 }],
    });
    expect(r.placed).toBe(4);
    expect(r.doc.site?.groundPoints).toHaveLength(2);
    const m = Object.values(r.doc.fixtures).find((f) => f.type === 'manholeSewage')!;
    expect(manholeDepth(m, r.doc.building, r.doc.site)).toBe(600);
    expect(portNodes(r.doc.network, m.id)[0].pos.z).toBe(-600 - 500 - 600);
  });
  it('読んだ敷地境界・道路を入れる（図面から読んだ印つき）。前から手で描いた境界があれば上書きしない', () => {
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    const pts = [{ x: -3000, y: -2000 }, { x: 11000, y: -2000 }, { x: 11000, y: 9000 }, { x: -3000, y: 9000 }];
    const boundary = { pts, roads: [{ edge: 2, width: 6070, name: '町道292号' }], areaRead: 154, byText: true, labeledEdges: 4 };
    const r = applySite({ ...emptyDoc(), building: b }, b.floors[0].id, { items: [], levels: [], boundary });
    expect(r.doc.site?.boundary).toEqual(pts);
    expect(r.doc.site?.roads).toEqual([{ edge: 2, width: 6070, name: '町道292号' }]);
    expect(r.doc.site?.boundaryFrom).toBe('drawing');
    expect(r.doc.site?.siteAreaRead).toBe(154);
    const hand = { ...emptyDoc(), building: b, site: { boundary: pts.slice(0, 3), boundaryFrom: 'hand' as const } };
    expect(applySite(hand, b.floors[0].id, { items: [], levels: [], boundary }).doc.site?.boundary).toHaveLength(3);
    // 前に読んだ敷地面積は、新しく読んだ図面に無ければ消す（古い面積と比べない）
    const old = { ...emptyDoc(), building: b, site: { siteAreaRead: 999 } };
    expect(applySite(old, b.floors[0].id, { items: [], levels: [], boundary: { ...boundary, areaRead: undefined } }).doc.site?.siteAreaRead).toBeUndefined();
  });
  it('メーターは入口を道路の側・出口を敷地の中へ向けて置く（引込とメーターがまっすぐ並ぶ）。道路が読めなければこれまでの向き', () => {
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    const pts = [{ x: -3000, y: -2000 }, { x: 11000, y: -2000 }, { x: 11000, y: 9000 }, { x: -3000, y: 9000 }];
    const mid = [{ x: 4000, y: -1500 }, { x: 10500, y: 3000 }, { x: 4000, y: 8500 }, { x: -2500, y: 3000 }];
    const inward = [{ x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 1, y: 0 }];
    for (const edge of [0, 1, 2, 3]) {
      const r = applySite({ ...emptyDoc(), building: b }, b.floors[0].id, { items: [{ type: 'waterMeter', ...mid[edge] }], levels: [], boundary: { pts, roads: [{ edge, width: 6000 }], byText: true, labeledEdges: 4 } });
      const m = Object.values(r.doc.fixtures).find((f) => f.type === 'waterMeter')!;
      const [i, o] = ['in', 'out'].map((id) => portNodes(r.doc.network, m.id).find((n) => n.portId === id)!.pos);
      const L = Math.hypot(o.x - i.x, o.y - i.y);
      expect((o.x - i.x) / L).toBeCloseTo(inward[edge].x, 5);
      expect((o.y - i.y) / L).toBeCloseTo(inward[edge].y, 5);
    }
    const none = applySite({ ...emptyDoc(), building: b }, b.floors[0].id, { items: [{ type: 'waterMeter', x: 4000, y: 8500 }], levels: [] });
    expect(Object.values(none.doc.fixtures)[0].rotation ?? 0).toBe(0);
  });
  it('配置図の真北の向きを入れる。手で入れた方位があれば上書きしない', () => {
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    expect(applySite({ ...emptyDoc(), building: b }, b.floors[0].id, { items: [], levels: [], north: 323 }).doc.site?.north).toBe(323);
    const hand = { ...emptyDoc(), building: b, site: { north: 0 } };
    expect(applySite(hand, b.floors[0].id, { items: [], levels: [], north: 323 }).doc.site?.north).toBe(0);
    expect(applySite({ ...emptyDoc(), building: b }, b.floors[0].id, { items: [], levels: [] }).doc.site?.north).toBeUndefined();
  });
});
