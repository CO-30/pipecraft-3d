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
  it('配置図の真北の向きを入れる。手で入れた方位があれば上書きしない', () => {
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    expect(applySite({ ...emptyDoc(), building: b }, b.floors[0].id, { items: [], levels: [], north: 323 }).doc.site?.north).toBe(323);
    const hand = { ...emptyDoc(), building: b, site: { north: 0 } };
    expect(applySite(hand, b.floors[0].id, { items: [], levels: [], north: 323 }).doc.site?.north).toBe(0);
    expect(applySite({ ...emptyDoc(), building: b }, b.floors[0].id, { items: [], levels: [] }).doc.site?.north).toBeUndefined();
  });
});
