import { describe, expect, test } from 'vitest';
import { addVentValves, autoConnect, connectYard } from './autoConnect';
import type { Doc } from './doc';
import { analyzeFittings } from './fittings';
import { placeFixture, portNodes } from './fixtures';
import { dropFixturePipes } from './dropPipes';
import { addPolyline, segmentsAt, type Network } from './network';
import { closestPoints } from './clash';
import { supplyHouse } from './testSupplyHouse';
import { routeSupplies } from './supplyRoute';
import { testSite } from './drainSolve/testSite';
import { addFloor, addWall, emptyBuilding, updateFloor, type Building } from './building';
import { emptyDoc } from '../state/store';

/** 点 a から排水・汚水の管だけでたどれる点 */
function drainReach(net: Network, a: string): Set<string> {
  const seen = new Set([a]), st = [a];
  while (st.length) { const n = st.pop()!; for (const s of segmentsAt(net, n)) { if (s.system !== 'sewage' && s.system !== 'drain') continue; for (const m of [s.a, s.b]) if (!seen.has(m)) { seen.add(m); st.push(m); } } }
  return seen;
}
const port = (doc: Doc, fid: string, pid?: string) => portNodes(doc.network, fid).find((n) => !pid || n.portId === pid)!.id;

describe('屋外: マスどうし・公共マスまでつなぐ', () => {
  function yard() {
    const t = testSite(-1200, -4000);
    let doc = t.doc;
    const mh = (x: number, y: number) => { const r = placeFixture(doc, t.floorId, 'manholeSewage', { x, y }); doc = r.doc; return r.fixtureId!; };
    const a = mh(-700, 1000), b = mh(-700, 5000), c = mh(4000, 6700);
    return { doc, pub: t.pub, ids: [a, b, c] };
  }

  test('つながっていない汚水マスを、建物の外を通して公共マスへ（建物をまたぐ所は L 字）', () => {
    const { doc, pub, ids } = yard();
    const r = connectYard(doc);
    expect(r.connected).toBe(3);
    const reach = drainReach(r.doc.network, pub);
    for (const id of ids) expect(reach.has(port(r.doc, id))).toBe(true);
    // 建物（0..8000 × 0..6000）の中を通る管は無い
    for (const s of Object.values(r.doc.network.segments)) {
      for (let k = 0; k <= 10; k++) {
        const p = r.doc.network.nodes[s.a].pos, q = r.doc.network.nodes[s.b].pos;
        const x = p.x + ((q.x - p.x) * k) / 10, y = p.y + ((q.y - p.y) * k) / 10;
        expect(x > -300 && x < 8300 && y > -300 && y < 6300).toBe(false);
      }
    }
    // 何度押しても増えない
    expect(connectYard(r.doc).connected).toBe(0);
  });

  test('公共汚水マスが無ければつながず知らせる。雨水マスはつながない', () => {
    const t = testSite(-1200, -4000);
    const noPub = { ...t.doc, fixtures: {}, network: { nodes: {}, segments: {} } };
    const m = placeFixture(noPub, t.floorId, 'manholeSewage', { x: -700, y: 1000 }).doc;
    expect(connectYard(m).notes.join()).toContain('公共汚水マス');
    const rain = placeFixture(t.doc, t.floorId, 'manholeRain', { x: -700, y: 1000 }).doc;
    expect(connectYard(rain).connected).toBe(0);
  });
});

describe('通気弁', () => {
  test('キッチン・洗面台の排水口の下に通気弁（トイレには付けない）。2 回押しても 1 つずつ。積算では通気弁', () => {
    const h = supplyHouse();
    const pub = placeFixture(h.doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 }).doc;
    const r = autoConnect(pub);
    expect(r.vents).toBe(2);
    const aav = analyzeFittings(r.doc.network, r.doc.fixtures).filter((f) => f.type === 'aav');
    expect(aav).toHaveLength(2);
    expect(addVentValves(r.doc).valves).toBe(0);
    // 排水口から通気弁まで排水・通気の管でつながっている
    const kport = port(r.doc, h.ids.kitchen, 'drain');
    const seen = new Set([kport]), st = [kport];
    while (st.length) { const n = st.pop()!; for (const s of segmentsAt(r.doc.network, n)) for (const m of [s.a, s.b]) if (!seen.has(m)) { seen.add(m); st.push(m); } }
    expect(aav.some((f) => seen.has(f.nodeId))).toBe(true);
  });
});

describe('まとめて自動でつなぐ', () => {
  test('器具・メーター・公共マスを置いた家で 1 回: 汚水・排水は公共マスまで、給水・給湯もつながり、止水栓・通気弁が入る。もう一度押しても増えない', () => {
    const h = supplyHouse();
    const p = placeFixture(h.doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 });
    const r = autoConnect(p.doc);
    const pub = port(r.doc, p.fixtureId!);
    const reach = drainReach(r.doc.network, pub);
    for (const [fid, pid] of [[h.ids.toilet, 'sewage'], [h.ids.kitchen, 'drain'], [h.ids.washbasin, 'drain']] as const) expect(reach.has(port(r.doc, fid, pid))).toBe(true);
    for (const [fid, pid] of [[h.ids.kitchen, 'water'], [h.ids.kitchen, 'hot'], [h.ids.washbasin, 'water'], [h.ids.toilet, 'water']] as const) expect(segmentsAt(r.doc.network, port(r.doc, fid, pid)).length).toBeGreaterThan(0);
    expect(r.valves).toBeGreaterThan(0);
    expect(r.vents).toBe(2);
    expect(r.summary.length).toBeGreaterThan(0);
    const again = autoConnect(r.doc);
    expect(Object.keys(again.doc.network.segments).length).toBe(Object.keys(r.doc.network.segments).length);
  });
});

describe('まとめてつなぐ（レビューの指摘）', () => {
  const withPub = (x: number, y: number) => { const h = supplyHouse(); const p = placeFixture(h.doc, h.floorId, 'publicSewage', { x, y }, 0, { invertZ: -1300 }); return { h, doc: p.doc, pub: p.fixtureId! }; };

  test('公共マスが家の反対側（道路側）にあっても、建物の周りを回ってつなぐ', () => {
    const { h, doc, pub } = withPub(3000, -2500);
    const r = autoConnect(doc);
    const reach = drainReach(r.doc.network, port(r.doc, pub));
    for (const [fid, pid] of [[h.ids.toilet, 'sewage'], [h.ids.kitchen, 'drain'], [h.ids.washbasin, 'drain']] as const) expect(reach.has(port(r.doc, fid, pid))).toBe(true);
    for (const s of Object.values(r.doc.network.segments)) {
      if (s.system !== 'sewage' && s.system !== 'drain') continue;
      const p = r.doc.network.nodes[s.a].pos, q = r.doc.network.nodes[s.b].pos;
      if (p.z > -650 || q.z > -650) continue; // 床下の管は除く（屋外の地中の管だけ見る）
      for (let k = 1; k < 10; k++) {
        const x = p.x + ((q.x - p.x) * k) / 10, y = p.y + ((q.y - p.y) * k) / 10;
        // 前澤 KSA の水平の部分（外の面から 255 = 壁の芯から 180 内）までは基礎の中
        expect(x > 200 && x < 7800 && y > 200 && y < 5800).toBe(false);
      }
    }
  });

  test('公共マスと同じ所に置いたマスでも止まらない（つなげない組は飛ばす）', () => {
    const t = testSite(-1200, -4000);
    const d = placeFixture(t.doc, t.floorId, 'manholeSewage', { x: -4000, y: 3000 }, 0, { invertZ: -1200 }).doc;
    const t0 = Date.now();
    connectYard(d);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  test('外壁が 1 周つながっていなくても、建物の中を通さない', () => {
    const t = testSite(-1200, -4000);
    const walls = { ...t.doc.building.walls };
    delete walls[Object.keys(walls)[1]]; // 東の壁が無い
    let doc: Doc = { ...t.doc, building: { ...t.doc.building, walls } };
    doc = placeFixture(doc, t.floorId, 'manholeSewage', { x: 8800, y: 3000 }).doc;
    const r = connectYard(doc);
    for (const s of Object.values(r.doc.network.segments)) {
      const p = r.doc.network.nodes[s.a].pos, q = r.doc.network.nodes[s.b].pos;
      for (let k = 1; k < 10; k++) {
        const x = p.x + ((q.x - p.x) * k) / 10, y = p.y + ((q.y - p.y) * k) / 10;
        expect(x > 300 && x < 7700 && y > 300 && y < 5700).toBe(false);
      }
    }
  });

  test('雨水の系統（公共雨水マスにつながったマス）は汚水につながない', () => {
    const t = testSite(-1200, -4000);
    let doc = t.doc;
    const rp = placeFixture(doc, t.floorId, 'publicRain', { x: 4000, y: -3000 }, 0, { invertZ: -1200 }); doc = rp.doc;
    const tr = placeFixture(doc, t.floorId, 'manholeTrap', { x: 4000, y: -1000 }); doc = tr.doc;
        doc = { ...doc, network: addPolyline(doc.network, [portNodes(doc.network, tr.fixtureId!)[0].pos, portNodes(doc.network, rp.fixtureId!)[0].pos], { system: 'drain', diameter: 100 }, { startNodeId: portNodes(doc.network, tr.fixtureId!)[0].id, endNodeId: portNodes(doc.network, rp.fixtureId!)[0].id }).net };
    expect(connectYard(doc).connected).toBe(0);
  });

  test('通気弁の管は給水・給湯の管や口に重ならない（50mm 以上離す）', () => {
    const { doc } = withPub(-3000, 1000);
    const r = autoConnect(doc);
    const net = r.doc.network;
        const vents = Object.values(net.segments).filter((s) => s.system === 'vent');
    expect(vents.length).toBeGreaterThan(0);
    for (const v of vents) for (const o of Object.values(net.segments)) {
      if (o.system === 'vent' || o.system === 'drain' || o.system === 'sewage') continue;
      const c = closestPoints(net.nodes[v.a].pos, net.nodes[v.b].pos, net.nodes[o.a].pos, net.nodes[o.b].pos);
      expect(c.dist).toBeGreaterThanOrEqual(50);
    }
  });

  test('外へ出ていない排水には通気弁を付けない（あとで外へ出せなくならないように）', () => {
    const h = supplyHouse();
    const r = addVentValves(dropFixturePipes(h.doc).doc);
    expect(r.valves).toBe(0);
  });

  test('通気弁のチーズは「要確認」にしない', () => {
    const { doc } = withPub(-3000, 1000);
    const r = autoConnect(doc);
    const fits = analyzeFittings(r.doc.network, r.doc.fixtures);
    const teeAtVent = fits.filter((f) => segmentsAt(r.doc.network, f.nodeId).some((s) => s.system === 'vent') && segmentsAt(r.doc.network, f.nodeId).length === 3);
    expect(teeAtVent.length).toBe(2);
    expect(teeAtVent.every((f) => !f.needsConfirm)).toBe(true);
  });
});

describe('公共マスまで必ず届く（2026-11-12）', () => {
  test('コの字の建物のへこみにあるマスでも、建物の周りを回って反対側の公共マスへ（建物の中を通さない）', () => {
    const f = addFloor(emptyBuilding(), { height: 2900 });
    let b: Building = { ...f.b, foundation: { slabTop: -550 } };
    const P = [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 8000 }, { x: 7000, y: 8000 }, { x: 7000, y: 3000 }, { x: 3000, y: 3000 }, { x: 3000, y: 8000 }, { x: 0, y: 8000 }];
    for (let i = 0; i < P.length; i++) b = addWall(b, f.floorId, P[i], P[(i + 1) % P.length], { kind: 'exterior' }).b;
    let doc: Doc = { ...emptyDoc(), building: b, site: { designGL: -600 } };
    const pub = placeFixture(doc, f.floorId, 'publicSewage', { x: 5000, y: -3000 }, 0, { invertZ: -1300 }); doc = pub.doc;
    const mh = placeFixture(doc, f.floorId, 'manholeSewage', { x: 5000, y: 5000 }); doc = mh.doc;
    const r = connectYard(doc);
    expect(r.connected).toBe(1);
    expect(drainReach(r.doc.network, port(r.doc, pub.fixtureId!)).has(port(r.doc, mh.fixtureId!))).toBe(true);
    const inU = (x: number, y: number) => (x > 0 && x < 10000 && y > 0 && y < 3000) || (x > 0 && x < 3000 && y > 0 && y < 8000) || (x > 7000 && x < 10000 && y > 0 && y < 8000);
    for (const sg of Object.values(r.doc.network.segments)) {
      const p = r.doc.network.nodes[sg.a].pos, q = r.doc.network.nodes[sg.b].pos;
      for (let k = 0; k <= 20; k++) expect(inU(p.x + ((q.x - p.x) * k) / 20, p.y + ((q.y - p.y) * k) / 20)).toBe(false);
    }
  });
});

describe('ヘッダー工法が初期設定（2026-11-14 ユーザー指定: 実際の工事に多い、器具ごとに PB を引く形）', () => {
  test('まとめてつなぐは、ヘッダーを床下に置いて器具ごとにつなぐ', () => {
    const h = supplyHouse();
    const p = placeFixture(h.doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 });
    const r = autoConnect(p.doc);
    expect(r.headers).toBeGreaterThan(0);
    expect(Object.values(r.doc.fixtures).some((f) => f.type === 'waterHeader')).toBe(true);
    expect(r.summary.join()).toContain('ヘッダーでつなぎました');
  });
});

describe('ヘッダーを使わない形（headers: avoid を選んだとき。2026-11-12）', () => {
  test('ヘッダーを置かずに枝分かれでつなぎ、聞くことは無い', () => {
    const h = supplyHouse();
    const p = placeFixture(h.doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 });
    const r = autoConnect(p.doc, { headers: 'avoid' });
    expect(r.headers).toBe(0);
    expect(r.questions).toEqual([]);
    expect(r.summary.join()).toContain('ヘッダーは使っていません');
  });
  test('ヘッダーの質問ははじめての人にも分かる言葉で、理由と答えごとの説明がある', async () => {
    const { headerQuestion } = await import('./question');
    expect(headerQuestion({ water: 0, hot: 0 })).toBeNull();
    const q = headerQuestion({ water: 1, hot: 2 })!;
    expect(q.title).toContain('ヘッダー');
    expect(q.why).toContain('給水 1 か所・お湯 2 か所');
    expect(q.options.map((o) => o.value)).toEqual(['use', 'skip']);
    for (const o of q.options) expect(o.hint.length).toBeGreaterThan(5);
  });
  test('質問に「置く」と答えると、ヘッダーでつなぐ（use）で続きを実行する', async () => {
    const { useStore } = await import('../state/store');
    const h = supplyHouse();
    const p = placeFixture(h.doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 });
    useStore.setState({ doc: p.doc, questionDoc: p.doc, question: { id: 'header', title: 't', why: 'w', options: [] } });
    useStore.getState().answerQuestion('use');
    expect(useStore.getState().question).toBeNull();
    expect(Object.values(useStore.getState().doc.fixtures).some((f) => f.type === 'waterHeader')).toBe(true);
  });
  test('質問のあとに図が変わったら（元に戻すなど）、答えても続きを実行しない', async () => {
    const { useStore } = await import('../state/store');
    const h = supplyHouse();
    useStore.setState({ doc: h.doc, questionDoc: supplyHouse().doc, question: { id: 'header', title: 't', why: 'w', options: [] } });
    useStore.getState().answerQuestion('use');
    expect(Object.values(useStore.getState().doc.fixtures).some((f) => f.type === 'waterHeader')).toBe(false);
    expect(useStore.getState().notice).toContain('取り消しました');
  });
});

describe('基礎貫通スリーブの高さに合わせる（レビューの指摘）', () => {
  test('まとめてつなぐで置いたマスは、KSA の高さ H に合う深さにする（積算に高さ違いの要確認が出ない）。土間の貫通を二重に数えない', async () => {
    const { kisoSleeveItems } = await import('./kisoSleeve');
    const { sleeveSchedule } = await import('./sleeves');
    const h = supplyHouse();
    const p = placeFixture(h.doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 });
    const r = autoConnect(p.doc);
    const k = kisoSleeveItems(r.doc);
    expect(k.items.some((i) => i.spec.startsWith('KSA'))).toBe(true);
    expect(k.checks.filter((c) => c.message.includes('KSA'))).toEqual([]);
    const rows = sleeveSchedule(r.doc);
    const outer = rows.filter((x) => x.part === 'footingOuter');
    for (const s of rows.filter((x) => x.part === 'baseSlab')) {
      expect(outer.some((o) => Math.hypot(o.point.x - s.point.x, o.point.y - s.point.y) < 250 && o.system === s.system)).toBe(false);
    }
  });
});

describe('手で置いたヘッダーを使う（2026-11-13 不具合: 1 階に置いたヘッダーを使わず別の所に置いていた）', () => {
  const house = (extraWater = 0) => {
    const h = supplyHouse({ extraWater });
    let doc = placeFixture(h.doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 }).doc;
    // 1 階の図（床の上）で置いたヘッダー。高さは決めていない（mountZ なし）
    const w = placeFixture(doc, h.floorId, 'waterHeader', { x: 6000, y: 3000 }); doc = w.doc;
    const hw = placeFixture(doc, h.floorId, 'hotWaterHeader', { x: 6000, y: 2000 }); doc = hw.doc;
    return { ...h, doc, water: w.fixtureId!, hot: hw.fixtureId! };
  };
  const outsUsed = (doc: Doc, fid: string) => portNodes(doc.network, fid).filter((n) => n.portId?.startsWith('out') && segmentsAt(doc.network, n.id).length > 0).length;

  test('1 階に置いた給水・給湯ヘッダーを同じ場所の床下へ下ろして使い、別のヘッダーは置かない', () => {
    const h = house();
    const r = autoConnect(h.doc);
    const heads = Object.values(r.doc.fixtures).filter((f) => f.type === 'waterHeader' || f.type === 'hotWaterHeader');
    expect(heads.map((f) => f.id).sort()).toEqual([h.water, h.hot].sort());
    expect(r.headers).toBe(0);
    for (const id of [h.water, h.hot]) {
      const f = r.doc.fixtures[id];
      expect(f.params?.mountZ ?? 0).toBeLessThan(0);
      expect([f.x, f.y]).toEqual([h.doc.fixtures[id].x, h.doc.fixtures[id].y]);
      expect(segmentsAt(r.doc.network, port(r.doc, id, 'in')).length).toBeGreaterThan(0);
    }
    expect(outsUsed(r.doc, h.water)).toBe(3); // キッチン・洗面台・トイレ（外の給湯器は地中の HI から）
    expect(outsUsed(r.doc, h.hot)).toBeGreaterThan(0);
    expect(r.questions).toEqual([]);
    expect(r.summary.join()).toContain('床下へ下ろして');
    const again = autoConnect(r.doc);
    expect(Object.keys(again.doc.network.segments).length).toBe(Object.keys(r.doc.network.segments).length);
  });

  test('出口が足りないときに足すヘッダーは、置いたヘッダーのそばに置く（メーターの近くへ勝手に置かない）', () => {
    const h = house(6); // 床下の給水口 9（ヘッダー 1 台は出口 8）
    const r = autoConnect(h.doc);
    const ws = Object.values(r.doc.fixtures).filter((f) => f.type === 'waterHeader');
    expect(ws).toHaveLength(2);
    const added = ws.find((f) => f.id !== h.water)!;
    expect(Math.hypot(added.x - 6000, added.y - 3000)).toBeLessThan(1500);
  });

  test('配管をもうつないである床上のヘッダーは動かさない', () => {
    const h = house();
    const inN = portNodes(h.doc.network, h.water).find((n) => n.portId === 'in')!;
    const net = addPolyline(h.doc.network, [inN.pos, { ...inN.pos, x: inN.pos.x - 500 }], { system: 'water', diameter: 20 }, { startNodeId: inN.id }).net;
    const r = autoConnect({ ...h.doc, network: net });
    expect(r.doc.fixtures[h.water].params?.mountZ).toBeUndefined();
    expect(r.summary.join()).toContain('配管がつないであるため、そのままにしました');
  });

  test('つながらなかったヘッダーは「つなぎました」と知らせない（給湯器が無い家の給湯ヘッダー）', () => {
    const h = house();
    const heater = Object.values(h.doc.fixtures).find((f) => f.type === 'waterHeater')!;
    const { [heater.id]: _gone, ...fixtures } = h.doc.fixtures;
    const net = { ...h.doc.network, nodes: Object.fromEntries(Object.entries(h.doc.network.nodes).filter(([, n]) => n.fixtureId !== heater.id)) };
    const r = autoConnect({ ...h.doc, fixtures, network: net });
    expect(r.summary.join()).toContain('給水ヘッダーを、同じ場所の床下へ下ろしてつなぎました');
    expect(r.summary.join()).not.toContain('給湯ヘッダーを、同じ場所の床下へ下ろしてつなぎました');
  });
});

describe('2 階の器具（2026-11-29 実物: 2 階のトイレがつながっていなかった）', () => {
  /** 給水（または給湯）の管だけでたどれる点。ヘッダーは入口から出口へ通る */
  const reachOf = (doc: Doc, a: string, sys: string) => {
    const net = doc.network;
    const headerPorts = (n: string) => { const f = net.nodes[n].fixtureId; return f && /Header$/.test(doc.fixtures[f].type) ? portNodes(net, f).map((p) => p.id) : []; };
    const seen = new Set([a]), st = [a];
    while (st.length) {
      const n = st.pop()!;
      const next = [...segmentsAt(net, n).filter((s) => s.system === sys).flatMap((s) => [s.a, s.b]), ...headerPorts(n)];
      for (const m of next) if (!seen.has(m)) { seen.add(m); st.push(m); }
    }
    return seen;
  };
  const twoStory = () => {
    const h = supplyHouse();
    const f2 = addFloor(h.doc.building, { height: 2900, slabThickness: 200 });
    let doc: Doc = { ...h.doc, building: f2.b };
    const p = placeFixture(doc, h.floorId, 'publicSewage', { x: -3000, y: 1000 }, 0, { invertZ: -1300 }); doc = p.doc;
    const t2 = placeFixture(doc, f2.floorId, 'toilet', { x: 2500, y: 4500 }); doc = t2.doc;
    const w2 = placeFixture(doc, f2.floorId, 'washbasin', { x: 6500, y: 1500 }); doc = w2.doc;
    return { doc, pub: p.fixtureId!, meter: h.ids.meter!, heater: h.ids.heater, toilet1: h.ids.toilet, toilet2: t2.fixtureId!, wash2: w2.fixtureId! };
  };

  test('2 階のトイレ・洗面台の排水を 1 階の床下まで立て管で下ろし、床下の本管から公共ますまでつなぐ', () => {
    const t = twoStory();
    const r = autoConnect(t.doc);
    const reach = drainReach(r.doc.network, port(r.doc, t.pub));
    expect(reach.has(port(r.doc, t.toilet2, 'sewage'))).toBe(true);
    expect(reach.has(port(r.doc, t.wash2, 'drain'))).toBe(true);
    expect(r.summary.join()).toContain('2階の器具 2 個は、1階の床下まで');
    // 立て管は器具の真下ではなく、2 階の床下（1 階の天井裏）で横に引いて 1 階の壁ぎわへ
    const first = segmentsAt(r.doc.network, port(r.doc, t.toilet2, 'sewage'))[0];
    const low = [first.a, first.b].map((n) => r.doc.network.nodes[n].pos).sort((a, b) => a.z - b.z)[0];
    expect(low.z).toBe(2900 - 300);
  });

  test('2 階のバルコニー（1 階の外側）の水栓も、外壁の内側の立て管から床下のヘッダーでつなぐ', () => {
    const t = twoStory();
    const f2 = t.doc.building.floors[1].id;
    const fa = placeFixture(t.doc, f2, 'outdoorFaucet', { x: 3000, y: -1200 });
    const r = autoConnect(fa.doc);
    const water = reachOf(r.doc, port(r.doc, t.meter, 'out'), 'water');
    expect(water.has(port(r.doc, fa.fixtureId!, 'water'))).toBe(true);
    // 空中を地面まで下ろさず、2 階の床下で建物の中へ引き込む（水栓の真下の管は 2 階の床下より下へ行かない）
    const below = Object.values(r.doc.network.nodes).filter((n) => Math.hypot(n.pos.x - 3000, n.pos.y + 1200) < 1).map((n) => n.pos.z);
    expect(Math.min(...below)).toBe(2900 - 300);
  });

  test('1 階の外側に張り出した 2 階の洗面台も、外壁の内側の立て管からつなぐ', () => {
    const t = twoStory();
    const w = placeFixture(t.doc, t.doc.building.floors[1].id, 'washbasin', { x: 3000, y: -800 });
    const r = autoConnect(w.doc);
    expect(reachOf(r.doc, port(r.doc, t.meter, 'out'), 'water').has(port(r.doc, w.fixtureId!, 'water'))).toBe(true);
    expect(drainReach(r.doc.network, port(r.doc, t.pub)).has(port(r.doc, w.fixtureId!, 'drain'))).toBe(true);
  });

  test('3 階建てで 2 階と 3 階のトイレが真上に重なっても、立て管は重ならずにそれぞれ公共ますまでつながる', () => {
    const t = twoStory();
    const f3 = addFloor(t.doc.building, { height: 2900 });
    let doc: Doc = { ...t.doc, building: f3.b };
    const t3 = placeFixture(doc, f3.floorId, 'toilet', { x: 2500, y: 4500 }); doc = t3.doc;
    const r = autoConnect(doc);
    const reach = drainReach(r.doc.network, port(r.doc, t.pub));
    expect(reach.has(port(r.doc, t.toilet2, 'sewage'))).toBe(true);
    expect(reach.has(port(r.doc, t3.fixtureId!, 'sewage'))).toBe(true);
    // 1 階を通る立て管（1 階の床 0〜2900 をまたぐ縦の管）の位置はどれも 100mm 以上離れている
    const net = r.doc.network;
    const xs = Object.values(net.segments).map((s) => [net.nodes[s.a].pos, net.nodes[s.b].pos]).filter(([p, q]) => Math.hypot(p.x - q.x, p.y - q.y) < 1 && Math.min(p.z, q.z) < 100 && Math.max(p.z, q.z) > 2800).map(([p]) => p);
    expect(xs.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) expect(Math.hypot(xs[i].x - xs[j].x, xs[i].y - xs[j].y)).toBeGreaterThanOrEqual(99);
  });

  test('2 階の床下を横に引く管は 2 階の所属（平面図・画面で 2 階に出る）。1 階の床下の端は 1 階', () => {
    const t = twoStory();
    const d = dropFixturePipes(t.doc, 300, undefined, { toLowest: true }).doc;
    const f2 = d.building.floors[1];
    const horizontal = Object.values(d.network.segments).filter((s) => { const [p, q] = [d.network.nodes[s.a].pos, d.network.nodes[s.b].pos]; return Math.hypot(p.x - q.x, p.y - q.y) > 1 && p.z > 1000; });
    expect(horizontal.length).toBeGreaterThan(0);
    for (const s of horizontal) for (const id of [s.a, s.b]) expect(d.network.nodes[id].floorId).toBe(f2.id);
    for (const n of Object.values(d.network.nodes)) if (n.pos.z < 0) expect(n.floorId).not.toBe(f2.id);
  });

  test('前の版の短い立て管を引き直すとき、管種などの指定は引き継ぐ', () => {
    const t = twoStory();
    let old = dropFixturePipes(t.doc).doc;
    const stub = segmentsAt(old.network, port(old, t.toilet2, 'sewage'))[0];
    old = { ...old, network: { ...old.network, segments: { ...old.network.segments, [stub.id]: { ...stub, material: 'VP' } } } };
    const d = dropFixturePipes(old, 300, undefined, { toLowest: true });
    expect(segmentsAt(d.doc.network, port(d.doc, t.toilet2, 'sewage'))[0].material).toBe('VP');
  });

  test('「給水・給湯をつなぐ」だけを押したとき、立て管の無い 2 階のバルコニーの水栓は今まで通り地中の給水管から', () => {
    const t = twoStory();
    const fa = placeFixture(t.doc, t.doc.building.floors[1].id, 'outdoorFaucet', { x: 3000, y: -1200 });
    const r = routeSupplies(fa.doc);
    expect(r.notes.join()).not.toContain('建物の外の器具');
    expect(reachOf(r.doc, port(r.doc, t.meter, 'out'), 'water').has(port(r.doc, fa.fixtureId!, 'water'))).toBe(true);
  });

  test('知らせは階の名前で（1 階を「地下1階」と名付けていれば、その名前の床下）', () => {
    const t = twoStory();
    const b = updateFloor(updateFloor(t.doc.building, t.doc.building.floors[0].id, { name: '地下1階' }), t.doc.building.floors[1].id, { name: '1階' });
    const r = autoConnect({ ...t.doc, building: b });
    expect(r.summary.join()).toContain('1階の器具 2 個は、地下1階の床下まで');
  });

  test('前の版で 2 階の床下（1 階の天井裏）まで落としてあった短い立て管も、1 階の床下まで延ばしてつなぐ（押し直せば直る）', () => {
    const t = twoStory();
    const old = dropFixturePipes(t.doc).doc; // 前の版・手で「真下に落とす」: 2 階の器具はその階の床下まで
    const r = autoConnect(old);
    expect(drainReach(r.doc.network, port(r.doc, t.pub)).has(port(r.doc, t.toilet2, 'sewage'))).toBe(true);
    const water = reachOf(r.doc, port(r.doc, t.meter, 'out'), 'water');
    expect(water.has(port(r.doc, t.toilet2, 'water'))).toBe(true);
    // 立て管は 1 本のまま（延ばしただけ）
    expect(segmentsAt(r.doc.network, port(r.doc, t.toilet2, 'sewage'))).toHaveLength(1);
  });

  test('2 階のトイレ・洗面台の給水・給湯も 1 階の床下からつなぐ', () => {
    const t = twoStory();
    const r = autoConnect(t.doc);
    const water = reachOf(r.doc, port(r.doc, t.meter, 'out'), 'water');
    expect(water.has(port(r.doc, t.toilet1, 'water'))).toBe(true);
    expect(water.has(port(r.doc, t.toilet2, 'water'))).toBe(true);
    expect(water.has(port(r.doc, t.wash2, 'water'))).toBe(true);
    const hot = reachOf(r.doc, port(r.doc, t.heater, 'out'), 'hotWater');
    expect(hot.has(port(r.doc, t.wash2, 'hot'))).toBe(true);
  });
});
