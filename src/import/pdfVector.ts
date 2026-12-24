/**
 * PDF 図面のページから線と文字を取り出す（CAD から出力した PDF は線がデータで入っている）。
 * 画像にしないので、線の位置は PDF の精度のまま。曲線は読まない（壁・基礎は直線で拾う）。
 */
import type { PSeg, PText, VectorPage } from '../model/planRead/sheet';
import type { PStroke } from '../model/planRead/floorArt';
import { pdfDataOptions, type PdfDataOptions } from './pdfOptions';

type Mat = [number, number, number, number, number, number];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const scaleOf = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

export type OpList = { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> };
export type TextItemLike = { str?: string; transform?: number[]; width?: number; height?: number };
/** pdf.js の OPS のうち使うもの */
export type OpCodes = Record<'save' | 'restore' | 'transform' | 'setLineWidth' | 'constructPath' | 'stroke' | 'closeStroke' | 'fillStroke' | 'eoFillStroke' | 'closeFillStroke' | 'closeEOFillStroke' | 'paintFormXObjectBegin' | 'paintFormXObjectEnd', number>;

/** これより多い線は読まない（端末のメモリを守る。住宅の図面 1 枚は数万本） */
export const MAX_PAGE_SEGS = 600_000;
/** 文字だけ読むページの上限（図面一式の PDF） */
export const MAX_TEXT_PAGES = 200;
// constructPath の経路データ（pdf.js の DrawOPS）: 命令の番号 → 続く数値の個数
const MOVE = 0, LINE = 1, CLOSE = 4;
const ARGC = [2, 2, 6, 4, 0];

/** 描画命令の列 → 線分（紙の座標: 左上原点・y 下向き・ポイント）。viewport は pdf.js の viewport.transform（scale 1） */
export function opsToSegments(ops: OpList, OPS: OpCodes, viewport: number[]): PSeg[] {
  const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const closing = new Set([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const out: PSeg[] = [];
  const stack: { m: Mat; lw: number }[] = [];
  let m = viewport as Mat, lw = 1;
  const line = (ax: number, ay: number, bx: number, by: number, w: number) => {
    if (out.length >= MAX_PAGE_SEGS) return;
    const [x1, y1] = apply(m, ax, ay), [x2, y2] = apply(m, bx, by);
    if (Math.abs(x1 - x2) + Math.abs(y1 - y2) > 1e-3) out.push({ x1, y1, x2, y2, w });
  };
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push({ m, lw });
    else if (fn === OPS.restore) { const s = stack.pop(); if (s) ({ m, lw } = s); }
    else if (fn === OPS.transform) m = mul(m, args as unknown as Mat);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push({ m, lw }); if (args?.[0]) m = mul(m, args[0] as Mat); }
    else if (fn === OPS.paintFormXObjectEnd) { const s = stack.pop(); if (s) ({ m, lw } = s); }
    else if (fn === OPS.setLineWidth) lw = Number(args?.[0]) || 0;
    else if (fn === OPS.constructPath) {
      const paint = args?.[0] as number, data = (args?.[1] as ArrayLike<number>[] | undefined)?.[0];
      if (!data || !strokes.has(paint)) continue;
      const w = lw * scaleOf(m);
      let sx = 0, sy = 0, cx = 0, cy = 0, open = false;
      for (let k = 0; k < data.length;) {
        const op = data[k++];
        const n = ARGC[op];
        if (n === undefined) break; // 知らない命令: この経路はここまで
        if (op === MOVE) { sx = cx = data[k]; sy = cy = data[k + 1]; open = true; }
        else if (op === LINE) { line(cx, cy, data[k], data[k + 1], w); cx = data[k]; cy = data[k + 1]; }
        else if (op === CLOSE) { if (open) line(cx, cy, sx, sy, w); cx = sx; cy = sy; }
        else { cx = data[k + n - 2]; cy = data[k + n - 1]; } // 曲線は終点へ移るだけ
        k += n;
      }
      if (closing.has(paint) && open) line(cx, cy, sx, sy, w);
    }
  }
  return out;
}

/** 破線の指定で描いた線を、見えるとおりの短い線に分ける（1 本ずつ描いた破線と同じに扱えるように）。細かすぎるものは分けない */
function dashed(pts: [number, number][], dash: number[]): [number, number][][] {
  const total = dash.reduce((a, v) => a + v, 0);
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  if (total < 0.2 || (len / total) * dash.length > 2000) return [pts];
  const out: [number, number][][] = [];
  let k = 0, left = dash[0], cur: [number, number][] = [pts[0]];
  const cut = () => { if (k % 2 === 0 && cur.length > 1) out.push(cur); };
  for (let i = 1; i < pts.length; i++) {
    let [x, y] = pts[i - 1];
    const [ex, ey] = pts[i];
    for (let rest = Math.hypot(ex - x, ey - y); rest > 1e-6;) {
      const d = Math.min(rest, left);
      if (d > 0) { x += ((ex - x) * d) / rest; y += ((ey - y) * d) / rest; cur.push([x, y]); rest -= d; left -= d; }
      if (left <= 1e-9) { cut(); k = (k + 1) % dash.length; left = dash[k]; cur = [[x, y]]; }
    }
  }
  cut();
  return out;
}

/**
 * 描画命令の列 → 折れ線（紙の座標）。線の色と太さを持ち、曲線は細かい折れ線にする。
 * 建物の中の線を下図に残すためのもの（壁の読み取りは opsToSegments。曲線を入れると壁の見分けが変わるので分けている）
 */
export function opsToStrokes(ops: OpList, OPS: OpCodes & { setStrokeRGBColor?: number; setDash?: number }, viewport: number[]): PStroke[] {
  const strokes = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const closing = new Set([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const out: PStroke[] = [];
  type St = { m: Mat; lw: number; color: string; dash?: number[] };
  const stack: St[] = [];
  let st: St = { m: viewport as Mat, lw: 1, color: '#000000' };
  for (let i = 0; i < ops.fnArray.length && out.length < MAX_PAGE_SEGS; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push(st);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) st = stack.pop() ?? st;
    else if (fn === OPS.transform) st = { ...st, m: mul(st.m, args as unknown as Mat) };
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(st); if (args?.[0]) st = { ...st, m: mul(st.m, args[0] as Mat) }; }
    else if (fn === OPS.setLineWidth) st = { ...st, lw: Number(args?.[0]) || 0 };
    else if (fn === OPS.setDash) { const d = Array.from((args?.[0] ?? []) as ArrayLike<number>, Number); st = { ...st, dash: d.length && d.every((v) => v >= 0) && d.some((v) => v > 0) ? (d.length % 2 ? [...d, ...d] : d) : undefined }; }
    else if (fn === OPS.setStrokeRGBColor) st = { ...st, color: typeof args?.[0] === 'string' ? args[0] : '#000000' };
    else if (fn === OPS.constructPath) {
      const paint = args?.[0] as number, data = (args?.[1] as ArrayLike<number>[] | undefined)?.[0];
      if (!data || !strokes.has(paint)) continue;
      const { m, color } = st, w = st.lw * scaleOf(m), dash = st.dash?.map((v) => v * scaleOf(m));
      let cur: [number, number][] = [], x0 = 0, y0 = 0;
      const flush = () => { if (cur.length > 1) for (const pts of dash ? dashed(cur, dash) : [cur]) out.push({ pts, w, color }); cur = []; };
      const to = (x: number, y: number) => { const p = apply(m, x, y), q = cur[cur.length - 1]; if (!q || Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 1e-3) cur.push(p); x0 = x; y0 = y; };
      for (let k = 0; k < data.length;) {
        const op = data[k++], n = ARGC[op];
        if (n === undefined) break;
        if (op === MOVE) { flush(); to(data[k], data[k + 1]); }
        else if (op === LINE) to(data[k], data[k + 1]);
        else if (op === CLOSE) { if (cur.length > 1) cur.push(cur[0]); }
        else {
          // 3 次・2 次のベジエ曲線
          const [ax, ay] = [x0, y0], c = Array.from({ length: n }, (_, j) => data[k + j]), [ex, ey] = [c[n - 2], c[n - 1]];
          const [b1x, b1y, b2x, b2y] = n === 6 ? c : [ax + (2 / 3) * (c[0] - ax), ay + (2 / 3) * (c[1] - ay), ex + (2 / 3) * (c[0] - ex), ey + (2 / 3) * (c[1] - ey)];
          const len = (Math.hypot(b1x - ax, b1y - ay) + Math.hypot(b2x - b1x, b2y - b1y) + Math.hypot(ex - b2x, ey - b2y)) * scaleOf(m), N = Math.max(3, Math.min(24, Math.ceil(Math.sqrt(len) * 2)));
          for (let j = 1; j <= N; j++) { const t = j / N, u = 1 - t; to(u * u * u * ax + 3 * u * u * t * b1x + 3 * u * t * t * b2x + t * t * t * ex, u * u * u * ay + 3 * u * u * t * b1y + 3 * u * t * t * b2y + t * t * t * ey); }
        }
        k += n;
      }
      if (closing.has(paint) && cur.length > 1) cur.push(cur[0]);
      flush();
    }
  }
  return out;
}

/**
 * 図面を紙に 90° 回して置いた PDF（A3 縦の紙に横長の図面。2026-12-23 大底邸の実物）を、文字が正立する向きに回す角度（0/90/180/270、時計回り）。
 * 文字の行の向き（紙の座標）を文字数で重み付けして多い方を採る。正立が多ければ 0
 */
export function uprightTurn(items: TextItemLike[], viewport: number[]): number {
  const w = [0, 0, 0, 0]; // 右・下・左・上
  for (const it of items) {
    const s = it.str?.trim();
    if (!s || !it.transform) continue;
    const t = it.transform, m = viewport;
    const dx = m[0] * t[0] + m[2] * t[1], dy = m[1] * t[0] + m[3] * t[1];
    const k = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 2) : (dy > 0 ? 1 : 3);
    w[k] += s.length;
  }
  const total = w.reduce((a, b) => a + b, 0);
  const best = w.indexOf(Math.max(...w));
  if (best === 0 || total < 40 || w[best] < total * 0.6) return 0;
  return [0, 270, 180, 90][best];
}

/** 文字（PDF の座標）→ 紙の座標の中心と高さ */
export function textItemsToTexts(items: TextItemLike[], viewport: number[]): PText[] {
  const out: PText[] = [];
  for (const it of items) {
    const s = it.str?.trim();
    if (!s || !it.transform) continue;
    const t = it.transform as Mat;
    const h = it.height || Math.hypot(t[2], t[3]);
    const ux = Math.hypot(t[0], t[1]) || 1;
    // 文字列の中心 = 書き出し位置 + 幅の半分（文字の向き） + 高さの半分（文字の上向き）
    const cx = t[4] + ((it.width ?? 0) / 2) * (t[0] / ux) + (h / 2) * (-t[1] / ux);
    const cy = t[5] + ((it.width ?? 0) / 2) * (t[1] / ux) + (h / 2) * (t[0] / ux);
    const [x, y] = apply(viewport as Mat, cx, cy);
    out.push({ x, y, h, s });
  }
  return out;
}

type PdfJs = { getDocument(src: { data: Uint8Array } & Partial<PdfDataOptions>): { promise: Promise<PdfDocLike>; destroy(): unknown }; OPS: Record<string, number> };
type PdfDocLike = { numPages: number; getPage(n: number): Promise<PdfPageLike> };
type PdfPageLike = { rotate?: number; cleanup?(): unknown; getViewport(o: { scale: number; rotation?: number }): { width: number; height: number; transform: number[] }; getOperatorList(): Promise<OpList>; getTextContent(): Promise<{ items: unknown[] }> };

/** PDF のページ（先頭から maxPages まで）を線と文字にする。lib は pdf.js（省略時はブラウザ用を読み込む。テストでは Node 用を渡す） */
/**
 * keep: 文字だけ見て、線も読むページか（図面リスト・仕様書・日影図など読まないページは線を読まない。枚数の多い図面一式でも軽く）。
 * maxPages は線を読むページの数の上限
 */
export async function readVectorPages(data: ArrayBuffer, lib?: unknown, maxPages = Infinity, keep?: (texts: PText[]) => boolean, info?: { total?: number }): Promise<VectorPage[]> {
  const pdfjs = (lib ?? (await import('./pdf')).pdfjsLib) as PdfJs;
  const task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)), ...pdfDataOptions() });
  try {
    const doc = await task.promise;
    if (info) info.total = doc.numPages;
    const pages: VectorPage[] = [];
    let withLines = 0;
    for (let n = 1; n <= doc.numPages && (keep ? n <= MAX_TEXT_PAGES : n <= maxPages); n++) {
      const page = await doc.getPage(n);
      const vp0 = page.getViewport({ scale: 1 });
      const items = (await page.getTextContent()).items as TextItemLike[];
      // 横に寝かせて置いた図面は、文字が正立する向きに回して読む（下敷きも同じ向きに回す: pdf.ts の render）
      const turn = uprightTurn(items, vp0.transform);
      const vp = turn ? page.getViewport({ scale: 1, rotation: ((page.rotate ?? 0) + turn) % 360 }) : vp0;
      const texts = textItemsToTexts(items, vp.transform);
      const want = (!keep || keep(texts)) && withLines < maxPages;
      if (want) withLines++;
      const segs = want ? opsToSegments(await page.getOperatorList(), pdfjs.OPS as OpCodes, vp.transform) : [];
      pages.push({ widthPt: vp.width, heightPt: vp.height, segs, texts, ...(turn ? { turn } : {}), ...(segs.length >= MAX_PAGE_SEGS ? { truncated: true } : {}), ...(want ? {} : { skipped: true }) });
      page.cleanup?.(); // 描画命令の控えを手放す（枚数が多いとメモリを圧迫する）
    }
    return pages;
  } finally {
    void task.destroy();
  }
}

/** 1 ページだけ読む（n は 1 から） */
export async function readVectorPage(data: ArrayBuffer, n: number, lib?: unknown): Promise<VectorPage> {
  const pages = await readVectorPages(data, lib);
  if (!pages[n - 1]) throw new Error('ページがありません');
  return pages[n - 1];
}
