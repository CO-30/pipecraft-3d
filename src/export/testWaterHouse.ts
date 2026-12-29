/** テスト用の工事データ（給水・給湯のヘッダー配管）。テストからだけ使う */
import type { Doc } from '../model/doc';
import { addFloor, addWall, emptyBuilding } from '../model/building';
import { addPolyline, emptyNetwork } from '../model/network';
import { placeFixture, portNodes } from '../model/fixtures';
import { encodeLine } from '../model/floorArt';
import { worldToPx, type Underlay } from '../model/underlay';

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

/** 工事に、壁と同じ線（と、中のたくさんの細い線）を持つ下敷きを敷く */
export function withArt(doc: Doc): Doc {
  const f = doc.building.floors[0].id;
  const u: Underlay = { id: 'u', floorId: f, kind: 'pdf', label: '1階', src: 'data:,', widthPx: 2000, heightPx: 2000, center: { x: 0, y: 0 }, mmPerPx: 20, rotation: 0, opacity: 0.5, scaled: true };
  const enc = (l: { x: number; y: number }[]) => encodeLine(l.map((p) => { const q = worldToPx(u, p); return [q.x, q.y]; }));
  const c = doc.building.corners, walls = Object.values(doc.building.walls).filter((w) => w.floorId === f).map((w) => enc([c[w.a], c[w.b]]));
  const xs = Object.values(c).map((p) => p.x), ys = Object.values(c).map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const thin = Array.from({ length: 30 }, (_, i) => enc([{ x: x0 + ((x1 - x0) * i) / 30, y: y0 }, { x: x0 + ((x1 - x0) * i) / 30, y: y1 }]));
  const m = worldToPx(u, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
  return { ...doc, underlays: { u: { ...u, art: { thin, bold: walls, marks: [{ x: Math.round(m.x * 10), y: Math.round(m.y * 10), h: 100, s: 'UP' }] } } } };
}
