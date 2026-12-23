/** UB のシャワー水栓（2026-12-23 大底邸の受理図: UB へ給水 1 本・給湯 1 本。お湯はシャワーから浴槽へ分ける） */
import { describe, expect, it } from 'vitest';
import type { Doc } from './doc';
import { addFloor, addWall } from './building';
import { bathMixer } from './bathMixer';
import { autoConnect } from './autoConnect';
import { deleteFixture, placeFixture, portNodes } from './fixtures';
import { segmentsAt } from './network';
import { routeSupplies } from './supplyRoute';
import { supplyHouse } from './testSupplyHouse';

const used = (d: Doc, type: string) => Object.values(d.network.nodes).filter((n) => n.fixtureId && d.fixtures[n.fixtureId]?.type === type && n.portId?.startsWith('out') && segmentsAt(d.network, n.id).length > 0).length;
const portId = (d: Doc, fid: string, pid: string) => portNodes(d.network, fid).find((n) => n.portId === pid)!.id;
function hotReach(d: Doc, start: string): Set<string> {
  const seen = new Set([start]), todo = [start];
  while (todo.length) { const id = todo.pop()!; for (const s of segmentsAt(d.network, id)) if (s.system === 'hotWater') for (const n of [s.a, s.b]) if (!seen.has(n)) { seen.add(n); todo.push(n); } }
  return seen;
}
/** floor 階に UB（浴槽だけ／シャワーも）を置く */
function bath(up: boolean, shower: boolean) {
  const h = supplyHouse();
  let doc: Doc = h.doc, fl = h.floorId;
  if (up) { const r = addFloor(doc.building, { height: 2900 }); doc = { ...doc, building: r.b }; fl = r.b.floors[1].id; }
  const t = placeFixture(doc, fl, 'bathtub', { x: 6500, y: 1200 }); doc = t.doc;
  const m = shower ? placeFixture(doc, fl, 'mixFaucet', { x: 5400, y: 2100 }) : undefined;
  return { doc: m?.doc ?? doc, tub: t.fixtureId!, mix: m?.fixtureId };
}

describe('UB のシャワー', () => {
  for (const up of [false, true]) it(`${up ? '2 階' : '1 階'}: 給水ヘッダーは 1 口増え、給湯ヘッダーは増えない（浴槽のお湯はシャワーの管から分ける）`, () => {
    const a = autoConnect(bath(up, false).doc).doc, c = bath(up, true), b = autoConnect(c.doc);
    expect(used(b.doc, 'waterHeader')).toBe(used(a, 'waterHeader') + 1);
    expect(used(b.doc, 'hotWaterHeader')).toBe(used(a, 'hotWaterHeader'));
    expect(hotReach(b.doc, portId(b.doc, c.tub, 'hot')).has(portId(b.doc, c.mix!, 'hot'))).toBe(true);
    // もう一度押しても増えない
    expect(Object.keys(autoConnect(b.doc).doc.network.segments).length).toBe(Object.keys(b.doc.network.segments).length);
  });

  /** シャワー・浴槽のお湯が給湯器までつながっているか */
  const fed = (d: Doc, fid: string) => {
    const seen = new Set<string>(), todo = [portId(d, fid, 'hot')];
    while (todo.length) {
      const id = todo.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const fx = d.network.nodes[id].fixtureId;
      if (fx && d.fixtures[fx].type === 'waterHeater') return true;
      if (fx && d.fixtures[fx].type === 'hotWaterHeader') todo.push(...portNodes(d.network, fx).map((n) => n.id));
      for (const s of segmentsAt(d.network, id)) if (s.system === 'hotWater') todo.push(s.a, s.b);
    }
    return false;
  };
  for (const missing of ['waterHeater', 'waterMeter'] as const) it(`2 階: ${missing} を置き忘れて押しても、あとで置いてもう一度押せばお湯がつながる`, () => {
    const c = bath(true, true);
    const f = Object.values(c.doc.fixtures).find((x) => x.type === missing)!;
    const first = autoConnect(deleteFixture(c.doc, f.id)).doc;
    const again = autoConnect(placeFixture(first, f.floorId, f.type, { x: f.x, y: f.y }, f.rotation).doc).doc;
    expect(fed(again, c.mix!)).toBe(true);
    expect(fed(again, c.tub)).toBe(true);
  });
  it('2 階: 「給水・給湯を床下でつなぐ」だけを押しても、浴槽のお湯がつながる', () => {
    const c = bath(true, true), r = routeSupplies(c.doc);
    expect(fed(r.doc, c.mix!)).toBe(true);
    expect(fed(r.doc, c.tub)).toBe(true);
  });
  it('壁の向こうの混合水栓（隣の台所など）は、浴室のシャワーとみなさない', () => {
    const c = bath(false, true), tub = c.doc.fixtures[c.tub];
    expect(bathMixer(c.doc, tub)?.id).toBe(c.mix);
    const w = addWall(c.doc.building, tub.floorId, { x: 5000, y: 1700 }, { x: 7500, y: 1700 }, { thickness: 105 } as never);
    expect(bathMixer({ ...c.doc, building: w.b }, tub)).toBeUndefined();
  });
});
