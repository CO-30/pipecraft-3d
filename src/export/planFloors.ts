/**
 * 各階の平面図の並べ方（いまは給水平面図で使う。排水平面図でも使える形）。
 * column: 2 階を 1 階のすぐ下に（2026-12-24 ユーザーが「正解」とした受理図の並び）。同じ x は紙の上でも同じ横位置。
 * row: 上の階を左に（南風原町で受理された実物の並び）。工事ごとに選べる（doc.site.planFloors）。
 */
import { segHitsRect, type Rect } from './labelLayout';

export type FloorArrange = 'column' | 'row';
/** 1 つの階の図の範囲（実寸 mm） */
export type FloorBox = { minX: number; minY: number; maxX: number; maxY: number };

/**
 * 縦に並べたときの各階の図の左上（用紙 mm）。1/n の縮尺で area に収まり、reserved（枠・凡例・表題欄）に重ならない左右の位置を探す。
 * shapes: 各階の図の線（実寸 mm の折れ線）。reserved に重ならないかは、図の範囲ではなくこの線で調べる（範囲の角の空いている所に題名や枠が来てよい）。
 * 収まらなければ null
 */
export function fitColumn(boxes: FloorBox[], n: number, area: Rect, reserved: Rect[], gap: number, shapes: { x: number; y: number }[][][]): { x: number; y: number }[] | null {
  const x0 = Math.min(...boxes.map((p) => p.minX)), w = (Math.max(...boxes.map((p) => p.maxX)) - x0) / n;
  const hs = boxes.map((p) => (p.maxY - p.minY) / n), h = hs.reduce((s, x) => s + x, 0) + gap * (boxes.length - 1);
  if (h > area.y2 - area.y1 || w > area.x2 - area.x1) return null;
  const mid = (area.x1 + area.x2 - w) / 2, lefts: number[] = [mid];
  for (let x = area.x1; x + w <= area.x2 + 1e-6; x += 4) lefts.push(x);
  lefts.sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));
  for (const top of [(area.y1 + area.y2 - h) / 2, area.y1, area.y2 - h]) for (const left of lefts) {
    let y = top;
    const at = boxes.map((p, i) => { const o = { x: left + (p.minX - x0) / n, y }; y += hs[i] + gap; return o; });
    const hits = at.some((o, i) => shapes[i].some((l) => {
      const q = l.map((v) => ({ x: o.x + (v.x - boxes[i].minX) / n, y: o.y + (boxes[i].maxY - v.y) / n }));
      return q.some((v, k) => k > 0 && reserved.some((r) => segHitsRect({ x1: q[k - 1].x, y1: q[k - 1].y, x2: v.x, y2: v.y }, r)));
    }));
    if (!hits) return at;
  }
  return null;
}
