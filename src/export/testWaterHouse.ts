/** テスト用の工事データ（給水・給湯のヘッダー配管）。テストからだけ使う */
import type { Doc } from '../model/doc';
import { addFloor, addWall, emptyBuilding } from '../model/building';
import { addPolyline, emptyNetwork } from '../model/network';
import { placeFixture, portNodes } from '../model/fixtures';

/** メーター → HI20 → 給水ヘッダー → PB13 で洗面・台所。給湯器 → 給湯ヘッダー → PB13 で台所 */
export function headerHouse(): Doc {
  const f1 = addFloor(emptyBuilding(), { height: 2900 });
  let bld = f1.b;
  const rect = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }];
  for (let i = 0; i < 4; i++) bld = addWall(bld, f1.floorId, rect[i], rect[(i + 1) % 4], { thickness: 150, kind: 'exterior' }).b;
  let doc: Doc = { building: bld, network: emptyNetwork(), fixtures: {}, site: { designGL: -450, groundPoints: [{ x: -1500, y: -1500, gl: 0 }, { x: 11000, y: -2000, gl: -900 }] } };
  const put = (type: Parameters<typeof placeFixture>[2], x: number, y: number) => { const r = placeFixture(doc, f1.floorId, type, { x, y }); doc = r.doc; return r.fixtureId!; };
  const P = (fid: string, portId: string) => portNodes(doc.network, fid).find((n) => n.portId === portId)!;
  const link = (a: { id: string; pos: { x: number; y: number; z: number } }, b: { id: string; pos: { x: number; y: number; z: number } }, system: 'water' | 'hotWater', diameter: number, material: string) => {
    const mid = { x: b.pos.x, y: a.pos.y, z: a.pos.z };
    doc = { ...doc, network: addPolyline(doc.network, [a.pos, mid, b.pos], { system, diameter, material }, { startNodeId: a.id, endNodeId: b.id }).net };
  };
  const meter = put('waterMeter', -1500, -1000), wh = put('waterHeader', 3000, 3000), hh = put('hotWaterHeader', 3000, 4000);
  const heater = put('waterHeater', 9600, 3000), basin = put('washbasin', 1000, 5000), kitchen = put('kitchen', 6000, 5200);
  const outs = (fid: string) => portNodes(doc.network, fid).filter((n) => n.portId?.startsWith('out'));
  const inlet = (fid: string) => portNodes(doc.network, fid).find((n) => !n.portId?.startsWith('out'))!;
  link(P(meter, 'out'), inlet(wh), 'water', 20, 'HI');
  link(outs(wh)[0], P(basin, 'water'), 'water', 13, 'PB');
  link(outs(wh)[1], P(kitchen, 'water'), 'water', 13, 'PB');
  link(outs(wh)[2], P(heater, 'in'), 'water', 20, 'HI');
  link(P(heater, 'out'), inlet(hh), 'hotWater', 16, 'PB');
  link(outs(hh)[0], P(kitchen, 'hot'), 'hotWater', 13, 'PB');
  return doc;
}
