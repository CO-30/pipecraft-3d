/** PDF 図面のページを画像にする（pdf.js を必要な時だけ読み込む） */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { MAX_UNDERLAY_PX, detectDrawingScale, paperMmPerPx } from '../model/underlay';
import { toRaster, type Raster } from './image';
import type { PStroke } from '../model/planRead/floorArt';
import { pdfDataOptions } from './pdfOptions';
import { opsToStrokes, type OpCodes } from './pdfVector';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
/** worker を設定済みの pdf.js（線を読む pdfVector でも同じものを使う） */
export const pdfjsLib = pdfjs;

/** paperMmPerPx: 画像 1px が紙の何 mm か。scaleHint: 図面の文字から読めた縮尺（1/n の n） */
export type PdfRaster = Raster & { paperMmPerPx: number; scaleHint?: number };
export type PdfDoc = { pages: number; render(page: number, maxPx?: number, turn?: number): Promise<PdfRaster>; /** 線を色・太さ・曲線ごと読む（紙の座標） */ strokes(page: number, turn?: number): Promise<PStroke[]>; destroy(): void };

export async function openPdf(data: ArrayBuffer): Promise<PdfDoc> {
  const task = pdfjs.getDocument({ data: new Uint8Array(data), ...pdfDataOptions() });
  const doc = await task.promise;
  return {
    pages: doc.numPages,
    async render(n, maxPx = MAX_UNDERLAY_PX, turn = 0) {
      const page = await doc.getPage(n);
      // turn: 横に寝かせて置いた図面を読み取りと同じ向きに回す（pdfVector の uprightTurn）
      const rotation = (page.rotate + turn) % 360;
      const v1 = page.getViewport({ scale: 1, rotation });
      const viewport = page.getViewport({ scale: Math.min(4, maxPx / Math.max(v1.width, v1.height)), rotation });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      // 保存の上限に合わせて縮むことがあるので、できあがった画像の大きさで紙の寸法を割る
      const r = toRaster(canvas);
      // v1 の大きさは UserUnit を掛けた後のポイント数（pdf.js の viewport が掛けている）
      const paper = paperMmPerPx(Math.max(v1.width, v1.height), Math.max(r.widthPx, r.heightPx));
      let scaleHint: number | undefined;
      try {
        const text = await page.getTextContent();
        scaleHint = detectDrawingScale(text.items.map((i) => ('str' in i ? i.str : '')));
      } catch { /* 文字を読めない PDF（スキャン等）は仮の縮尺で置く */ }
      return { ...r, paperMmPerPx: paper, scaleHint };
    },
    async strokes(n, turn = 0) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1, rotation: (page.rotate + turn) % 360 });
      return opsToStrokes(await page.getOperatorList(), pdfjs.OPS as unknown as OpCodes, vp.transform);
    },
    destroy: () => void task.destroy(),
  };
}
