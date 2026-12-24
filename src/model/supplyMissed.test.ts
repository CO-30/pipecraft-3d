/** 2 階の浴室の立て管が 1 階のパイプスペースに集まる家で、どの器具も必ずヘッダーへつながる（2026-12-24: 浴槽を動かすと「給水ヘッダー」の口が 1 つ減ることがあった） */
import { describe, expect, it } from 'vitest';
import { autoConnect } from './autoConnect';
import { moveFixture, placeFixture, type Rotation } from './fixtures';
import { addFloor, addWall, emptyBuilding } from './building';
import { emptyNetwork } from './network';
import { addShaftNotes } from './shaft';
import type { Doc } from './doc';
import { waterCallouts } from '../export/waterPlanSheet';
function upstairs(): Doc {
  let b = addFloor(emptyBuilding(), { height: 2900 }).b; b = addFloor(b, { height: 2800 }).b;
  const [f1, f2] = b.floors;
  for (const f of [f1, f2]) { const p = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }]; for (let k = 0; k < 4; k++) b = addWall(b, f.id, p[k], p[(k + 1) % 4], { kind: 'exterior' }).b; }
  b = addWall(b, f1.id, { x: 8500, y: 5300 }, { x: 8500, y: 6000 }, { kind: 'interior' }).b; b = addWall(b, f1.id, { x: 8500, y: 5300 }, { x: 9000, y: 5300 }, { kind: 'interior' }).b;
  b = addWall(b, f2.id, { x: 7000, y: 4300 }, { x: 7000, y: 6000 }, { kind: 'interior' }).b; b = addWall(b, f2.id, { x: 7000, y: 4300 }, { x: 9000, y: 4300 }, { kind: 'interior' }).b;
  let doc: Doc = { building: b, network: emptyNetwork(), fixtures: {}, site: { designGL: -600 } };
  doc = addShaftNotes(doc, f1.id, [{ x: 8750, y: 5650 }]);
  for (const [t, f, x, y, r] of [['waterMeter', f1.id, 10000, 6000, 0], ['waterHeater', f1.id, 9400, 1500, 90], ['kitchen', f1.id, 5500, 5600, 0], ['toilet', f1.id, 1500, 5600, 0], ['manholeSewage', f1.id, 8800, 6500, 0], ['manholeSewage', f1.id, 2000, 6500, 0], ['washbasin', f2.id, 5000, 5700, 0], ['washer', f2.id, 6500, 5600, 0], ['bathtub', f2.id, 8000, 5000, 0], ['mixFaucet', f2.id, 8900, 5500, 270]] as const) doc = placeFixture(doc, f, t, { x, y }, r as Rotation).doc;
  return doc;
}
describe('混んだパイプスペース', () => {
  const doc = upstairs(), tub = Object.values(doc.fixtures).find((f) => f.type === 'bathtub')!;
  it.each([[180, 8300, 4800], [180, 8000, 5500], [0, 8000, 5000], [90, 7700, 5200], [270, 7500, 5000]] as [Rotation, number, number][])('浴槽を %i° で (%i, %i) に置いても、給水 5 口・給湯 3 口がつながる', (rot, x, y) => {
    const r = autoConnect(moveFixture(doc, tub.id, { x, y }, rot), {});
    expect(r.summary.filter((s) => /見つかりません|足りず|つなげません/.test(s))).toEqual([]);
    expect(waterCallouts(r.doc)).toEqual(expect.arrayContaining(['給水ヘッダー5P', '給湯ヘッダー3P']));
  });
  it('器具が増えて混んでも、ふさがれた器具を先に引き直してつなぐ', () => {
    const [f1, f2] = doc.building.floors;
    let d = placeFixture(doc, f1.id, 'manholeSewage', { x: 8300, y: 6500 }).doc;
    d = placeFixture(placeFixture(d, f2.id, 'toilet', { x: 6500, y: 4600 }, 90).doc, f2.id, 'handWash', { x: 5800, y: 5800 }).doc;
    const r = autoConnect(moveFixture(d, tub.id, { x: 8300, y: 4800 }, 180), {});
    expect(r.summary.filter((s) => /見つかりません|足りず|つなげません/.test(s))).toEqual([]);
  }, 20_000);
});
