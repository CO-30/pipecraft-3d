import { describe, expect, it } from 'vitest';
import { STANDARD_PROFILE } from '../model/municipality';
import { renderDrainPlanSheet } from './drainPlanSheet';
import type { Doc } from '../model/doc';
import { addFloor, emptyBuilding } from '../model/building';
import { addPolyline, emptyNetwork } from '../model/network';
import { placeFixture, portNodes } from '../model/fixtures';

/** 汚水ます → 6m → 公共ます（いちばん簡単な排水） */
function crowdedDrain(): { doc: Doc } {
  let doc: Doc = { building: addFloor(emptyBuilding(), { height: 3000 }).b, network: emptyNetwork(), fixtures: {}, site: { designGL: 0 } };
  const f = doc.building.floors[0].id;
  const put = (type: 'manholeSewage' | 'publicSewage', x: number) => { const r = placeFixture(doc, f, type, { x, y: 300 }); doc = r.doc; return portNodes(doc.network, r.fixtureId!)[0]; };
  const a = put('manholeSewage', 1000), b = put('publicSewage', 7700);
  const r = addPolyline(doc.network, [a.pos, { ...b.pos, z: a.pos.z - 100 }], { system: 'sewage', diameter: 100, material: 'VU' }, { startNodeId: a.id, endNodeId: b.id });
  return { doc: { ...doc, network: r.net } };
}

const meta = { siteName: 'テスト工事', date: new Date(2026, 10, 30) };
const texts = (doc: Doc) => renderDrainPlanSheet(doc, STANDARD_PROFILE, meta)!.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
/** 管のまわりの敷地（下の辺 y=−1500 が道路） */
const lot = [{ x: -1500, y: -1500 }, { x: 9500, y: -1500 }, { x: 9500, y: 2500 }, { x: -1500, y: 2500 }];

describe('排水平面図に敷地境界・道路を描く（実物の書き方）', () => {
  it('境界の辺ごとに「隣地境界線」「道路境界線」と長さ(m・小数 3 桁)、道路は「道路幅員 5,000」・道路中心線・道路名', () => {
    const { doc } = crowdedDrain();
    const d: Doc = { ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000, name: '町道292号' }] } };
    const ts = texts(d);
    expect(ts).toContain('道路境界線 11.000');
    expect(ts.filter((s) => /^隣地境界線 /.test(s)).sort()).toEqual(['隣地境界線 11.000', '隣地境界線 4.000', '隣地境界線 4.000']);
    expect(ts).toContain('道路幅員 5,000');
    expect(ts).toContain('町道292号');
    expect(ts).toContain('道路中心線');
    // 一点鎖線（短い線をたくさん並べる）
    const sheet = renderDrainPlanSheet(d, STANDARD_PROFILE, meta)!;
    expect(sheet.ops.filter((o) => o.t === 'line' && (o as { color?: string }).color === '#374151').length).toBeGreaterThan(20);
  });

  it('幅員が無い道路は、幅員・道路中心線を書かない（仮の値を書かない）。境界が無ければ何も足さない', () => {
    const { doc } = crowdedDrain();
    const ts = texts({ ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0 }] } });
    expect(ts).toContain('道路境界線 11.000');
    expect(ts.some((s) => /道路幅員|道路中心線/.test(s))).toBe(false);
    expect(texts(doc).some((s) => /境界線/.test(s))).toBe(false);
  });
});
