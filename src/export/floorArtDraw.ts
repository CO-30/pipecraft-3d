/**
 * 平面図の下図に、取り込んだ図面の線（壁・建具・階段・設備・家具）を描く。給水平面図・排水平面図で共通に使える。
 * 図面に無いもの（使う人が足した壁・器具）だけ、壁の 2 本線と器具の形で補う
 */
import type { WorldArt } from '../model/floorArt';
import { textRects, type LabelPlacer } from './labelLayout';
import type { Sheet } from './sheet';
import { INK } from './waterSymbols';

type P = { x: number; y: number };
/** 線の太さ（用紙 mm） */
const THIN = 0.09, BOLD = 0.16;

/** 線と文字（階段の番号・PS）を描く。管や器具の文字は、残した文字に重ねず、なるべく線の少ない所に置かせる */
export function drawFloorArt(sheet: Sheet, placer: LabelPlacer, art: WorldArt, X: (x: number) => number, Y: (y: number) => number, scale: number): void {
  const on = (l: P[]) => l.map((p): [number, number] => [X(p.x), Y(p.y)]);
  for (const [l, w] of [[art.thin, THIN], [art.bold, BOLD]] as const) if (l.length) {
    const lines = l.map(on);
    sheet.ops.push({ t: 'strokes', lines, w, color: INK });
    placer.shade(lines);
  }
  for (const m of art.marks) {
    const size = Math.min(2.2, Math.max(1.1, m.h / scale)), op = { t: 'text' as const, x: X(m.x), y: Y(m.y) + size * 0.36, s: m.s, size, anchor: 'middle' as const, color: INK };
    sheet.ops.push(op);
    for (const r of textRects(op, 0.1)) placer.block(r);
  }
}

/** 下図の線で描かれている壁か（壁の厚みの中に、壁と同じ向きの線が半分以上ある） */
export function wallDrawn(art: WorldArt, w: { a: P; b: P; t: number }): boolean {
  const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  if (L < 1) return true;
  const ux = (w.b.x - w.a.x) / L, uy = (w.b.y - w.a.y) / L, reach = w.t / 2 + 80, N = Math.max(4, Math.ceil(L / 150)), hit = new Uint8Array(N);
  for (const l of [...art.bold, ...art.thin]) for (let i = 1; i < l.length; i++) {
    const s = (p: P) => (p.x - w.a.x) * ux + (p.y - w.a.y) * uy, d = (p: P) => Math.abs((p.x - w.a.x) * uy - (p.y - w.a.y) * ux);
    if (d(l[i - 1]) > reach || d(l[i]) > reach) continue;
    const s1 = s(l[i - 1]), s2 = s(l[i]), lo = Math.min(s1, s2), hi = Math.max(s1, s2);
    if (hi - lo < 40) continue; // 柱・下地の短い線は壁の線に数えない
    for (let k = Math.max(0, Math.ceil((lo / L) * N - 0.5)); k < N && ((k + 0.5) / N) * L <= hi; k++) hit[k] = 1;
  }
  return hit.reduce((a, v) => a + v, 0) >= N * 0.5;
}

/** 読み取った位置からこれより離れた器具は、動かしたもの・足したものとみなす（mm） */
const MOVED = 700;
/** 器具の形が下図に描かれているか。図面から読んだ場所にある器具は、中に線があれば描かれている。それ以外（動かした・足した器具）は、外形の中いっぱいに形があるときだけ（階段の段や床の線を器具の形と間違えない） */
export function fixtureDrawn(art: WorldArt, corners: P[], type?: string): boolean {
  const xs = corners.map((c) => c.x), ys = corners.map((c) => c.y), m = 60;
  const x1 = Math.min(...xs) - m, x2 = Math.max(...xs) + m, y1 = Math.min(...ys) - m, y2 = Math.max(...ys) + m;
  let len = 0, [lx, ly, hx, hy] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of [...art.thin, ...art.bold]) {
    if (!l.every((p) => p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2)) continue;
    for (const p of l) { lx = Math.min(lx, p.x); hx = Math.max(hx, p.x); ly = Math.min(ly, p.y); hy = Math.max(hy, p.y); }
    for (let i = 1; i < l.length; i++) len += Math.hypot(l[i].x - l[i - 1].x, l[i].y - l[i - 1].y);
  }
  if (len < (x2 - x1 + y2 - y1) * 0.8) return false;
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  if (art.fx.some((f) => f.t === type && Math.hypot(f.x - cx, f.y - cy) < MOVED)) return true;
  return hx - lx >= (x2 - x1 - 2 * m) * 0.6 && hy - ly >= (y2 - y1 - 2 * m) * 0.6;
}
