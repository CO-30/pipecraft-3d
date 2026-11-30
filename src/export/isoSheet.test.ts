import { describe, expect, test } from 'vitest';
import { addFloor, emptyBuilding } from '../model/building';
import type { Doc } from '../model/doc';
import { addPolyline, emptyNetwork } from '../model/network';
import { placeFixture, portNodes } from '../model/fixtures';
import { BUILTIN_PROFILES, STANDARD_PROFILE } from '../model/municipality';
import { buildIsometric } from '../model/isometric';
import { buildProfile, extractRoute } from '../model/profileDrawing';
import { drawIsometric, renderIsoSheet, renderIsoSvg } from './isoSheet';
import { renderProfileSheet, renderProfileSvg } from './profileSheet';
import { sheetToSvg, type Sheet } from './sheet';
import { headerHouse } from './testWaterHouse';

const v = (x: number, y: number, z = 0) => ({ x, y, z });
const meta = { siteName: 'テスト工事', date: new Date(2026, 10, 10) };

function waterDoc() {
  const b1 = addFloor(emptyBuilding(), { height: 3000 });
  let doc: Doc = { building: b1.b, network: emptyNetwork(), fixtures: {}, site: { designGL: -300 } };
  const m = placeFixture(doc, b1.floorId, 'waterMeter', { x: 0, y: 0 }); doc = m.doc;
  const out = portNodes(doc.network, m.fixtureId!).find((n) => n.portId === 'out')!;
  const t = placeFixture(doc, b1.floorId, 'faucet', { x: 4000, y: 2000 }); doc = t.doc;
  const p = portNodes(doc.network, t.fixtureId!)[0];
  const r = addPolyline(doc.network, [out.pos, v(4000, 0, out.pos.z), v(4000, 2000, out.pos.z), p.pos], { system: 'water', diameter: 20, material: 'HI' }, { startNodeId: out.id, endNodeId: p.id });
  return { ...doc, network: r.net };
}
function drainDoc() {
  let doc: Doc = { building: addFloor(emptyBuilding(), { height: 3000 }).b, network: emptyNetwork(), fixtures: {}, site: { designGL: 0 } };
  const f = doc.building.floors[0].id;
  const m1 = placeFixture(doc, f, 'manholeSewage', { x: 0, y: 0 }); doc = m1.doc;
  const m2 = placeFixture(doc, f, 'publicSewage', { x: 5000, y: 0 }); doc = m2.doc;
  const p1 = portNodes(doc.network, m1.fixtureId!)[0], p2 = portNodes(doc.network, m2.fixtureId!)[0];
  const r = addPolyline(doc.network, [p1.pos, p2.pos], { system: 'sewage', diameter: 100, material: 'VU' }, { startNodeId: p1.id, endNodeId: p2.id });
  return { doc: { ...doc, network: r.net }, outlet: p2.id };
}

describe('アイソメ図の描画', () => {
  test('給水のアイソメ図: 管種口径×長さ、器具名、高さ、凡例、NO SCALE', () => {
    const iso = buildIsometric(waterDoc(), 'water', STANDARD_PROFILE);
    const svg = renderIsoSvg(iso, STANDARD_PROFILE, { ...meta, title: '立面図（展開図）' });
    // 曲がりで続く同じ管は 1 本として長さの合計を書く（3.9 + 2.0 + 立ち上がり 0.9。2026-11-18 見やすさの改善）
    expect(svg).toContain('HI20×6.8');
    expect(svg).not.toContain('HI20×3.9');
    expect(svg).toContain('水道メーター');
    expect(svg).toContain('水栓（壁付）');
    expect(svg).toContain('NO SCALE');
    expect(svg).toContain('給水');
    expect(svg).toContain('stroke="#d91e18"');
    expect(svg).toMatchSnapshot();
  });
  test('drawIsometric は与えた枠に収める（線が枠の外へ出ない）', () => {
    const iso = buildIsometric(waterDoc(), 'water', STANDARD_PROFILE);
    const sheet: Sheet = { width: 210, height: 297, ops: [] };
    drawIsometric(sheet, iso, STANDARD_PROFILE, { x: 20, y: 20, w: 170, h: 100 });
    const lines = sheet.ops.filter((o) => o.t === 'line') as { x1: number; y1: number; x2: number; y2: number }[];
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) { expect(x).toBeGreaterThanOrEqual(19); expect(x).toBeLessThanOrEqual(191); expect(y).toBeGreaterThanOrEqual(19); expect(y).toBeLessThanOrEqual(121); }
  });
  test('沖縄市の縦断図は上半分に排水のアイソメ図を描く', () => {
    const { doc, outlet } = drainDoc();
    const p = BUILTIN_PROFILES.find((x) => x.id === 'okinawa-city')!;
    const r = extractRoute(doc.network, outlet);
    const m = buildProfile(doc, 'route' in r ? r.route : [], p, '排水設備 縦断図');
    const iso = buildIsometric(doc, 'drain', p);
    const svg = renderProfileSvg(m, meta, iso);
    expect(svg).toContain('VU100×5.0'); // アイソメのラベル
    expect(svg).toContain('立面図（展開図）');
    // standard（drainageIsometric: false）では描かない
    const m2 = buildProfile(doc, 'route' in r ? r.route : [], STANDARD_PROFILE, '排水設備 縦断図');
    expect(renderProfileSvg(m2, meta, iso)).not.toContain('VU100×5.0');
  });
  test('A4 縦・沖縄市: アイソメ枠は、図の上の桝名（縦書き）や縦断図と重ならない', () => {
    const { doc, outlet } = drainDoc();
    const p = BUILTIN_PROFILES.find((x) => x.id === 'okinawa-city')!;
    const r = extractRoute(doc.network, outlet);
    const m = buildProfile(doc, 'route' in r ? r.route : [], p, '排水設備 縦断図');
    const iso = buildIsometric(doc, 'drain', p);
    const sheet = renderProfileSheet(m, meta, iso);
    const lines = sheet.ops.filter((o) => o.t === 'line' || o.t === 'poly' || o.t === 'circle' || o.t === 'text') as Array<{ t: string; y?: number; y1?: number; y2?: number; cy?: number; pts?: [number, number][]; rotate?: number; s?: string; size?: number }>;
    // アイソメの線（w=0.5）。表題欄そばの凡例（下端 60mm）は除く
    const isoMaxY = Math.max(...sheet.ops.filter((o) => o.t === 'line' && 'x1' in o && (o as { w?: number }).w === 0.5 && (o as { y1: number }).y1 < sheet.height - 60).map((o) => Math.max((o as { y1: number }).y1, (o as { y2: number }).y2)));
    // 縦書きの桝名は y から上へ（文字数 × size）伸びる
    const names = lines.filter((o) => o.t === 'text' && o.rotate === -90 && o.s?.startsWith('NO.')) as Array<{ y: number; s: string; size: number }>;
    expect(names.length).toBeGreaterThan(0);
    const nameTop = Math.min(...names.map((n) => n.y - n.s.length * n.size));
    expect(isoMaxY).toBeLessThan(nameTop);
    // 桝名は確保した高さ（48mm）に収まる
    for (const n of names) expect(n.s.length * n.size).toBeLessThanOrEqual(48);
  });
  test('給水の凡例に「市配水管」は出さない（図に無い）。既設の給水管は青', () => {
    const d = waterDoc();
    const seg = Object.values(d.network.segments)[0];
    const d2 = { ...d, network: { ...d.network, segments: { ...d.network.segments, [seg.id]: { ...seg, existing: true } } } };
    const svg = renderIsoSvg(buildIsometric(d2, 'water', STANDARD_PROFILE), STANDARD_PROFILE, { ...meta, title: 't' });
    expect(svg).not.toContain('市配水管');
    expect(svg).toContain('stroke="#1d4ed8"');
    expect(svg).toContain('既設');
  });
  test('沖縄市の給水アイソメ: 右上に 受付番号・水道番号・縮尺。公共桝は新設なら赤・既設なら青、凡例に市下水管は出さない', () => {
    const p = BUILTIN_PROFILES.find((x) => x.id === 'okinawa-city')!;
    const svg = renderIsoSvg(buildIsometric(waterDoc(), 'water', p), p, { ...meta, title: '立面図（展開図）' });
    expect(svg).toContain('受付番号');
    expect(svg).toContain('水道番号');
    const { doc } = drainDoc();
    const dsvg = renderIsoSvg(buildIsometric(doc, 'drain', p), p, { ...meta, title: 't' });
    expect(dsvg).not.toContain('市下水管');
    expect(dsvg).not.toMatch(/<circle[^>]*stroke="#1f2328"/);
  });
  test('renderIsoSheet は用紙 1 枚', () => {
    const iso = buildIsometric(waterDoc(), 'water', STANDARD_PROFILE);
    const sheet = renderIsoSheet(iso, STANDARD_PROFILE, { ...meta, title: 't' });
    expect(sheetToSvg(sheet)).toContain('viewBox="0 0 420 297"');
  });
});

describe('給湯の線（実物の凡例: 給水＝実線・給湯＝一点鎖線）', () => {
  test('給湯は給水と同じ色の一点鎖線で描き、青（既設の色）を使わない', () => {
    const sheet = renderIsoSheet(buildIsometric(headerHouse(), 'water', STANDARD_PROFILE), STANDARD_PROFILE, { siteName: 't', date: new Date(2026, 11, 1), title: '立面図（展開図）' });
    const lines = sheet.ops.filter((o) => o.t === 'line') as { x1: number; y1: number; x2: number; y2: number; color?: string }[];
    expect(lines.some((l) => l.color === STANDARD_PROFILE.colors.existing)).toBe(false);
    expect(lines.filter((l) => l.color === STANDARD_PROFILE.colors.newWork && Math.abs(Math.hypot(l.x2 - l.x1, l.y2 - l.y1) - 0.3) < 0.01).length).toBeGreaterThan(5);
  });
});
