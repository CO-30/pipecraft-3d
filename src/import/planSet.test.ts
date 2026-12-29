import { PDFDocument } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { MAX_TEXT_PAGES } from './pdfVector';
import { readPlanInputs, sheetPlacement } from './planSet';
import { pxToWorld } from '../model/underlay';
import { rotatePage, toWorldX, toWorldY } from '../model/planRead/sheet';

describe('図面一式の PDF を読む（readPlanInputs）', () => {
  it(`${MAX_TEXT_PAGES} ページを超える分は読まず、読まなかったページを知らせる（黙って捨てない）`, async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < MAX_TEXT_PAGES + 2; i++) doc.addPage([200, 200]);
    const b = await doc.save();
    const r = await readPlanInputs([{ name: '一式.pdf', data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }], pdfjs);
    expect(r.unread).toEqual([`一式.pdf の p${MAX_TEXT_PAGES + 1}〜p${MAX_TEXT_PAGES + 2}（2 ページ）`]);
  }, 60_000);
});

describe('回して合わせた配置図を下に敷く（sheetPlacement）', () => {
  it('紙の点が、回した紙で合わせた位置と同じ所に敷かれる（90°・180°・270°・回さない）', () => {
    const W = 842, H = 595, toWorld = { ox: 120, oy: 480, k: 35.28 }, ppt = 2; // 1pt = 2px の画像
    const pg = { widthPt: W, heightPt: H, segs: [{ x1: 100, y1: 50, x2: 700, y2: 400, w: 0.2 }], texts: [] };
    for (const turn of [undefined, 90, 180, 270] as const) {
      const rp = turn ? rotatePage(pg, turn) : pg;
      const u = { ...sheetPlacement({ toWorld, ...(turn ? { turn } : {}) }, W, H), mmPerPx: toWorld.k / ppt, widthPx: W * ppt, heightPx: H * ppt };
      for (const [i, j] of [[0, 0], [1, 1]] as const) {
        const want = { x: toWorldX(toWorld, i ? rp.segs[0].x2 : rp.segs[0].x1), y: toWorldY(toWorld, j ? rp.segs[0].y2 : rp.segs[0].y1) };
        const got = pxToWorld(u, { x: (i ? pg.segs[0].x2 : pg.segs[0].x1) * ppt, y: (j ? pg.segs[0].y2 : pg.segs[0].y1) * ppt });
        expect(Math.hypot(got.x - want.x, got.y - want.y), `${turn ?? 0}°`).toBeLessThan(1e-6);
      }
    }
  });
});
