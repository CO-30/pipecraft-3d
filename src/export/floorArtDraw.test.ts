import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { STANDARD_PROFILE } from '../model/municipality';
import { addWall } from '../model/building';
import type { Doc } from '../model/doc';
import { opsToStrokes, type OpCodes } from '../import/pdfVector';
import { insetSheet } from '../forms/nanbuSheets';
import { sheetsToDxf } from './dxf';
import { fixtureDrawn, wallDrawn } from './floorArtDraw';
import { at, findTextOverlaps, LabelPlacer } from './labelLayout';
import { drawSheetOnPage, sheetToSvg, type Op, type Sheet } from './sheet';
import { headerHouse, withArt } from './testWaterHouse';
import { renderWaterPlanSheet } from './waterPlanSheet';

const meta = { siteName: 'テスト工事', date: new Date(2026, 11, 1) };
const strokes: Sheet = { width: 420, height: 297, ops: [{ t: 'strokes', lines: [[[10, 20], [30, 20]], [[40, 50], [60, 50], [60, 70]]], w: 0.2, color: '#1a1a1a' }] };

describe('たくさんの線を 1 つで描く命令（strokes）', () => {
  it('SVG は 1 つの path', () => {
    const svg = sheetToSvg(strokes);
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).toContain('d="M10 20L30 20M40 50L60 50L60 70"');
  });
  it('PDF でも同じ所に描かれる（pdf.js で読み戻す）', async () => {
    const doc = await PDFDocument.create(), page = doc.addPage([(420 * 72) / 25.4, (297 * 72) / 25.4]);
    drawSheetOnPage(page, undefined as never, strokes, { x: 0, top: 0, w: page.getWidth(), h: page.getHeight() });
    const pdf = await pdfjs.getDocument({ data: await doc.save() }).promise, p = await pdf.getPage(1);
    const out = opsToStrokes(await p.getOperatorList(), pdfjs.OPS as unknown as OpCodes, p.getViewport({ scale: 1 }).transform);
    const mm = out.map((s) => s.pts.map(([x, y]) => [Math.round((x * 25.4) / 72), Math.round((y * 25.4) / 72)]));
    expect(mm).toEqual([[[10, 20], [30, 20]], [[40, 50], [60, 50], [60, 70]]]);
    expect(out[0].color).toBe('#1a1a1a');
  });
  it('DXF（CAD）でも線になる', () => {
    const s = new TextDecoder('ascii').decode(sheetsToDxf([strokes]).bytes);
    expect(s).toMatch(/\nLINE\r?\n/);
    expect(s).toMatch(/\n(LW)?POLYLINE\r?\n/);
  });
  it('公式様式の枠へ縮めて貼るとき、範囲に入る線だけ写す', () => {
    const dst = { ...strokes, ops: [] as Op[] };
    insetSheet(dst, strokes, { x: 0, y: 0, w: 35, h: 35 }, { x: 0, y: 0, w: 70, h: 70 });
    const op = dst.ops.find((o) => o.t === 'strokes') as Extract<Op, { t: 'strokes' }>;
    expect(op.lines).toHaveLength(1);
    expect(op.lines[0][1][0] - op.lines[0][0][0]).toBeGreaterThan(20); // 拡大されている
  });
});

describe('PDF の曲線・太さ・色を読む（opsToStrokes）', () => {
  it('円の曲線は細かい折れ線になり、半径がずれない。太さは縮尺を掛けた紙の太さ', async () => {
    const { rgb } = await import('pdf-lib');
    const doc = await PDFDocument.create(), page = doc.addPage([200, 200]);
    page.drawCircle({ x: 100, y: 100, size: 40, borderWidth: 2, borderColor: rgb(1, 0, 0) });
    const pdf = await pdfjs.getDocument({ data: await doc.save() }).promise, p = await pdf.getPage(1);
    const out = opsToStrokes(await p.getOperatorList(), pdfjs.OPS as unknown as OpCodes, p.getViewport({ scale: 1 }).transform);
    const pts = out.flatMap((s) => s.pts);
    expect(pts.length).toBeGreaterThan(20);
    for (const [x, y] of pts) expect(Math.abs(Math.hypot(x - 100, y - 100) - 40)).toBeLessThan(0.2);
    expect(out[0]).toMatchObject({ w: 2, color: '#ff0000' });
  });
});

const count = (sh: Sheet, t: Op['t'], w?: number) => sh.ops.filter((o) => o.t === t && (w === undefined || (o as { w?: number }).w === w)).length;

describe('破線の指定で描いた線', () => {
  it('見えるとおりの短い線に分ける（1 本ずつ描いた破線と同じ見分け方ができる）', async () => {
    const doc = await PDFDocument.create(), page = doc.addPage([200, 200]);
    page.drawLine({ start: { x: 10, y: 100 }, end: { x: 40, y: 100 }, thickness: 1, dashArray: [4, 2] });
    page.drawLine({ start: { x: 10, y: 50 }, end: { x: 40, y: 50 }, thickness: 1 });
    const p = await (await pdfjs.getDocument({ data: await doc.save() }).promise).getPage(1);
    const out = opsToStrokes(await p.getOperatorList(), pdfjs.OPS as unknown as OpCodes, p.getViewport({ scale: 1 }).transform).map((s) => s.pts.map(([x]) => Math.round(x * 10) / 10));
    expect(out).toEqual([[10, 14], [16, 20], [22, 26], [28, 32], [34, 38], [10, 40]]);
  });
});

describe('給水平面図の下図に、取り込んだ図面の線を使う', () => {
  it('既定は元の図面の線。「壁と器具だけ」「空白」に切り替えると描かない。線の無い工事は今までどおり壁の 2 本線', () => {
    const plain = headerHouse(), doc = withArt(plain), draw = (d: Doc, inside?: 'walls' | 'blank' | 'drawing') => renderWaterPlanSheet(d, STANDARD_PROFILE, { ...meta, ...(inside ? { inside } : {}) })!;
    const art = draw(doc);
    expect(count(art, 'strokes')).toBe(2);
    expect(count(art, 'line', 0.18)).toBe(0);
    expect(art.ops.some((o) => o.t === 'text' && o.s === 'UP')).toBe(true);
    expect(findTextOverlaps(art)).toEqual([]);
    for (const k of ['walls', 'blank'] as const) expect(count(draw(doc, k), 'strokes')).toBe(0);
    expect(count(draw(plain), 'strokes')).toBe(0);
    expect(count(draw(plain), 'line', 0.18)).toBeGreaterThan(0);
  });
  it('図面に無い、あとから足した壁は 2 本線で描く', () => {
    const doc = withArt(headerHouse()), f = doc.building.floors[0].id, xs = Object.values(doc.building.corners).map((p) => p.x), ys = Object.values(doc.building.corners).map((p) => p.y);
    const y = (Math.min(...ys) + Math.max(...ys)) / 2, added = { ...doc, building: addWall(doc.building, f, { x: Math.min(...xs), y }, { x: Math.max(...xs), y }, { kind: 'interior' }).b };
    expect(count(renderWaterPlanSheet(added, STANDARD_PROFILE, meta)!, 'line', 0.18)).toBeGreaterThan(0);
  });
  it('壁が下図にあるか: 同じ向きの線が半分以上。直角の線・短い線だけでは無いとみなす', () => {
    const w = { a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, t: 120 }, art = (thin: { x: number; y: number }[][]) => ({ thin, bold: [], marks: [], fx: [] });
    expect(wallDrawn(art([[{ x: 0, y: 60 }, { x: 2000, y: 60 }]]), w)).toBe(true);
    expect(wallDrawn(art([[{ x: 0, y: 60 }, { x: 1000, y: 60 }]]), w)).toBe(false);
    expect(wallDrawn(art(Array.from({ length: 40 }, (_, i) => [{ x: i * 75, y: -60 }, { x: i * 75, y: 60 }])), w)).toBe(false);
  });
  it('器具が下図にあるか: 外形の中に形があれば有り。動かした先に線が無ければ無し', () => {
    const box = (x: number) => [{ x, y: 0 }, { x: x + 600, y: 0 }, { x: x + 600, y: 500 }, { x, y: 500 }];
    const art = { thin: [[...box(0), box(0)[0]]], bold: [], marks: [], fx: [] };
    expect(fixtureDrawn(art, box(0))).toBe(true);
    expect(fixtureDrawn(art, box(3000))).toBe(false);
    // 図面から読んだ場所の器具は、一部だけの線でもそのまま使う。種類の違う器具・動かした器具は形を足す
    const part = { thin: [[{ x: 0, y: 0 }, { x: 250, y: 0 }, { x: 250, y: 450 }, { x: 0, y: 450 }, { x: 0, y: 0 }]], bold: [], marks: [], fx: [{ t: 'kitchen', x: 300, y: 400 }] };
    expect(fixtureDrawn(part, box(0), 'kitchen')).toBe(true);
    expect(fixtureDrawn(part, box(0), 'toilet')).toBe(false);
    // 端に寄った細かい線（段差の記号など）だけなら、器具の形ではない
    const hatch = Array.from({ length: 12 }, (_, i) => [{ x: 3000 + i * 10, y: 0 }, { x: 3010 + i * 10, y: 100 }]);
    expect(fixtureDrawn({ thin: hatch, bold: [], marks: [], fx: [] }, box(3000))).toBe(false);
  });
});

describe('文字は下図の線の少ない所へ', () => {
  it('同じ条件の置き場所なら、線の無い方を選ぶ', () => {
    const p = new LabelPlacer({ width: 100, height: 100, ops: [] }, { x1: 0, y1: 0, x2: 100, y2: 100 });
    p.shade(Array.from({ length: 20 }, (_, i): [number, number][] => [[10, 20 + i * 0.5], [30, 20 + i * 0.5]]));
    const c = p.place([at(12, 24, { s: 'PB13', size: 2 }), at(60, 24, { s: 'PB13', size: 2 }, 'start', 1)])!;
    expect(c.texts[0].x).toBe(60); // 線の上より、少し条件の悪い空いた所
  });
});
