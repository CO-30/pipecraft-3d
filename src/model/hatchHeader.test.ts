/** 床下点検口があれば、給水・給湯のヘッダーをその周りに置き、ヘッダーから器具へつなぐ（2026-12-22 ユーザー指定） */
import { describe, expect, it } from 'vitest';
import { FIXTURE_CATALOG, moveFixture, placeFixture, portNodes } from './fixtures';
import { addPolyline, segmentsAt } from './network';
import { addHatchNotes } from './hatch';
import { routeSupplies } from './supplyRoute';
import { supplyHouse } from './testSupplyHouse';

const headersOf = (doc: ReturnType<typeof supplyHouse>['doc']) => Object.values(doc.fixtures).filter((f) => f.type === 'waterHeader' || f.type === 'hotWaterHeader');

/** メーターが北東の外、給湯器が東の外壁の南寄り（大底邸と同じ並び） */
function eastHouse() {
  const h = supplyHouse({ meter: false });
  let doc = moveFixture(h.doc, h.ids.heater, { x: 8300, y: 1000 });
  doc = placeFixture(doc, h.floorId, 'waterMeter', { x: 8900, y: 5500 }).doc;
  return { ...h, doc };
}
/** 東の外壁（x=8000）を横切る管の y */
const crossings = (doc: ReturnType<typeof supplyHouse>['doc'], system: string) => Object.values(doc.network.segments).filter((s) => s.system === system).flatMap((s) => {
  const a = doc.network.nodes[s.a].pos, b = doc.network.nodes[s.b].pos;
  return Math.min(a.x, b.x) < 8000 && Math.max(a.x, b.x) > 8000 ? [a.y] : [];
});

describe('床下点検口の周りにヘッダー', () => {
  it('点検口が無いときと比べて、ヘッダーが点検口の近く（2m 以内）に来る。器具はヘッダーからつながる', () => {
    const { doc, floorId } = supplyHouse();
    const hatch = { x: 6000, y: 1500 };
    const plain = routeSupplies(doc);
    const withHatch = routeSupplies(addHatchNotes(doc, floorId, [hatch]));
    expect(withHatch.error).toBeUndefined();
    const hs = headersOf(withHatch.doc);
    expect(hs.length).toBeGreaterThan(0);
    for (const h of hs) expect(Math.hypot(h.x - hatch.x, h.y - hatch.y)).toBeLessThan(2000);
    // 点検口が無ければ別の所（引込の近く）だった
    expect(headersOf(plain.doc).some((h) => Math.hypot(h.x - hatch.x, h.y - hatch.y) >= 2000)).toBe(true);
    expect(withHatch.connected.water).toBe(plain.connected.water);
    expect(withHatch.connected.hot).toBe(plain.connected.hot);
    expect(withHatch.notes.some((n) => n.includes('床下点検口'))).toBe(true);
    expect(hs.map((h) => FIXTURE_CATALOG[h.type].label).sort()).toEqual(headersOf(plain.doc).map((h) => FIXTURE_CATALOG[h.type].label).sort());
  });
  it('点検口が 2 つ以上あれば、つなぐ器具にいちばん近い所を使う（置いた順ではない）', () => {
    const { doc, floorId } = supplyHouse();
    const fx = Object.values(doc.fixtures).filter((f) => ['toilet', 'washbasin', 'kitchen', 'bathtub', 'shower', 'washer'].includes(f.type));
    const sum = (p: { x: number; y: number }) => fx.reduce((s, f) => s + Math.hypot(f.x - p.x, f.y - p.y), 0);
    const pts = [{ x: 1000, y: 1000 }, { x: 6000, y: 1500 }, { x: 4000, y: 3000 }].sort((a, b) => sum(b) - sum(a));
    const best = pts[pts.length - 1];
    const hs = headersOf(routeSupplies(addHatchNotes(doc, floorId, pts)).doc);
    expect(hs.length).toBeGreaterThan(0);
    for (const h of hs) expect(Math.hypot(h.x - best.x, h.y - best.y)).toBe(Math.min(...pts.map((p) => Math.hypot(h.x - p.x, h.y - p.y))));
  });
  it('給湯器が外にあるとき、引込は給湯器のそばまで行かず、点検口の真横の外壁から入れる（2026-12-23 大底邸の受理図: 外回りの HI の途中からまっすぐ床下へ）', () => {
    const d = eastHouse();
    const r = routeSupplies(addHatchNotes(d.doc, d.floorId, [{ x: 5500, y: 3700 }]));
    const ys = crossings(r.doc, 'water');
    expect(ys.length).toBe(1);
    expect(Math.abs(ys[0] - 3700)).toBeLessThan(450);
    // 点検口が無ければこれまでどおり給湯器のそばから
    expect(Math.abs(crossings(routeSupplies(d.doc).doc, 'water')[0] - 1000)).toBeLessThan(1000);
    // 給湯器の給水も外回りの管からつながる
    expect(r.connected.water).toBe(routeSupplies(d.doc).connected.water);
  });
  it('点検口がメーターと給湯器の間から外れていれば、間のいちばん近い所から入れる（外の管を延ばさない）', () => {
    const d = eastHouse();
    const y = crossings(routeSupplies(addHatchNotes(d.doc, d.floorId, [{ x: 5500, y: 700 }])).doc, 'water')[0];
    expect(y).toBeGreaterThan(600);
  });
  it('点検口が 2 つある家で、つないだあと器具を足してもう一度押してもつながる（前に引いた引込を使う）', () => {
    const d = eastHouse();
    const first = routeSupplies(addHatchNotes(d.doc, d.floorId, [{ x: 1500, y: 800 }, { x: 5500, y: 3700 }])).doc;
    const n = headersOf(first).filter((h) => h.type === 'waterHeader').length;
    let more = first;
    for (let i = 0; i < 9; i++) more = placeFixture(more, d.floorId, 'faucet', { x: 4700 + i * 330, y: 2000 }).doc;
    const again = routeSupplies(more);
    expect(headersOf(again.doc).filter((h) => h.type === 'waterHeader').length).toBeGreaterThan(n);
    expect(again.notes.join()).not.toContain('入口へ配管をつなげませんでした');
  });
  it('建物の外の点検口（読み違い）は使わない', () => {
    const { doc, floorId } = supplyHouse();
    const a = routeSupplies(doc), b = routeSupplies(addHatchNotes(doc, floorId, [{ x: 20000, y: 1500 }]));
    expect(headersOf(b.doc).map((h) => [h.x, h.y])).toEqual(headersOf(a.doc).map((h) => [h.x, h.y]));
  });
});

describe('ヘッダーと同じ線に床下の排水管があるとき（2026-12-23 大底邸: 洗濯機・洗面の排水がヘッダーと同じ線を通り、給水がヘッダーに入らなかった）', () => {
  it('入口へつなげる所までヘッダーをずらす。つながらないまま「つないだ」ことにしない', () => {
    const d = eastHouse();
    const doc = addHatchNotes(d.doc, d.floorId, [{ x: 5500, y: 3700 }]);
    // 何も無いときのヘッダーの真下に、長さの方向と平行に排水の管を通す
    const h0 = headersOf(routeSupplies(doc).doc).find((h) => h.type === 'waterHeader')!;
    const pts = [{ x: 4400, y: h0.y + 15, z: -340 }, { x: 7600, y: h0.y + 15, z: -360 }];
    const net = addPolyline(doc.network, pts, { system: 'drain', diameter: 75 }).net;
    const r = routeSupplies({ ...doc, network: net });
    for (const h of headersOf(r.doc)) {
      const inlet = portNodes(r.doc.network, h.id).find((n) => n.portId === 'in')!;
      expect(segmentsAt(r.doc.network, inlet.id).length).toBe(1);
    }
    expect(r.notes.join()).not.toContain('入口へ配管をつなげませんでした');
  });
});
