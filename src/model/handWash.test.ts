/** 手洗器（トイレの中の小さな手洗い）と、壁で囲まれた所（屋根付きのデッキ）の水栓（2026-12-23 大底邸の受理図） */
import { describe, expect, it } from 'vitest';
import type { Doc } from './doc';
import { autoConnect } from './autoConnect';
import { placeFixture, portNodes } from './fixtures';
import { segmentsAt } from './network';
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
