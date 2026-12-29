/** 手洗器（トイレの中の小さな手洗い）と、壁で囲まれた所（屋根付きのデッキ）の水栓（2026-12-23 受理された実物） */
import { describe, expect, it } from 'vitest';
import type { Doc } from './doc';
import { autoConnect } from './autoConnect';
import { placeFixture, portNodes } from './fixtures';
import { addPolyline, deleteSegment, segmentsAt } from './network';
import { routeSupplies } from './supplyRoute';
import { supplyHouse } from './testSupplyHouse';

const port = (d: Doc, fid: string, pid: string) => portNodes(d.network, fid).find((n) => n.portId === pid)!;
/** 口から給水の管でつながる点（同じ系統だけ・器具は通り抜けない） */
function reach(d: Doc, start: string): Set<string> {
  const seen = new Set([start]), todo = [start];
  while (todo.length) {
    const id = todo.pop()!;
    for (const s of segmentsAt(d.network, id)) if (s.system === 'water') for (const n of [s.a, s.b]) if (!seen.has(n)) { seen.add(n); todo.push(n); }
  }
  return seen;
}
const usedOutlets = (d: Doc) => Object.values(d.network.nodes).filter((n) => n.fixtureId && d.fixtures[n.fixtureId]?.type === 'waterHeader' && n.portId?.startsWith('out') && segmentsAt(d.network, n.id).length > 0);

describe('手洗器', () => {
  const h = supplyHouse();
  const hw = placeFixture(h.doc, h.floorId, 'handWash', { x: 700, y: 4500 });
  it('給水と排水だけで、給湯の口は無い', () => {
    expect(portNodes(hw.doc.network, hw.fixtureId!).map((n) => n.portId).sort()).toEqual(['drain', 'water']);
  });
  it('同じトイレの給水の管から分ける。ヘッダーの出口は増えない', () => {
    const base = routeSupplies(h.doc), r = routeSupplies(hw.doc);
    expect(r.missed).toBeUndefined();
    expect(usedOutlets(r.doc)).toHaveLength(usedOutlets(base.doc).length);
    expect(reach(r.doc, port(r.doc, hw.fixtureId!, 'water').id).has(port(r.doc, h.ids.toilet, 'water').id)).toBe(true);
  });
  it('トイレの給水がつながらなかったら、水の来ない管から分けない（つながらなかったと知らせる）', () => {
    // トイレと手洗器のまわりを床下の排水管で囲んで、ヘッダーへの道をふさぐ
    const [x0, x1, y0, y1] = [300, 2600, 3700, 5850];
    let net = hw.doc.network;
    for (const [a, b] of [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]])
      net = addPolyline(net, [{ x: a[0], y: a[1], z: -300 }, { x: b[0], y: b[1], z: -300 }], { system: 'drain', diameter: 100 }).net;
    const r = routeSupplies({ ...hw.doc, network: net });
    expect(r.notes.join()).toContain('トイレへの道が見つかりませんでした');
    expect(reach(r.doc, port(r.doc, hw.fixtureId!, 'water').id).has(port(r.doc, h.ids.toilet, 'water').id)).toBe(false);
    expect(r.notes.join()).toContain('手洗器');
    // ふさいでいた管を消してもう一度押せば、両方つながる
    const clear = { ...r.doc, network: Object.values(r.doc.network.segments).filter((x) => x.system === 'drain').reduce((n, x) => deleteSegment(n, x.id), r.doc.network) };
    const again = routeSupplies(clear);
    expect(again.connected.water).toBe(2);
    expect(reach(again.doc, port(again.doc, hw.fixtureId!, 'water').id).has(port(again.doc, h.ids.toilet, 'water').id)).toBe(true);
  });
  it('近くにトイレが無ければヘッダーから', () => {
    const far = placeFixture(h.doc, h.floorId, 'handWash', { x: 7000, y: 1500 });
    const base = routeSupplies(h.doc), r = routeSupplies(far.doc);
    expect(usedOutlets(r.doc)).toHaveLength(usedOutlets(base.doc).length + 1);
  });
});

describe('壁で囲まれた所の立水栓', () => {
  it('まとめてつなぐと、床下のヘッダーからつなぐ（建物に囲まれて、外の給水管からは届かない）', () => {
    const h = supplyHouse();
    const f = placeFixture(h.doc, h.floorId, 'outdoorFaucet', { x: 3000, y: 3000 });
    const base = autoConnect(h.doc), r = autoConnect(f.doc);
    expect(usedOutlets(r.doc)).toHaveLength(usedOutlets(base.doc).length + 1);
    expect(segmentsAt(r.doc.network, port(r.doc, f.fixtureId!, 'water').id)).toHaveLength(1);
    // 床下の高さより深い余分な管を残さない
    const ids = reach(r.doc, port(r.doc, f.fixtureId!, 'water').id);
    const xy = Object.values(f.doc.fixtures).find((x) => x.id === f.fixtureId)!;
    for (const id of ids) { const n = r.doc.network.nodes[id]; if (Math.hypot(n.pos.x - xy.x, n.pos.y - xy.y) < 1) expect(n.pos.z).toBeGreaterThanOrEqual(-301); }
  });
  it('建物の外の立水栓は、これまでどおり地中の給水管から（ヘッダーを使わない）', () => {
    const h = supplyHouse();
    const f = placeFixture(h.doc, h.floorId, 'outdoorFaucet', { x: 3000, y: -600 });
    const base = autoConnect(h.doc), r = autoConnect(f.doc);
    expect(usedOutlets(r.doc)).toHaveLength(usedOutlets(base.doc).length);
    expect(segmentsAt(r.doc.network, port(r.doc, f.fixtureId!, 'water').id)).toHaveLength(1);
  });
});
