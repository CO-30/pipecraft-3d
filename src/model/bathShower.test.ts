/** UB のシャワー水栓（2026-12-23 大底邸の受理図: UB へ給水 1 本・給湯 1 本。お湯はシャワーから浴槽へ分ける） */
import { describe, expect, it } from 'vitest';
import type { Doc } from './doc';
import { addFloor } from './building';
import { autoConnect } from './autoConnect';
import { placeFixture, portNodes } from './fixtures';
import { segmentsAt } from './network';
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
});
