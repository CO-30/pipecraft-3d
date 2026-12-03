/**
 * 「図面で見る」: 選んだ配管・マス・器具へ平面図を寄せる（純関数）。
 * 選んだ所を画面のまん中に置き、建物全体を見ている小さな表示なら 1m = 120px まで拡大する（縮小はしない）。
 */
import type { Vec2 } from '../model/geometry';

export type PlanViewT = { scale: number; ox: number; oy: number }; // px/mm, 画面上の原点位置

/** 寄せたときの最低の倍率（px/mm）。1m が 120px（スマホで配管と文字が見分けられる大きさ） */
export const FOCUS_SCALE = 0.12;
const MAX_SCALE = 2;

export function focusView(view: PlanViewT, size: { w: number; h: number }, p: Vec2, minScale = FOCUS_SCALE): PlanViewT {
  const scale = Math.min(MAX_SCALE, Math.max(view.scale, minScale));
  return { scale, ox: size.w / 2 - p.x * scale, oy: size.h / 2 + p.y * scale };
}
