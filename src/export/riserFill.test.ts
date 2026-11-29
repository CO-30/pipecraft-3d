import { describe, expect, test } from 'vitest';
import { addFloor, emptyBuilding } from './../model/building';
import type { Doc } from './../model/doc';
import { addPolyline, emptyNetwork } from './../model/network';
import { placeFixture, portNodes } from './../model/fixtures';
import { STANDARD_PROFILE } from './../model/municipality';
import { buildRiser } from './../model/riser';
import { renderRiserSheet } from './riserSheet';

/**
 * 給水立面図の縦の縮尺: 標準の縮尺（1/20・1/30・1/50…）の中から、
 * 用紙に収まる最も細かいものを自動で選ぶ（紙の大半が余白のまま印刷されるのを防ぐ）。
 */
function twoFloorHouse() {
  const b1 = addFloor(emptyBuilding(), { height: 3000 });
  const b2 = addFloor(b1.b, { height: 3000 });
  let doc: Doc = { building: b2.b, network: emptyNetwork(), fixtures: {}, site: { designGL: -300 } };
  const m = placeFixture(doc, b1.floorId, 'waterMeter', { x: 0, y: 0 }); doc = m.doc;
  const out = portNodes(doc.network, m.fixtureId!).find((n) => n.portId === 'out')!;
  const t2 = placeFixture(doc, b2.floorId, 'faucet', { x: 4000, y: 0 }); doc = t2.doc;
  const p2 = portNodes(doc.network, t2.fixtureId!)[0];
  const r = addPolyline(doc.network, [out.pos, { x: 2000, y: 0, z: out.pos.z }, { x: 2000, y: 0, z: p2.pos.z }, p2.pos], { system: 'water', diameter: 20, material: 'HIVP' }, { startNodeId: out.id, endNodeId: p2.id });
  doc = { ...doc, network: r.net };
  return { doc, out: out.id };
}

describe('給水立面図の縦縮尺は用紙に合わせて細かくする', () => {
  test('2階建て（高低差 約4m）で 1/50 より細かい標準縮尺が選ばれ、題欄に書かれる', () => {
    const { doc, out } = twoFloorHouse();
    const model = buildRiser(doc, out, STANDARD_PROFILE, '給水装置 立面図');
    const sheet = renderRiserSheet(model, { siteName: 'テスト', date: new Date('2026-11-29') });
    const texts = sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    const scale = texts.find((s) => /^V 1\//.test(s));
    expect(scale).toBeDefined();
    const denom = Number(scale!.replace('V 1/', ''));
    expect(denom).toBeLessThanOrEqual(30); // 1/50 のままだと紙の半分以上が余白
    expect([20, 30, 50, 100].includes(denom)).toBe(true); // 標準の縮尺から選ぶ
  });
});
