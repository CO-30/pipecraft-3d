import { describe, expect, test } from 'vitest';
import { addFloor, emptyBuilding } from './building';
import type { Doc } from './doc';
import { addPolyline, emptyNetwork } from './network';
import { waterRisers } from './waterRisers';

const v = (x: number, y: number, z: number) => ({ x, y, z });
function house(n: number): Doc {
  let b = emptyBuilding();
  for (let i = 0; i < n; i++) b = addFloor(b, { height: 3000 }).b;
  return { building: b, network: emptyNetwork(), fixtures: {}, site: { designGL: 0 } };
}
const pipe = (doc: Doc, pts: { x: number; y: number; z: number }[], system: 'water' | 'hotWater' | 'sewage' = 'water', material = 'PB', diameter = 13): Doc =>
  ({ ...doc, network: addPolyline(doc.network, pts, { system, diameter, material }).net });

describe('waterRisers: 上下の階へ通る給水・給湯の立て管', () => {
  test('床下から 2 階へ上がる立て管: 下は 1 階・上は 2 階、管種口径 PB13', () => {
    const d0 = house(2), z2 = d0.building.floors[1].elevation + 500;
    const d = pipe(d0, [v(0, 0, -300), v(1000, 0, -300), v(1000, 0, z2), v(2000, 0, z2)]);
    const rs = waterRisers(d);
    expect(rs).toHaveLength(1);
    expect(rs[0].x).toBeCloseTo(1000); expect(rs[0].y).toBeCloseTo(0);
    expect(rs[0].bottom.name).toBe('1階');
    expect(rs[0].top.name).toBe('2階');
    expect(rs[0].floors.map((f) => f.name)).toEqual(['1階', '2階']);
    expect(rs[0].spec).toBe('PB13');
  });
  test('床の点で 2 本に分かれた立て管も 1 本', () => {
    const d0 = house(2), e = d0.building.floors[1].elevation;
    const d = pipe(d0, [v(0, 0, -300), v(0, 0, e), v(0, 0, e + 500)]);
    expect(waterRisers(d)).toHaveLength(1);
  });
  test('同じ階の中だけの立ち上がり（床下→1 階の器具）は数えない・1 階建ても', () => {
    expect(waterRisers(pipe(house(2), [v(0, 0, -300), v(0, 0, 800)]))).toHaveLength(0);
    expect(waterRisers(pipe(house(1), [v(0, 0, -300), v(0, 0, 5000)]))).toHaveLength(0);
  });
  test('3 階まで: 通る階は 1・2・3 階', () => {
    const d0 = house(3), z3 = d0.building.floors[2].elevation + 500;
    const rs = waterRisers(pipe(d0, [v(0, 0, -300), v(0, 0, z3)], 'hotWater', 'HI', 20));
    expect(rs).toHaveLength(1);
    expect(rs[0].floors.map((f) => f.name)).toEqual(['1階', '2階', '3階']);
    expect(rs[0].spec).toBe('HI20');
    expect(rs[0].system).toBe('hotWater');
  });
  test('給水と給湯が別々に上がる → 2 本。排水の縦管は数えない', () => {
    const d0 = house(2), z2 = d0.building.floors[1].elevation + 500;
    let d = pipe(d0, [v(0, 0, -300), v(0, 0, z2)]);
    d = pipe(d, [v(100, 0, -300), v(100, 0, z2)], 'hotWater');
    d = pipe(d, [v(500, 0, z2), v(500, 0, -300)], 'sewage', 'VU', 75);
    expect(waterRisers(d)).toHaveLength(2);
  });
  test('口径は上の端に届く管のうち太い方・既設なら existing', () => {
    const d0 = house(2), z2 = d0.building.floors[1].elevation + 500;
    let d = pipe(d0, [v(0, 0, -300), v(0, 0, z2)], 'water', 'HI', 20);
    const seg = Object.values(d.network.segments)[0];
    d = { ...d, network: { ...d.network, segments: { ...d.network.segments, [seg.id]: { ...seg, existing: true } } } };
    const rs = waterRisers(d);
    expect(rs[0].spec).toBe('HI20');
    expect(rs[0].existing).toBe(true);
  });
});
