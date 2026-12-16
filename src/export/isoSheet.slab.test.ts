import { describe, expect, test } from 'vitest';
import { headerHouse } from './testWaterHouse';
import { BUILTIN_PROFILES, STANDARD_PROFILE } from '../model/municipality';
import type { Doc } from '../model/doc';
import { addFloor, emptyBuilding } from '../model/building';
import { addPolyline, emptyNetwork } from '../model/network';
import { placeFixture, portNodes } from '../model/fixtures';
import { buildIsometric } from '../model/isometric';
import { heaterBox, renderIsoSheet } from './isoSheet';
import { findTextOutside, findTextOverlaps } from './labelLayout';
import { INK, type Op } from './sheet';

const meta = { siteName: 'テスト工事', date: new Date(2026, 11, 16), title: '立面図（展開図）' };

/** 1 階のメーターから 2 階の洗面へ（立て管が 2 階の床を貫く） */
function twoStory(): Doc {
  let b = addFloor(emptyBuilding(), { height: 3000 }).b;
  const f1 = b.floors[0].id;
  const r2 = addFloor(b, { height: 3000 }); b = r2.b;
  let doc: Doc = { building: b, network: emptyNetwork(), fixtures: {}, site: { designGL: -300 } };
  const m = placeFixture(doc, f1, 'waterMeter', { x: -1500, y: 0 }); doc = m.doc;
  const w = placeFixture(doc, r2.floorId, 'washbasin', { x: 3000, y: 2000 }); doc = w.doc;
  const out = portNodes(doc.network, m.fixtureId!).find((n) => n.portId === 'out')!;
  const inp = portNodes(doc.network, w.fixtureId!).find((n) => n.portId === 'water')!;
  const pts = [out.pos, { x: inp.pos.x, y: out.pos.y, z: out.pos.z }, { x: inp.pos.x, y: inp.pos.y, z: out.pos.z }, inp.pos];
  doc = { ...doc, network: addPolyline(doc.network, pts, { system: 'water', diameter: 13, material: 'PB' }, { startNodeId: out.id, endNodeId: inp.id }).net };
  return doc;
}
const sheetOf = (doc: Doc, p = STANDARD_PROFILE) => renderIsoSheet(buildIsometric(doc, 'water', p), p, meta);
const texts = (ops: Op[]) => ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
/** 黒く塗った楕円（床貫通マーク） */
const slabEllipses = (ops: Op[]) => ops.filter((o): o is Extract<Op, { t: 'poly' }> => o.t === 'poly' && o.fill === INK && o.pts.length >= 12);

describe('給水立面図: 床貫通の黒い楕円', () => {
  test('2 階建て: 楕円を描き、凡例に「床貫通」の行', () => {
    const s = sheetOf(twoStory());
    // 図の中の 1 つ＋凡例の見本 1 つ
    expect(slabEllipses(s.ops)).toHaveLength(2);
    expect(texts(s.ops)).toContain('床貫通');
    // 楕円は横長（白黒でも見える黒の塗り）
    const e = slabEllipses(s.ops)[0];
    const xs = e.pts.map((p) => p[0]), ys = e.pts.map((p) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(Math.max(...ys) - Math.min(...ys));
  });
  test('1 階建て（headerHouse）: 楕円も凡例の行も無い', () => {
    const s = sheetOf(headerHouse());
    expect(slabEllipses(s.ops)).toHaveLength(0);
    expect(texts(s.ops)).not.toContain('床貫通');
  });
  test('床貫通があっても全自治体で文字が重ならない・はみ出さない', () => {
    for (const p of BUILTIN_PROFILES) {
      const s = sheetOf(twoStory(), p);
      expect(findTextOverlaps(s), p.name).toEqual([]);
      expect(findTextOutside(s).filter((t) => !t.startsWith('本図は')), p.name).toEqual([]);
    }
  });
});

describe('給水立面図: 給湯器の箱', () => {
  test('給湯器は箱（前・上・横の 3 面の線）で描く', () => {
    const s = sheetOf(headerHouse());
    const faces = s.ops.filter((o): o is Extract<Op, { t: 'poly' }> => o.t === 'poly' && !!o.close && o.pts.length === 4 && !o.fill);
    expect(faces.length).toBeGreaterThanOrEqual(3);
  });
  test('給湯器の箱があっても全自治体で文字が重ならない', () => {
    for (const p of BUILTIN_PROFILES) expect(findTextOverlaps(sheetOf(headerHouse(), p)), p.name).toEqual([]);
  });
});

describe('給湯器の箱の形', () => {
  const faces = (ports: { x: number; y: number }[]) => {
    const s = { width: 297, height: 210, ops: [] as Op[] };
    heaterBox(s, ports, 100, 100, '#d91e18');
    return s.ops.filter((o): o is Extract<Op, { t: 'poly' }> => o.t === 'poly');
  };
  const width = (f: [number, number][]) => Math.max(...f.map((q) => q[0])) - Math.min(...f.map((q) => q[0]));
  test('横に離れた接続口: 前の下辺は接続口の左右', () => {
    const [front] = faces([{ x: 95, y: 100 }, { x: 105, y: 104 }]);
    expect(front.pts[0]).toEqual([95, 100]);
    expect(front.pts[1]).toEqual([105, 104]);
  });
  test('上下に並んだ接続口・近すぎる接続口・接続口なし: 既定の幅（前の面がつぶれない）', () => {
    for (const ports of [[{ x: 100, y: 95 }, { x: 100.5, y: 105 }], [{ x: 100, y: 100 }, { x: 101, y: 100 }], []]) {
      const [front] = faces(ports);
      expect(width(front.pts)).toBeGreaterThan(2.5);
    }
  });
});
