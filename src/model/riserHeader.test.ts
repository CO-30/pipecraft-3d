import { describe, expect, test } from 'vitest';
import { addFloor, emptyBuilding } from './building';
import type { Doc } from './doc';
import { addPolyline, emptyNetwork } from './network';
import { placeFixture, portNodes } from './fixtures';
import { STANDARD_PROFILE } from './municipality';
import { buildRiser, riserNodes } from './riser';

const W = { system: 'water' as const, diameter: 20, material: 'HIVP' };
const PB = { system: 'water' as const, diameter: 13, material: 'PB' };
const HOT = { system: 'hotWater' as const, diameter: 13, material: 'PB' };

/**
 * ヘッダー工法（まとめてつなぐの既定）:
 * メーター → 給水ヘッダー(in) → out1→1F水栓・out2→2F水栓、
 * メーター → 給湯器(in) → 給湯器(out) → 給湯ヘッダー(in) → out1→洗面の給湯。
 * 立面図の木はヘッダー・給湯器を通過して器具まで届かなければならない。
 */
function headerHouse() {
  const b1 = addFloor(emptyBuilding(), { height: 3000 });
  const b2 = addFloor(b1.b, { height: 3000 });
  let doc: Doc = { building: b2.b, network: emptyNetwork(), fixtures: {}, site: { designGL: -300 } };
  const f1 = b1.floorId, f2 = b2.floorId;
  const port = (fid: string, pid: string) => portNodes(doc.network, fid).find((n) => n.portId === pid)!;

  const m = placeFixture(doc, f1, 'waterMeter', { x: 0, y: 0 }); doc = m.doc;
  const hd = placeFixture(doc, f1, 'waterHeader', { x: 2000, y: 0 }); doc = hd.doc;
  const t1 = placeFixture(doc, f1, 'faucet', { x: 4000, y: 0 }); doc = t1.doc;
  const t2 = placeFixture(doc, f2, 'faucet', { x: 4000, y: 1000 }); doc = t2.doc;
  const heater = placeFixture(doc, f1, 'waterHeater', { x: 0, y: 3000 }); doc = heater.doc;
  const hh = placeFixture(doc, f1, 'hotWaterHeader', { x: 2000, y: 3000 }); doc = hh.doc;
  const wb = placeFixture(doc, f1, 'washbasin', { x: 4000, y: 3000 }); doc = wb.doc;

  const link = (a: { id: string; pos: { x: number; y: number; z: number } }, b: { id: string; pos: { x: number; y: number; z: number } }, attrs: typeof W | typeof HOT) => {
    const r = addPolyline(doc.network, [a.pos, b.pos], attrs, { startNodeId: a.id, endNodeId: b.id });
    doc = { ...doc, network: r.net };
  };
  const mOut = port(m.fixtureId!, 'out');
  link(mOut, port(hd.fixtureId!, 'in'), W);
  link(port(hd.fixtureId!, 'out1'), portNodes(doc.network, t1.fixtureId!)[0], PB);
  link(port(hd.fixtureId!, 'out2'), portNodes(doc.network, t2.fixtureId!)[0], PB);
  link(port(m.fixtureId!, 'out'), port(heater.fixtureId!, 'in'), W); // メーター出口から給湯器へも分岐
  link(port(heater.fixtureId!, 'out'), port(hh.fixtureId!, 'in'), HOT);
  link(port(hh.fixtureId!, 'out1'), portNodes(doc.network, wb.fixtureId!).find((n) => n.portId === 'hot')!, HOT);

  return { doc, out: mOut.id, t1: t1.fixtureId!, t2: t2.fixtureId!, wb: wb.fixtureId!, hd: hd.fixtureId!, hh: hh.fixtureId! };
}

describe('給水立面図: ヘッダー・給湯器を通過して器具まで届く', () => {
  test('給水ヘッダーの先の器具（1F・2F）が木に入る', () => {
    const { doc, out, t1, t2 } = headerHouse();
    const m = buildRiser(doc, out, STANDARD_PROFILE, '給水装置 立面図');
    const all = riserNodes(m.root);
    const types = all.filter((n) => n.fixture).map((n) => n.fixture!.type);
    expect(types).toContain('faucet');
    const fixtureIds = new Set(all.map((n) => doc.network.nodes[n.nodeId]?.fixtureId).filter(Boolean));
    expect(fixtureIds.has(t1)).toBe(true);
    expect(fixtureIds.has(t2)).toBe(true);
  });
  test('給湯器 → 給湯ヘッダー → 洗面の給湯も届く。給湯の区間は hotWater', () => {
    const { doc, out, wb } = headerHouse();
    const m = buildRiser(doc, out, STANDARD_PROFILE, '給水装置 立面図');
    const all = riserNodes(m.root);
    const fixtureIds = new Set(all.map((n) => doc.network.nodes[n.nodeId]?.fixtureId).filter(Boolean));
    expect(fixtureIds.has(wb)).toBe(true);
    const walk = (n: ReturnType<typeof riserNodes>[number]): string[] => n.children.flatMap((e) => [e.system, ...walk(e.to)]);
    expect(walk(m.root)).toContain('hotWater');
  });
  test('同じ高さの器具でも枝は out1→out2 の順で安定する', () => {
    const b1 = addFloor(emptyBuilding(), { height: 3000 });
    let doc: Doc = { building: b1.b, network: emptyNetwork(), fixtures: {}, site: { designGL: -300 } };
    const port = (fid: string, pid: string) => portNodes(doc.network, fid).find((n) => n.portId === pid)!;
    const m = placeFixture(doc, b1.floorId, 'waterMeter', { x: 0, y: 0 }); doc = m.doc;
    const hd = placeFixture(doc, b1.floorId, 'waterHeader', { x: 2000, y: 0 }); doc = hd.doc;
    const taps = [1, 2, 3].map((k) => { const t = placeFixture(doc, b1.floorId, 'faucet', { x: 3000 + k * 1000, y: 0 }); doc = t.doc; return t.fixtureId!; });
    const mOut = port(m.fixtureId!, 'out');
    let r = addPolyline(doc.network, [mOut.pos, port(hd.fixtureId!, 'in').pos], W, { startNodeId: mOut.id, endNodeId: port(hd.fixtureId!, 'in').id });
    doc = { ...doc, network: r.net };
    // わざと out3 → out1 → out2 の順でつなぐ（つないだ順に依存しないことを確かめる）
    for (const [k, fid] of [[3, taps[2]], [1, taps[0]], [2, taps[1]]] as const) {
      const a = port(hd.fixtureId!, `out${k}`), b = portNodes(doc.network, fid)[0];
      r = addPolyline(doc.network, [a.pos, b.pos], PB, { startNodeId: a.id, endNodeId: b.id });
      doc = { ...doc, network: r.net };
    }
    const model = buildRiser(doc, mOut.id, STANDARD_PROFILE, '給水装置 立面図');
    const header = riserNodes(model.root).find((n) => doc.network.nodes[n.nodeId]?.fixtureId === hd.fixtureId)!;
    const order = header.children.map((e) => doc.network.nodes[e.to.nodeId].fixtureId);
    expect(order).toEqual(taps); // out1, out2, out3 の順
  });
  test('起点がヘッダーの先の止水栓でも、メーター側（上流）へ逆向きに木が伸びない', () => {
    const { doc, out } = headerHouse();
    // ヘッダーの出口の先（下流側）の点を起点にする
    const header = Object.values(doc.fixtures).find((f) => f.type === 'waterHeader')!;
    const out1 = portNodes(doc.network, header.id).find((n) => n.portId === 'out1')!;
    const m = buildRiser(doc, out1.id, STANDARD_PROFILE, '給水装置 立面図');
    const types = riserNodes(m.root).filter((n) => n.fixture).map((n) => n.fixture!.type);
    expect(types).not.toContain('waterMeter'); // 上流が枝先に出てこない
    expect(out).toBeTruthy();
  });
  test('ヘッダーは1ノードとして現れる（出口ごとに記号が並ばない）', () => {
    const { doc, out, hd } = headerHouse();
    const m = buildRiser(doc, out, STANDARD_PROFILE, '給水装置 立面図');
    const all = riserNodes(m.root);
    const headerNodes = all.filter((n) => doc.network.nodes[n.nodeId]?.fixtureId === hd && n.fixture);
    expect(headerNodes.length).toBe(1);
  });
});
