import { describe, expect, test } from 'vitest';
import { addFloor, emptyBuilding } from './building';
import type { Doc } from './doc';
import { addPolyline, emptyNetwork } from './network';
import { placeFixture, portNodes } from './fixtures';
import { STANDARD_PROFILE } from './municipality';
import { buildIsometric, isoProject } from './isometric';

const v = (x: number, y: number, z = 0) => ({ x, y, z });

/** 階を n 個（高さ 3000）。2 階の床は elevation から */
function house(n: number): { doc: Doc; floorIds: string[] } {
  let b = emptyBuilding();
  const floorIds: string[] = [];
  for (let i = 0; i < n; i++) { const r = addFloor(b, { height: 3000 }); b = r.b; floorIds.push(r.floorId); }
  return { doc: { building: b, network: emptyNetwork(), fixtures: {}, site: { designGL: -300 } }, floorIds };
}
const withPipe = (doc: Doc, pts: { x: number; y: number; z: number }[], system: 'water' | 'hotWater' | 'sewage' = 'water'): Doc =>
  ({ ...doc, network: addPolyline(doc.network, pts, { system, diameter: 13, material: 'PB' }).net });

describe('給水立面図: 上の階の床を管が貫く所（床貫通マーク）', () => {
  test('2 階へ上がる立て管 1 本 → 床の高さに 1 つ', () => {
    const { doc } = house(2);
    const slab = doc.building.floors[1].elevation;
    const d = withPipe(doc, [v(0, 0, -300), v(0, 0, slab + 800)]);
    const iso = buildIsometric(d, 'water', STANDARD_PROFILE, { spread: false });
    expect(iso.slabMarks).toHaveLength(1);
    const p = isoProject(v(0, 0, slab));
    expect(iso.slabMarks![0].x).toBeCloseTo(p.x, 3);
    expect(iso.slabMarks![0].y).toBeCloseTo(p.y, 3);
  });
  test('立て管が床の高さの点で 2 本に分かれていても 1 つ', () => {
    const { doc } = house(2);
    const slab = doc.building.floors[1].elevation;
    const d = withPipe(doc, [v(0, 0, -300), v(0, 0, slab), v(0, 0, slab + 800)]);
    expect(buildIsometric(d, 'water', STANDARD_PROFILE, { spread: false }).slabMarks).toHaveLength(1);
  });
  test('給湯の立て管も数える。3 階建てで 3 階まで上がる管は 2 つ', () => {
    const { doc } = house(3);
    const top = doc.building.floors[2].elevation;
    const d = withPipe(doc, [v(0, 0, -300), v(0, 0, top + 500)], 'hotWater');
    expect(buildIsometric(d, 'water', STANDARD_PROFILE, { spread: false }).slabMarks).toHaveLength(2);
  });
  test('床の高さちょうどを横に走る管・1 階の中だけの管は描かない', () => {
    const { doc } = house(2);
    const slab = doc.building.floors[1].elevation;
    const d = withPipe(withPipe(doc, [v(0, 0, slab), v(3000, 0, slab)]), [v(0, 2000, -300), v(0, 2000, 800)]);
    expect(buildIsometric(d, 'water', STANDARD_PROFILE, { spread: false }).slabMarks ?? []).toHaveLength(0);
  });
  test('1 階建て・排水の図には付けない', () => {
    const one = house(1).doc;
    expect(buildIsometric(withPipe(one, [v(0, 0, -300), v(0, 0, 5000)]), 'water', STANDARD_PROFILE, { spread: false }).slabMarks ?? []).toHaveLength(0);
    const { doc } = house(2);
    const slab = doc.building.floors[1].elevation;
    expect(buildIsometric(withPipe(doc, [v(0, 0, slab + 500), v(0, 0, -300)], 'sewage'), 'drain', STANDARD_PROFILE).slabMarks ?? []).toHaveLength(0);
  });
  test('間隔をならした図（既定）でも、マークは立て管の線の上にある', () => {
    const { doc } = house(2);
    const slab = doc.building.floors[1].elevation;
    const d = withPipe(withPipe(doc, [v(0, 0, -300), v(0, 0, slab + 800)]), [v(0, 0, -300), v(5000, 0, -300)]);
    const iso = buildIsometric(d, 'water', STANDARD_PROFILE);
    const m = iso.slabMarks![0];
    const riser = iso.lines.find((l) => Math.abs(l.x1 - l.x2) < 1e-6)!;
    expect(m.x).toBeCloseTo(riser.x1, 3);
    expect(m.y).toBeGreaterThanOrEqual(Math.min(riser.y1, riser.y2));
    expect(m.y).toBeLessThanOrEqual(Math.max(riser.y1, riser.y2));
  });
});

test('斜めの立て管（間隔をならした図）でも、マークは描いた線の上にある', () => {
  const { doc } = house(2);
  const slab = doc.building.floors[1].elevation;
  // 斜めの管と、z の位置を増やす別の管（ならしの節が斜めの管の途中に入る）
  let d = withPipe(doc, [v(0, 0, -300), v(2000, 1000, slab + 800)]);
  d = withPipe(d, [v(4000, 0, 500), v(4000, 0, 1200)]);
  const iso = buildIsometric(d, 'water', STANDARD_PROFILE);
  const m = iso.slabMarks![0];
  const l = iso.lines.find((q) => Math.abs(q.x1 - q.x2) > 1 && Math.abs(q.y1 - q.y2) > 1 && q.segId)!;
  // 点と線分の距離がほぼ 0
  const dx = l.x2 - l.x1, dy = l.y2 - l.y1, t = ((m.x - l.x1) * dx + (m.y - l.y1) * dy) / (dx * dx + dy * dy);
  expect(t).toBeGreaterThan(0); expect(t).toBeLessThan(1);
  expect(Math.hypot(l.x1 + dx * t - m.x, l.y1 + dy * t - m.y)).toBeLessThan(1e-6);
});

describe('給水立面図: 給湯器の箱（接続口の位置）', () => {
  test('給湯器の点に、図に出ている接続口（給水・給湯）の位置', () => {
    const { doc, floorIds } = house(1);
    const h = placeFixture(doc, floorIds[0], 'waterHeater', { x: 2000, y: 0 });
    let d = h.doc;
    const ports = portNodes(d.network, h.fixtureId!);
    const pin = ports.find((n) => n.portId === 'in')!, pout = ports.find((n) => n.portId === 'out')!;
    d = { ...d, network: addPolyline(d.network, [v(0, 0, pin.pos.z), pin.pos], { system: 'water', diameter: 20, material: 'HI' }, { endNodeId: pin.id }).net };
    d = { ...d, network: addPolyline(d.network, [pout.pos, v(4000, 0, pout.pos.z)], { system: 'hotWater', diameter: 20, material: 'HI' }, { startNodeId: pout.id }).net };
    const iso = buildIsometric(d, 'water', STANDARD_PROFILE, { spread: false });
    const q = iso.points.find((p) => p.type === 'waterHeater')!;
    expect(q.ports).toHaveLength(2);
    const xs = q.ports!.map((p) => p.x).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(isoProject(pin.pos).x, 3);
    expect(xs[1]).toBeCloseTo(isoProject(pout.pos).x, 3);
  });
});
