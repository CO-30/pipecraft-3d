import { describe, expect, test } from 'vitest';
import type { Doc } from './doc';
import { buildSupplyTree, type SupplyTree } from './hydraulics/supplyTree';
import { calcSupply } from './hydraulics/calc';
import { resolveSupplyRules } from './hydraulics/supplyRules';
import { isPB } from './materials';
import { routeSupplies, supplyBends, UNDERFLOOR_Z } from './supplyRoute';
import { supplyHouse } from './testSupplyHouse';
import { dropFixturePipes } from './dropPipes';
import { placeFixture, moveFixture, portNodes } from './fixtures';
import { segmentsAt } from './network';
import { addPolyline } from './network';
import { createBuildingFromDims, deleteWall } from './building';

/** 床下（z = −300）の水平な給水・給湯管どうしが、40mm 未満の離れで平行に重なって走っている組（10mm を超えて重なるもの） */
function overlaps(doc: Doc): string[] {
  const net = doc.network, out: string[] = [];
  const segs = Object.values(net.segments).filter((s) => (s.system === 'water' || s.system === 'hotWater') && net.nodes[s.a].pos.z === UNDERFLOOR_Z && net.nodes[s.b].pos.z === UNDERFLOOR_Z);
  const axis = (s: (typeof segs)[0]) => { const a = net.nodes[s.a].pos, b = net.nodes[s.b].pos; return Math.abs(a.y - b.y) < 60 ? 'h' : Math.abs(a.x - b.x) < 60 ? 'v' : null; };
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const A = segs[i], B = segs[j], ax = axis(A);
    if (!ax || ax !== axis(B)) continue;
    const [a0, a1, b0, b1] = [net.nodes[A.a].pos, net.nodes[A.b].pos, net.nodes[B.a].pos, net.nodes[B.b].pos];
    const off = ax === 'h' ? Math.abs((a0.y + a1.y) / 2 - (b0.y + b1.y) / 2) : Math.abs((a0.x + a1.x) / 2 - (b0.x + b1.x) / 2);
    const [p0, p1, q0, q1] = ax === 'h' ? [a0.x, a1.x, b0.x, b1.x] : [a0.y, a1.y, b0.y, b1.y];
    const ov = Math.min(Math.max(p0, p1), Math.max(q0, q1)) - Math.max(Math.min(p0, p1), Math.min(q0, q1));
    if (off < 40 && ov > 10) out.push(`${A.id}/${B.id}`);
  }
  return out;
}

const tree = (doc: Doc): SupplyTree => {
  const t = buildSupplyTree(doc);
  if ('error' in t) throw new Error(t.error);
  return t;
};
/** from の点から hotWater の区間だけをたどって着く器具 */
const hotReach = (doc: Doc, fromNodeId: string): Set<string> => {
  const seen = new Set([fromNodeId]), stack = [fromNodeId], out = new Set<string>();
  const nodes = Object.values(doc.network.nodes);
  while (stack.length) {
    const id = stack.pop()!;
    const n = doc.network.nodes[id];
    if (n.fixtureId && id !== fromNodeId) {
      const fx = doc.fixtures[n.fixtureId];
      if (fx.type !== 'hotWaterHeader') { out.add(fx.id); continue; }
      for (const p of nodes) if (p.fixtureId === fx.id && !seen.has(p.id)) { seen.add(p.id); stack.push(p.id); }
    }
    for (const s of Object.values(doc.network.segments)) {
      if (s.system !== 'hotWater' || (s.a !== id && s.b !== id)) continue;
      const o = s.a === id ? s.b : s.a;
      if (!seen.has(o)) { seen.add(o); stack.push(o); }
    }
  }
  return out;
};

describe('給水・給湯を床下でつなぐ（案）', () => {
  const h = supplyHouse();
  const r = routeSupplies(h.doc);

  test('給水: メーターから 4 栓（キッチン・洗面台・トイレ・給湯器）', () => {
    expect(r.error).toBeUndefined();
    const t = tree(r.doc);
    expect(t.outlets.map((o) => o.fixtureId).sort()).toEqual([h.ids.kitchen, h.ids.washbasin, h.ids.toilet, h.ids.heater].sort());
    expect(r.connected).toEqual({ water: 4, hot: 2 });
    const c = calcSupply(r.doc, resolveSupplyRules({}), { flows: {} });
    expect('error' in c).toBe(false);
  });
  test('給湯: 給湯器の出口からキッチン・洗面台の給湯口へ', () => {
    const out = Object.values(r.doc.network.nodes).find((n) => n.fixtureId === h.ids.heater && n.portId === 'out')!;
    expect([...hotReach(r.doc, out.id)].sort()).toEqual([h.ids.kitchen, h.ids.washbasin].sort());
  });
  test('給湯器から給湯ヘッダーまでは、3 口までなら PB16（受理図「PB16×9.4」・給湯ヘッダー3P）。器具への枝は 13', () => {
    const net = r.doc.network;
    const inPort = Object.values(net.nodes).find((n) => n.portId === 'in' && n.fixtureId && r.doc.fixtures[n.fixtureId].type === 'hotWaterHeader')!;
    expect(segmentsAt(net, inPort.id).map((s) => s.diameter)).toEqual([16]);
    expect(Object.values(net.segments).filter((s) => s.system === 'hotWater' && s.diameter === 20).every((s) => s.material === 'ベンリカン')).toBe(true);
  });
  test('ヘッダーは床下（設置面 −400）に給水・給湯 1 台ずつ', () => {
    const hs = Object.values(r.doc.fixtures).filter((f) => f.type === 'waterHeader' || f.type === 'hotWaterHeader');
    expect(hs.map((f) => f.type).sort()).toEqual(['hotWaterHeader', 'waterHeader']);
    expect(hs.every((f) => f.params?.mountZ === -400)).toBe(true);
    expect(r.headers).toBe(2);
  });
  test('基本的にまっすぐ: ヘッダーから器具への枝は 2 回まで、引込からヘッダーまでは 1 回までしか曲がらない（2026-12-24 ユーザー）', () => {
    expect(supplyBends(r.doc)).toBeLessThanOrEqual(8); // 前は 15
    const net = r.doc.network, zU = UNDERFLOOR_Z;
    for (const f of Object.values(r.doc.fixtures).filter((x) => x.type === 'waterHeader' || x.type === 'hotWaterHeader')) for (const port of portNodes(net, f.id)) {
      let seg = segmentsAt(net, port.id)[0], at = port.id, bends = 0, dir: { x: number; y: number } | null = null;
      while (seg) {
        const o = seg.a === at ? seg.b : seg.a, a = net.nodes[at].pos, b = net.nodes[o].pos, L = Math.hypot(b.x - a.x, b.y - a.y);
        if (L < 1 || Math.abs(a.z - zU) > 1) break;
        const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
        expect(Math.min(Math.abs(d.x), Math.abs(d.y))).toBeLessThan(0.01); // 斜めの管が無い
        if (dir && dir.x * d.x + dir.y * d.y < 0.99) bends++;
        dir = d; at = o;
        const next = segmentsAt(net, o).filter((x) => x.id !== seg!.id);
        seg = next.length === 1 ? next[0] : undefined!;
      }
      expect(bends).toBeLessThanOrEqual(port.portId === 'in' ? 1 : 2);
    }
  });
  test('外周の貫通は 2（床下への給水・給湯の入口。給湯器の入口は外の HI から）。内部の立上りは、曲がって人通口へ回るよりまっすぐ抜ける（1 本につき 1 か所まで）', () => {
    expect(r.crossings).toBeLessThanOrEqual(r.connected.water + r.connected.hot);
    expect(r.sleeves).toBe(2);
  });
  test('床下の給水管はヘッダーまで HIVP（受理図「HI20×6.8」）、器具への枝は PB。地中の管は HIVP', () => {
    const net = r.doc.network;
    const segs = Object.values(net.segments).filter((s) => s.system === 'water');
    const inHouse = (p: { x: number; y: number }) => p.x > 75 && p.x < 7925 && p.y > 75 && p.y < 5925;
    const under = segs.filter((s) => net.nodes[s.a].pos.z === UNDERFLOOR_Z && net.nodes[s.b].pos.z === UNDERFLOOR_Z && inHouse(net.nodes[s.a].pos) && inHouse(net.nodes[s.b].pos));
    expect(under.length).toBeGreaterThan(0);
    expect(under.filter((s) => s.diameter === 13).length).toBeGreaterThan(0);
    expect(under.every((s) => (s.diameter === 13 ? isPB(s.material) : s.material === 'HIVP'))).toBe(true);
    // 地中で基礎貫通スリーブ（KSS）を通る所は PB のまま、基礎の外で HIVP に替える
    const away = (p: { x: number; y: number }) => p.x < -400 || p.x > 8400 || p.y < -400 || p.y > 6400;
    const buried = segs.filter((s) => net.nodes[s.a].pos.z < -611 && net.nodes[s.b].pos.z < -611 && (away(net.nodes[s.a].pos) || away(net.nodes[s.b].pos)));
    expect(buried.length).toBeGreaterThan(0);
    expect(buried.every((s) => s.material === 'HIVP')).toBe(true);
  });
  test('床下の管どうしを平行に重ねない', () => expect(overlaps(r.doc)).toEqual([]));
  test('各器具の給水・給湯と給湯器の入口・出口、ヘッダーの手前に止水栓（口のすぐ先。給湯器はベンリカンの先）。水理計算にも入る', () => {
    const net = r.doc.network;
    const ports = Object.values(net.nodes).filter((n) => n.fixtureId && ['kitchen', 'washbasin', 'toilet'].includes(r.doc.fixtures[n.fixtureId].type) && (n.portId === 'water' || n.portId === 'hot'));
    ports.push(...Object.values(net.nodes).filter((n) => n.fixtureId === h.ids.heater && (n.portId === 'in' || n.portId === 'out')));
    // 外から入ってきた給水・給湯のヘッダーの手前にも必ず止水栓（2026-11-13）
    ports.push(...Object.values(net.nodes).filter((n) => n.fixtureId && ['waterHeader', 'hotWaterHeader'].includes(r.doc.fixtures[n.fixtureId].type) && n.portId === 'in'));
    expect(ports).toHaveLength(9);
    for (const p of ports) {
      const segs = Object.values(net.segments).filter((s) => s.a === p.id || s.b === p.id);
      expect(segs).toHaveLength(1);
      const o = net.nodes[segs[0].a === p.id ? segs[0].b : segs[0].a];
      expect(o.kind).toBe('valve');
    }
    expect(r.valves).toBe(9);
    const c = calcSupply(r.doc, resolveSupplyRules({}), { flows: {} });
    expect('error' in c ? [] : c.rows.filter((x) => x.label.startsWith('バルブ'))).not.toEqual([]);
  });
  test('もう一度押しても増えない', () => {
    const r2 = routeSupplies(r.doc);
    expect(r2.pipes).toBe(0);
    expect(r2.doc).toBe(r.doc);
  });
});

describe('条件を変える', () => {
  test('床下のヘッダーがあればそれを使う', () => {
    const h = supplyHouse({ header: true });
    const r = routeSupplies(h.doc);
    expect(Object.values(r.doc.fixtures).filter((f) => f.type === 'waterHeader')).toHaveLength(1);
    expect(tree(r.doc).outlets).toHaveLength(4);
  });
  test('床下の給水口が 7 つならヘッダー 1 台（受理図: 給水ヘッダー7P）。9 つなら 2 台、全部つながる（外の給湯器は地中の HI から）', () => {
    const one = routeSupplies(supplyHouse({ extraWater: 4 }).doc);
    expect(Object.values(one.doc.fixtures).filter((f) => f.type === 'waterHeader')).toHaveLength(1);
    const h = supplyHouse({ extraWater: 6 });
    const r = routeSupplies(h.doc);
    expect(Object.values(r.doc.fixtures).filter((f) => f.type === 'waterHeader')).toHaveLength(2);
    expect(tree(r.doc).outlets).toHaveLength(10);
  });
  test('先に「器具の真下に配管を落とす」を押していても、その立て管を使ってつなぐ（深さが違えば床下の高さまで足す）', () => {
    const h = supplyHouse();
    const dropped = dropFixturePipes(h.doc, 400).doc;
    const r = routeSupplies(dropped);
    expect(r.connected).toEqual({ water: 4, hot: 2 });
    expect(tree(r.doc).outlets).toHaveLength(4);
  });
  test('給湯器が無ければ給湯は知らせて残し、あとで置いて押すとつながる', () => {
    const h = supplyHouse();
    const noHeater = { ...h.doc, fixtures: Object.fromEntries(Object.entries(h.doc.fixtures).filter(([id]) => id !== h.ids.heater)), network: { ...h.doc.network, nodes: Object.fromEntries(Object.entries(h.doc.network.nodes).filter(([, n]) => n.fixtureId !== h.ids.heater)) } };
    const r1 = routeSupplies(noHeater);
    expect(r1.connected.hot).toBe(0);
    expect(r1.notes.join()).toMatch(/給湯器/);
    const withHeater = placeFixture(r1.doc, h.floorId, 'waterHeater', { x: 2000, y: -300 }).doc;
    const r2 = routeSupplies(withHeater);
    expect(r2.connected.hot).toBe(2);
    expect(overlaps(r2.doc)).toEqual([]);
  });
  test('あとから器具を足して押すと、2 台目のヘッダーも同じ引込から分ける', () => {
    const h = supplyHouse();
    let d = routeSupplies(h.doc).doc;
    for (let i = 0; i < 3; i++) d = placeFixture(d, h.floorId, 'faucet', { x: 2400 + i * 400, y: 2000 }).doc;
    const r = routeSupplies(d);
    expect(r.connected.water).toBe(3);
    expect(tree(r.doc).outlets).toHaveLength(7);
    expect(r.notes.join()).not.toMatch(/入口へ配管をつなげませんでした/);
  });
  test('ヘッダーは内部の立上りの上に置かない', () => {
    const h = supplyHouse();
    const d = moveFixture(h.doc, h.ids.meter!, { x: 4000, y: -1500 });
    const r = routeSupplies(d);
    for (const f of Object.values(r.doc.fixtures).filter((x) => x.type === 'waterHeader' || x.type === 'hotWaterHeader')) expect(Math.abs(f.x - 4000)).toBeGreaterThanOrEqual(210 + 75 + 60);
  });
  test('給湯器を回して置いても、給水と給湯は別の所で基礎を貫通する', () => {
    const h = supplyHouse();
    const d = moveFixture(h.doc, h.ids.heater, { x: 2000, y: -300 }, 90);
    const r = routeSupplies(d);
    expect(r.sleeves).toBe(2);
    expect(overlaps(r.doc)).toEqual([]);
  });
  test('建物の中の給湯器（東の壁ぎわ）でも給湯ヘッダーを置いてつなぐ', () => {
    const h = supplyHouse();
    const d = moveFixture(h.doc, h.ids.heater, { x: 7500, y: 3000 });
    const r = routeSupplies(d);
    expect(r.connected.hot).toBe(2);
  });
  test('メーターの出口にすでに配管があれば引込は足さず、知らせる', () => {
    const h = supplyHouse();
    const out = Object.values(h.doc.network.nodes).find((n) => n.fixtureId === h.ids.meter && n.portId === 'out')!;
    const stub = addPolyline(h.doc.network, [out.pos, { ...out.pos, x: out.pos.x + 300 }], { system: 'water', diameter: 20 }, { startNodeId: out.id }).net;
    const r = routeSupplies({ ...h.doc, network: stub });
    expect(r.notes.join()).toMatch(/すでに配管/);
  });
  test('立上りで囲まれた器具も（貫通して）つなぎ、貫通の数を返す', () => {
    const h = supplyHouse();
    const b = ['a', 'b', 'c', 'd'].reduce((bb, _, i) => {
      const pts = [{ x: 5600, y: 4200 }, { x: 7400, y: 4200 }, { x: 7400, y: 5800 }, { x: 5600, y: 5800 }];
      const m = { id: `box${i}`, kind: 'footing' as const, floorId: h.floorId, a: pts[i], b: pts[(i + 1) % 4], width: 150, z0: -700, z1: -150 };
      return { ...bb, members: { ...(bb.members ?? {}), [m.id]: m } };
    }, h.doc.building);
    const r = routeSupplies({ ...h.doc, building: b });
    expect(r.connected.water).toBe(4);
    expect(r.crossings).toBeGreaterThan(0);
  });
  test('外壁が 1 周つながっていない（立上りも無い）と、建物の中の器具が分からないことを知らせる', () => {
    let b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    b = deleteWall(b, Object.keys(b.walls)[0]);
    let d: Doc = { building: b, network: { nodes: {}, segments: {} }, fixtures: {}, site: { designGL: -611 } };
    d = placeFixture(d, b.floors[0].id, 'waterMeter', { x: -1500, y: 3000 }).doc;
    d = placeFixture(d, b.floors[0].id, 'kitchen', { x: 4000, y: 3000 }).doc;
    const r = routeSupplies(d);
    expect(r.error).toMatch(/建物の中/);
    expect(r.doc).toBe(d);
  });
  test('大きい家（12×9m・器具 15）でも 1.5 秒以内', () => {
    let b = createBuildingFromDims({ width: 12000, depth: 9000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    let d: Doc = { building: b, network: { nodes: {}, segments: {} }, fixtures: {}, site: { designGL: -611 } };
    const f = b.floors[0].id;
    d = placeFixture(d, f, 'waterMeter', { x: -1500, y: 4500 }).doc;
    d = placeFixture(d, f, 'waterHeater', { x: 3000, y: -300 }).doc;
    const types = ['kitchen', 'washbasin', 'toilet', 'shower', 'washer'] as const;
    for (let i = 0; i < 15; i++) d = placeFixture(d, f, types[i % 5], { x: 1500 + (i % 5) * 2000, y: 1500 + Math.floor(i / 5) * 2800 }).doc;
    b = d.building;
    const t0 = performance.now();
    const r = routeSupplies(d);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(r.connected.water).toBeGreaterThan(10);
  });
  test('メーターが無ければ何もしない', () => {
    const h = supplyHouse({ meter: false });
    const r = routeSupplies(h.doc);
    expect(r.error).toMatch(/水道メーター/);
    expect(r.doc).toBe(h.doc);
  });
  test('宜野湾市は地中の管を GL から 600 下に', () => {
    const h = supplyHouse();
    const r = routeSupplies(h.doc, { burial: resolveSupplyRules({ address: '宜野湾市' }).burial.v });
    const zs = Object.values(r.doc.network.nodes).map((n) => n.pos.z);
    expect(Math.min(...zs)).toBe(-611 - 600);
  });
});

describe('ヘッダーを使わず分岐でつなぐ（2026-11-12）', () => {
  const h = supplyHouse();
  const r = routeSupplies(h.doc, { headers: 'avoid' });
  test('ヘッダーを置かずに、給水・給湯の器具がすべてつながる（チーズで分岐）', () => {
    expect(r.error).toBeUndefined();
    expect(r.headers).toBe(0);
    expect(Object.values(r.doc.fixtures).some((f) => f.type === 'waterHeader' || f.type === 'hotWaterHeader')).toBe(false);
    expect(r.needHeader).toEqual({ water: 0, hot: 0 });
    for (const [fid, pid] of [[h.ids.kitchen, 'water'], [h.ids.kitchen, 'hot'], [h.ids.washbasin, 'water'], [h.ids.washbasin, 'hot'], [h.ids.toilet, 'water']] as const) {
      const n = portNodes(r.doc.network, fid).find((x) => x.portId === pid)!;
      expect(segmentsAt(r.doc.network, n.id).length).toBeGreaterThan(0);
    }
    // 分岐の点（3 本が集まる点）がある
    const deg = new Map<string, number>();
    for (const s of Object.values(r.doc.network.segments)) if (s.system === 'water') for (const n of [s.a, s.b]) deg.set(n, (deg.get(n) ?? 0) + 1);
    expect([...deg.values()].some((d) => d === 3)).toBe(true);
  });
  test('2 つ以上の器具へ流れる床下の管は φ20、器具だけへの管は φ13', () => {
    const under = Object.values(r.doc.network.segments).filter((s) => s.system === 'water' && r.doc.network.nodes[s.a].pos.z === UNDERFLOOR_Z && r.doc.network.nodes[s.b].pos.z === UNDERFLOOR_Z);
    expect(under.some((s) => s.diameter === 20)).toBe(true);
    expect(under.some((s) => s.diameter === 13)).toBe(true);
  });
  test('床下の管どうしを平行に重ねない・もう一度押しても増えない', () => {
    expect(overlaps(r.doc)).toEqual([]);
    const again = routeSupplies(r.doc, { headers: 'avoid' });
    expect(again.pipes).toBe(0);
  });
});

describe('分岐で引込が引けないとき（レビューの指摘）', () => {
  test('メーターの出口にもう管があるときは、これまでどおりヘッダーで器具をつなぐ（何もつながらないことにしない）', () => {
    const h = supplyHouse();
    const meterOut = portNodes(h.doc.network, h.ids.meter!).find((n) => n.portId === 'out')!;
    const net = addPolyline(h.doc.network, [meterOut.pos, { ...meterOut.pos, x: meterOut.pos.x - 500 }], { system: 'water', diameter: 20 }, { startNodeId: meterOut.id }).net;
    const r = routeSupplies({ ...h.doc, network: net }, { headers: 'avoid' });
    expect(r.connected.water).toBeGreaterThan(0);
  });
});
