/**
 * 平面図の立水栓・散水栓の記号を、図面の凡例（「立水栓」の行の □○）と同じ形のものとして読む（2026-12-23 大底邸）。
 * 記号の大きさは凡例と違うことがある（図は縮尺どおり・凡例は小さく描く）ので、四角と円の大きさ・離れの割合で見分ける。純粋関数。
 */
import type { Vec2 } from '../building';
import { circleNear, findBoxes, isFaucet } from './siteRead';
import type { VectorPage } from './sheet';

const LABEL = /^(立水栓|散水栓)$/;
/** 凡例の文字の左、記号を探す幅と行の高さ(pt)・凡例の四角の大きさの範囲(pt) */
const LEGEND_LEFT = 60, LEGEND_ROW = 3.5, LEGEND_SIZES = [3, 4, 5.2, 6.8, 9];
/** 図の記号の大きさ（凡例の何倍か） */
const SCALES = [1, 1.3, 1.6, 2, 2.5];

/** 立水栓の位置（紙の座標 pt。四角の中心） */
export function readFaucetSymbols(page: VectorPage): Vec2[] {
  for (const t of page.texts) {
    if (!LABEL.test(t.s.normalize('NFKC').replace(/\s+/g, ''))) continue;
    const row = page.segs.filter((s) => [s.x1, s.x2].every((x) => x < t.x && x > t.x - LEGEND_LEFT) && [s.y1, s.y2].every((y) => Math.abs(y - t.y) < LEGEND_ROW * 1.5));
    const box = findBoxes(row, LEGEND_SIZES).find((b) => Math.abs(b.cy - t.y) < LEGEND_ROW && !b.cross);
    const c = box && circleNear(row, box, box.size * 2);
    if (!box || !c) continue;
    const r = c.r / box.size, off = Math.hypot(c.c.x - box.cx, c.c.y - box.cy) / box.size;
    // 横に付いた円だけ（四角の中の円は、枠に入れた別の記号）
    if (off < 0.6) continue;
    const out: Vec2[] = [];
    for (const b of findBoxes(page.segs, SCALES.map((k) => k * box.size))) {
      if (Math.hypot(b.cx - box.cx, b.cy - box.cy) < box.size || b.cross) continue;
      if (!isFaucet(page.segs, b, { r: r * b.size, off: off * b.size })) continue;
      if (!out.some((p) => Math.hypot(p.x - b.cx, p.y - b.cy) < b.size)) out.push({ x: b.cx, y: b.cy });
    }
    if (out.length) return out;
  }
  return [];
}
