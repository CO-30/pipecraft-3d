/**
 * 「全ての申請図面で文字が重ならない」を守るテスト。
 * 器具やマスが近くに固まった現場（短い管が続く）を全種類の図面・全自治体プロファイルで描いて、文字の重なりが 0 であることを確かめる。
 */
import { describe, expect, test } from 'vitest';
import { addFloor, emptyBuilding } from '../model/building';
import type { Doc } from '../model/doc';
import { addPolyline, emptyNetwork } from '../model/network';
import { placeFixture, portNodes } from '../model/fixtures';
import { BUILTIN_PROFILES, STANDARD_PROFILE } from '../model/municipality';
import { buildIsometric } from '../model/isometric';
import { buildProfile, extractRoute, trimToManholes } from '../model/profileDrawing';
import { manholeTable } from '../model/manholeTable';
import { renderManholeSheets } from './manholeSheet';
import { buildRiser } from '../model/riser';
import { renderIsoSheet } from './isoSheet';
import { renderProfileSheet } from './profileSheet';
import { renderDrainPlanSheet } from './drainPlanSheet';
import { renderRiserSheet } from './riserSheet';
import { findTextOverlaps } from './labelLayout';
import { renderSuiriSheets } from './suiriSheet';
import { calcSupply } from '../model/hydraulics/calc';
import { resolveSupplyRules } from '../model/hydraulics/supplyRules';
import { crowdedSupply } from '../model/hydraulics/testSupply';

const v = (x: number, y: number, z = 0) => ({ x, y, z });
const meta = { siteName: 'テスト工事', date: new Date(2026, 10, 10) };
const PROFILES = [STANDARD_PROFILE, ...BUILTIN_PROFILES.filter((p) => p.id !== STANDARD_PROFILE.id)];
const S = { system: 'sewage' as const, diameter: 75, material: 'VU' };

/** トイレ → 短い管 3 本 → 汚水マス → 小口径マス 2 つ（近い）→ 6m → 公共桝。画面写真の現場に近い形 */
export function crowdedDrain() {
  let doc: Doc = { building: addFloor(emptyBuilding(), { height: 3000 }).b, network: emptyNetwork(), fixtures: {}, site: { designGL: 0 } };
  const f = doc.building.floors[0].id;
  const put = (type: Parameters<typeof placeFixture>[2], x: number, y: number, z?: number) => {
    const r = placeFixture(doc, f, type, { x, y });
    doc = r.doc;
    const port = portNodes(doc.network, r.fixtureId!).find((n) => n.portId === 'sewage' || n.portId === 'pipe')!;
    if (z !== undefined) {
      const fx = doc.fixtures[r.fixtureId!];
      doc = { ...doc, fixtures: { ...doc.fixtures, [fx.id]: { ...fx, params: { invertZ: z } } }, network: { ...doc.network, nodes: { ...doc.network.nodes, [port.id]: { ...port, pos: { ...port.pos, z } } } } };
    }
    return doc.network.nodes[port.id];
  };
  const t = put('toilet', 0, 0);
  const m1 = put('manholeSewage', 1000, 300, -400);
  const m2 = put('manholeSewage', 1350, 300, -410);
  const m3 = put('manholeTrap', 1700, 300, -420);
  const pub = put('publicSewage', 7700, 300, -600);
  let r = addPolyline(doc.network, [t.pos, v(t.pos.x, t.pos.y, -300), v(100, 300, -300), m1.pos], S, { startNodeId: t.id, endNodeId: m1.id });
  r = addPolyline(r.net, [m1.pos, m2.pos], { ...S, diameter: 100 }, { startNodeId: m1.id, endNodeId: m2.id });
  r = addPolyline(r.net, [m2.pos, m3.pos], { ...S, diameter: 100 }, { startNodeId: m2.id, endNodeId: m3.id });
  r = addPolyline(r.net, [m3.pos, pub.pos], { ...S, diameter: 100 }, { startNodeId: m3.id, endNodeId: pub.id });
  return { doc: { ...doc, network: r.net }, outlet: pub.id };
}

/** メーター → すぐ近くに水栓 3 つと給湯器（短い枝が続く） */
export function crowdedWater() {
  const b1 = addFloor(emptyBuilding(), { height: 3000 });
  let doc: Doc = { building: b1.b, network: emptyNetwork(), fixtures: {}, site: { designGL: -300 } };
  const W = { system: 'water' as const, diameter: 20, material: 'HIVP' };
  const m = placeFixture(doc, b1.floorId, 'waterMeter', { x: 0, y: 0 }); doc = m.doc;
  const out = portNodes(doc.network, m.fixtureId!).find((n) => n.portId === 'out')!;
  let net = doc.network;
  let prev = out.id, px = out.pos.x;
  const z = out.pos.z;
  for (const [i, type] of (['faucet', 'faucet', 'outdoorFaucet', 'faucet', 'faucet'] as const).entries()) {
    const x = 600 + i * 250;
    const fx = placeFixture({ ...doc, network: net }, b1.floorId, type, { x, y: 400 }); doc = fx.doc; net = doc.network;
    const p = portNodes(net, fx.fixtureId!)[0];
    const r1 = addPolyline(net, [v(px, 0, z), v(x, 0, z)], W, { startNodeId: prev });
    const tee = r1.nodeIds[r1.nodeIds.length - 1];
    const r2 = addPolyline(r1.net, [v(x, 0, z), v(x, 400, z), p.pos], { ...W, diameter: 13 }, { startNodeId: tee, endNodeId: p.id });
    net = r2.net; prev = tee; px = x;
  }
  return { doc: { ...doc, network: net }, out: out.id };
}

/** 器具・マスのすぐ外（800mm）に敷地境界を引き、下の辺を道路（幅員・道路名つき）、右の辺を幅員の無い道路にする（文字が混み合う形） */
export function withLot<T extends { doc: Doc }>(c: T): T {
  const ps = Object.values(c.doc.network.nodes).map((n) => n.pos);
  const x0 = Math.min(...ps.map((p) => p.x)) - 800, x1 = Math.max(...ps.map((p) => p.x)) + 800, y0 = Math.min(...ps.map((p) => p.y)) - 800, y1 = Math.max(...ps.map((p) => p.y)) + 800;
  return { ...c, doc: { ...c.doc, site: { ...c.doc.site, boundary: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], roads: [{ edge: 0, width: 4000, name: '町道292号' }, { edge: 1 }] } } };
}

/** 桝が 13 個続く現場（0.5〜6m の間隔） */
export function manyManholes() {
  let doc: Doc = { building: addFloor(emptyBuilding(), { height: 3000 }).b, network: emptyNetwork(), fixtures: {}, site: { designGL: 0 } };
  const f = doc.building.floors[0].id;
  const gaps = [600, 500, 2000, 600, 600, 3000, 500, 800, 6000, 600, 1500, 700];
  const ports: { id: string; pos: { x: number; y: number; z: number } }[] = [];
  let x = 0;
  for (let i = 0; i <= gaps.length; i++) {
    const r = placeFixture(doc, f, i === gaps.length ? 'publicSewage' : i % 3 === 2 ? 'manholeTrap' : 'manholeSewage', { x, y: 0 });
    doc = r.doc;
    const port = portNodes(doc.network, r.fixtureId!)[0], z = -400 - i * 30, fx = doc.fixtures[r.fixtureId!];
    doc = { ...doc, fixtures: { ...doc.fixtures, [fx.id]: { ...fx, params: { invertZ: z } } }, network: { ...doc.network, nodes: { ...doc.network.nodes, [port.id]: { ...port, pos: { ...port.pos, z } } } } };
    ports.push(doc.network.nodes[port.id]);
    x += gaps[i] ?? 0;
  }
  let net = doc.network;
  for (let i = 1; i < ports.length; i++) net = addPolyline(net, [ports[i - 1].pos, ports[i].pos], { ...S, diameter: 100 }, { startNodeId: ports[i - 1].id, endNodeId: ports[i].id }).net;
  return { doc: { ...doc, network: net }, outlet: ports[ports.length - 1].id };
}

describe('全ての申請図面で文字が重ならない', () => {
  for (const profile of PROFILES) {
    test(`排水のアイソメ図（${profile.name}）`, () => {
      const { doc } = crowdedDrain();
      const iso = buildIsometric(doc, 'drain', profile);
      expect(iso.lines.length).toBeGreaterThan(5);
      expect(findTextOverlaps(renderIsoSheet(iso, profile, { ...meta, title: '立面図（展開図）' }))).toEqual([]);
    });
    test(`給水のアイソメ図（${profile.name}）`, () => {
      const { doc } = crowdedWater();
      const iso = buildIsometric(doc, 'water', profile);
      expect(findTextOverlaps(renderIsoSheet(iso, profile, { ...meta, title: '立面図（展開図）' }))).toEqual([]);
    });
    test(`竣工の給水のアイソメ図: 敷地・道路・取出しつき（${profile.name}）`, async () => {
      const { asBuiltTitle } = await import('../model/asBuilt');
      const { doc } = withLot(crowdedWater());
      const iso = buildIsometric(doc, 'water', profile, { lengthOf: () => 1234 });
      const sheet = renderIsoSheet(iso, profile, { ...meta, title: asBuiltTitle('立面図（展開図）') });
      expect(sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s)).toContain('サドル分水栓');
      expect(findTextOverlaps(sheet)).toEqual([]);
    });
    test(`給水のアイソメ図: 凡例が全部入り（給湯・既設・配水管・バルブ・床貫通・器具英字）（${profile.name}）`, async () => {
      const { findTextOutside } = await import('./labelLayout');
      let { doc } = withLot(crowdedWater());
      doc = { ...doc, building: addFloor(doc.building, { height: 3000 }).b };
      const slab = doc.building.floors[1].elevation;
      let net = addPolyline(doc.network, [v(1400, 800, -300), v(1400, 800, slab + 800)], { system: 'water', diameter: 13, material: 'PB' }).net;
      net = addPolyline(net, [v(200, 900, -300), v(1600, 900, -300)], { system: 'hotWater', diameter: 13, material: 'PB' }).net;
      const segs = Object.values(net.segments);
      net = { ...net, segments: { ...net.segments, [segs[0].id]: { ...segs[0], existing: true } } };
      // 管の途中の点（2 本だけがつながる点）をバルブに
      const deg = new Map<string, number>();
      for (const sg of Object.values(net.segments)) for (const n of [sg.a, sg.b]) deg.set(n, (deg.get(n) ?? 0) + 1);
      const mid = Object.values(net.nodes).find((n) => !n.fixtureId && deg.get(n.id) === 2)!;
      net = { ...net, nodes: { ...net.nodes, [mid.id]: { ...mid, kind: 'valve' } } };
      doc = { ...doc, network: net };
      const iso = buildIsometric(doc, 'water', profile);
      const sheet = renderIsoSheet(iso, profile, { ...meta, title: '立面図（展開図）' });
      const ts = sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
      for (const row of ['給湯', '既設', '床貫通', 'バルブ（止水栓）']) expect(ts, row).toContain(row);
      expect(findTextOverlaps(sheet)).toEqual([]);
      expect(findTextOutside(sheet).filter((t) => !t.startsWith('本図は'))).toEqual([]);
    });
    test(`給水平面図: 敷地・道路・取出し（配水管・分水栓・引込）つき（${profile.name}）`, async () => {
      const { renderWaterPlanSheet } = await import('./waterPlanSheet');
      // 建物の中を空白と、壁・器具の形も描く形の両方
      for (const inside of ['blank', 'walls'] as const) {
        const sheet = renderWaterPlanSheet(withLot(crowdedWater()).doc, profile, { ...meta, inside })!;
        expect(sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s)).toContain('サドル分水栓');
        expect(findTextOverlaps(sheet), inside).toEqual([]);
      }
      // 取り込んだ図面の線を下図にする形（既定）。残した文字（階段の番号・PS）とも重ならない
      const { withArt } = await import('./testWaterHouse');
      const sheet = renderWaterPlanSheet(withArt(withLot(crowdedWater()).doc), profile, meta)!;
      expect(sheet.ops.filter((o) => o.t === 'strokes').length).toBeGreaterThan(0);
      expect(findTextOverlaps(sheet), 'drawing').toEqual([]);
    });
    test(`排水縦断図（${profile.name}）`, () => {
      const { doc, outlet } = crowdedDrain();
      const route = extractRoute(doc.network, outlet);
      if (!('route' in route)) throw new Error('経路が取れない');
      const model = buildProfile(doc, route.route, profile, '排水設備 縦断図');
      expect(model.nodes.length).toBeGreaterThan(5);
      const iso = buildIsometric(doc, 'drain', profile);
      expect(findTextOverlaps(renderProfileSheet(model, meta, iso))).toEqual([]);
    });
    test(`ます表: 桝が 13 個（${profile.name}）`, () => {
      const { doc, outlet } = manyManholes();
      const route = extractRoute(doc.network, outlet);
      if (!('route' in route)) throw new Error('経路が取れない');
      const t = manholeTable(doc, [buildProfile(doc, trimToManholes(doc, route.route), profile, '排水設備 縦断図')]);
      expect(t.rows.length).toBeGreaterThan(5);
      const pos = Object.fromEntries(t.rows.map((r) => [r.nodeId, doc.network.nodes[r.nodeId].pos]));
      for (const sh of renderManholeSheets(doc, t, pos, meta)) expect(findTextOverlaps(sh)).toEqual([]);
    });
    test(`桝が 13 個続く縦断図とアイソメ図（${profile.name}）`, () => {
      const { doc, outlet } = manyManholes();
      const route = extractRoute(doc.network, outlet);
      if (!('route' in route)) throw new Error('経路が取れない');
      const model = buildProfile(doc, route.route, profile, '排水設備 縦断図');
      expect(model.nodes).toHaveLength(13);
      const iso = buildIsometric(doc, 'drain', profile);
      const sheet = renderProfileSheet(model, meta, iso);
      expect(findTextOverlaps(sheet)).toEqual([]);
      // 表の数値は切り詰めない
      expect(sheet.ops.filter((o) => o.t === 'text' && /^[\d./]+…$/.test(o.s))).toEqual([]);
      expect(findTextOverlaps(renderIsoSheet(iso, profile, { ...meta, title: '立面図（展開図）' }))).toEqual([]);
    });
    test(`排水平面図（${profile.name}）`, () => {
      for (const { doc } of [crowdedDrain(), manyManholes(), withLot(crowdedDrain()), withLot(manyManholes())]) {
        const sheet = renderDrainPlanSheet(doc, profile, meta)!;
        expect(sheet).toBeDefined();
        expect(findTextOverlaps(sheet)).toEqual([]);
      }
    });
    test(`給水立面図（${profile.name}）`, () => {
      const { doc, out } = crowdedWater();
      expect(findTextOverlaps(renderRiserSheet(buildRiser(doc, out, profile, '給水装置 立面図'), meta))).toEqual([]);
    });
  }
});

describe('水理計算書でも文字が重ならない', () => {
  for (const address of ['', '沖縄県宜野湾市大山1-1']) {
    test(`器具が固まった現場（${address || '標準'}）`, () => {
      const c = calcSupply(crowdedSupply(), resolveSupplyRules({ address }), { flows: {} });
      if ('error' in c) throw new Error(c.error);
      for (const sh of renderSuiriSheets(c, meta)) expect(findTextOverlaps(sh)).toEqual([]);
    });
  }
});

describe('竣工図の印を押しても文字が重ならない', () => {
  for (const profile of PROFILES) {
    test(`縦断図・展開図・立面図（${profile.name}）`, async () => {
      const { stampAsBuilt } = await import('./asBuiltStamp');
      const { asBuiltTitle } = await import('../model/asBuilt');
      const { doc, outlet } = manyManholes();
      const route = extractRoute(doc.network, outlet);
      if (!('route' in route)) throw new Error('経路が取れない');
      const iso = buildIsometric(doc, 'drain', profile);
      const w = crowdedWater();
      const sheets = [
        renderProfileSheet(buildProfile(doc, route.route, profile, asBuiltTitle('排水設備 縦断図')), meta, iso),
        renderIsoSheet(buildIsometric(w.doc, 'water', profile), profile, { ...meta, title: asBuiltTitle('立面図（展開図）') }),
        renderRiserSheet(buildRiser(w.doc, w.out, profile, asBuiltTitle('給水装置 立面図')), meta),
      ];
      for (const sh of sheets) {
        const r = stampAsBuilt(sh, '2026年11月12日');
        expect(r.collided).toBe(false);
        expect(sh.ops.some((o) => o.t === 'text' && o.s === '竣 工 図')).toBe(true);
        expect(findTextOverlaps(sh)).toEqual([]);
      }
    });
  }
});

describe('見取図でも文字が重ならない', () => {
  test('長い住所・現場名、地図あり・なし', async () => {
    const { renderLocationSheet, MAP_PX } = await import('./locationSheet');
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    for (const mpp of [0.53, 1.07, 2.14]) for (const map of [{ href: PNG, wPx: MAP_PX.w, hPx: MAP_PX.h, mpp }, null]) {
      const sh = renderLocationSheet({ map, siteName: '共同住宅新築工事に伴う給排水衛生設備工事（第二期）その１ 追加工事を含む', address: '沖縄県中頭郡北中城村字安谷屋一丁目二番三号 アパートメント北中城グランドヒルズ 第二棟', date: meta.date });
      expect(findTextOverlaps(sh)).toEqual([]);
    }
  });
});

describe('材料集計表でも文字が重ならない', () => {
  test('給水・給湯の床下ルート（3 つの分け方）', async () => {
    const { supplyHouse } = await import('../model/testSupplyHouse');
    const { routeSupplies } = await import('../model/supplyRoute');
    const { materialSummary } = await import('../model/materialSummary');
    const { renderMaterialSheets } = await import('./materialSheet');
    const doc = routeSupplies(supplyHouse().doc).doc;
    for (const axis of ['place', 'floor', 'status'] as const) for (const sh of renderMaterialSheets(materialSummary(doc, axis), { siteName: '共同住宅新築工事に伴う給排水衛生設備工事（第二期）その１ 追加工事を含む', date: meta.date })) expect(findTextOverlaps(sh)).toEqual([]);
    // 9 階建て（A4 横・細い列）
    const { createBuildingFromDims } = await import('../model/building');
    const tall = createBuildingFromDims({ width: 8000, depth: 6000, floors: 9, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    let net = emptyNetwork();
    tall.floors.forEach((f, i) => { net = addPolyline(net, [v(500, 500 + i * 300, f.elevation + 300), v(3000, 500 + i * 300, f.elevation + 300)], { system: 'water', diameter: 20, material: 'HIVP' }).net; });
    net = addPolyline(net, [v(500, 5500, -400), v(3000, 5500, -400)], { system: 'water', diameter: 20, material: 'HIVP' }).net;
    for (const sh of renderMaterialSheets(materialSummary({ building: tall, network: net, fixtures: {} }, 'floor'), { siteName: 'テスト', date: meta.date })) expect(findTextOverlaps(sh)).toEqual([]);
  });
});

describe('スリーブ表でも文字が重ならない', () => {
  test('給水・給湯の床下ルート（基礎の外周と立上り）', async () => {
    const { supplyHouse } = await import('../model/testSupplyHouse');
    const { routeSupplies } = await import('../model/supplyRoute');
    const { sleeveSchedule } = await import('../model/sleeves');
    const { renderSleeveSheets } = await import('./sleeveSheet');
    const r = routeSupplies(supplyHouse().doc);
    const rows = sleeveSchedule(r.doc);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const out = renderSleeveSheets(r.doc, rows, meta);
    expect(out.collisions).toBe(0);
    for (const sh of out.sheets) expect(findTextOverlaps(sh)).toEqual([]);
  });
});

describe('道路の申請書類（占用・使用許可・平面図・横断図・交通規制図・工程表・内訳・届）', () => {
  test('給水と下水が近い現場でも、規制方法 3 種の全シートで文字の重なりが 0', async () => {
    const { roadSheets } = await import('../road/drawSheets');
    const v = { 'road.roadKind': '町道', 'road.routeName': '町道与那原東西線（第二工区）', 'road.water': 'する', 'road.sewer': 'する', 'road.waterMainAt': '1.2', 'road.sewerMainAt': '1.0', 'road.gap': '1.0', 'road.roadWidth': '4', 'road.waterPipe': 'HIVP', 'road.waterPipeDia': '25', 'road.waterDepth': '0.6', 'road.sewerPipe': 'VU', 'road.sewerPipeDia': '150', 'road.sewerDepth': '0.9', 'road.digWidth': '0.5', 'road.start': '2026-12-28', 'road.days.final': '30', 'road.guards': '6' };
    for (const traffic of ['片側交互通行', '路肩規制', '通行止め']) for (const s of roadSheets({ ...v, 'road.traffic': traffic }, { ...meta, address: '与那原町' })) expect(findTextOverlaps(s)).toEqual([]);
  });
});

describe('南部水道企業団の申請書類（チェック表・申込書・誓約書・様式第6号・横断面図・竣工検査・製品一覧表）', () => {
  test('入力なし・長い値・道路の横断図ありのどれでも、全シートで文字の重なり 0・はみ出し 0', async () => {
    const { nanbuSheets } = await import('../forms/nanbuSheets');
    const { renderNanbuProductSheets } = await import('../forms/fixtureProducts');
    const { renderRoadSection } = await import('../road/drawSheets');
    const { roadTakeoffs } = await import('../road/model');
    const { EMPTY_CONTRACTOR } = await import('../forms/types');
    const { findTextOutside } = await import('./labelLayout');
    const rv = { 'road.water': 'する', 'road.sewer': 'する', 'road.waterMainAt': '1.2', 'road.sewerMainAt': '2.0', 'road.roadWidth': '5', 'road.waterPipe': 'HIVP', 'road.waterPipeDia': '20', 'road.waterDepth': '0.6', 'road.digWidth': '0.5' };
    const road = renderRoadSection(rv, roadTakeoffs(rv), { ...meta, address: '南風原町' });
    const long = 'とても長い値の例です。沖縄県島尻郡南風原町字テスト字テスト原五十番地の一，二，三 テストハイツ三〇一号室';
    const v = { date: '2026-11-16', siteAddress: long, ownerAddress: long, ownerName: long, ownerKana: long, userSame: '別', userAddress: long, userName: long, userKana: long, userTel: '098-000-0000-0000', confirmNo: 'ABC-26-00000-1-ABCDEFG', offsets: `${long}\n${long}` };
    const c = { ...EMPTY_CONTRACTOR, name: long, address: long, representative: long, chiefEngineer: long, chiefEngineerNo: '1234567890', licenseNo: '1234567890', tel: '098-000-0000' };
    const products = renderNanbuProductSheets([{ key: 'a', name: long, qty: '10個', maker: long, cert: 'jis' }], { date: meta.date }, c);
    for (const [vals, con, rs] of [[{}, EMPTY_CONTRACTOR, undefined], [v, c, road]] as const) for (const s of nanbuSheets(vals, con, { ...meta, products, roadSection: rs })) {
      expect(findTextOverlaps(s)).toEqual([]);
      expect(findTextOutside(s)).toEqual([]);
    }
  });
});
