/**
 * 便所の手洗器・造作の洗面器を絵から読む（2026-12-23 大底邸: 「手洗器」の文字は無くカウンターの中の丸だけ、洗面は「造作洗面」の文字の横に角丸の四角）。
 * 純粋関数、図面座標(mm)。
 */
import type { Vec2 } from '../building';
import type { RoomBox } from './roomSlots';
import type { WSeg } from './strips';

/** 手洗器の丸の半径、洗面器の排水口の丸の半径(mm) */
const R_MIN = 90, R_MAX = 230, DRAIN_MIN = 15, DRAIN_MAX = 80;
/** 円の線とみなす短い線の長さの上限(mm)、線の端どうしをつなげるます目(mm)、丸とみなす半径のばらつき（半径に対する比） */
const SHORT = 90, JOIN = 3, ROUND = 0.04;
/** 洗面器の外形の長い辺・短い辺(mm)、文字からの離れ(mm) */
const SINK_L = [400, 1000], SINK_S = [280, 700], SINK_REACH = 1500;
/** 正方形に近い（短い辺が長い辺のこの割合を超える）この大きさ以上の四角は、洗濯機の防水パン */
const PAN_RATIO = 0.9, PAN_L = 560;

/** 端どうしがつながる線をひとまとまりに */
function clusters(list: WSeg[]): WSeg[][] {
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const at = new Map<string, number>();
  list.forEach((s, i) => {
    for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
      const k = `${Math.round(x / JOIN)},${Math.round(y / JOIN)}`, o = at.get(k);
      if (o === undefined) at.set(k, i); else parent[find(i)] = find(o);
    }
  });
  const groups = new Map<number, WSeg[]>();
  list.forEach((s, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(s); });
  return [...groups.values()];
}
type Shape = { xs: number[]; ys: number[]; x0: number; x1: number; y0: number; y1: number; c: Vec2 };
function shapeOf(g: WSeg[]): Shape {
  const xs = g.flatMap((s) => [s.x1, s.x2]), ys = g.flatMap((s) => [s.y1, s.y2]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { xs, ys, x0, x1, y0, y1, c: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } };
}
/** 1 周している丸なら半径（回り 12 区分のすべてに線があり、中心からの距離がそろう）。でなければ null */
function circleR({ xs, ys, x0, x1, y0, y1, c }: Shape): number | null {
  const r = (x1 - x0 + y1 - y0) / 4;
  if (xs.some((x, i) => Math.abs(Math.hypot(x - c.x, ys[i] - c.y) - r) > Math.max(JOIN, r * ROUND))) return null;
  const bins = new Set(xs.map((x, i) => Math.floor(((Math.atan2(ys[i] - c.y, x - c.x) + Math.PI) / (2 * Math.PI)) * 12) % 12));
  return bins.size < 12 ? null : r;
}
const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x), y: Math.round(p.y) });

/** 部屋の中の手洗器: 文字の入っていない直径 18〜46cm の丸。便器（楕円）・仕上げや設備の記号（文字の入った丸）は除く */
export function readHandBasin(segs: WSeg[], texts: { x: number; y: number; s: string }[], room: RoomBox): Vec2 | null {
  const inRoom = (x: number, y: number) => x >= room.x0 && x <= room.x1 && y >= room.y0 && y <= room.y1;
  let best: { c: Vec2; r: number } | null = null;
  for (const g of clusters(segs.filter((s) => inRoom(s.x1, s.y1) && inRoom(s.x2, s.y2) && Math.hypot(s.x1 - s.x2, s.y1 - s.y2) <= SHORT))) {
    const sh = shapeOf(g), r = circleR(sh);
    if (r === null || r < R_MIN || r > R_MAX || texts.some((t) => Math.hypot(t.x - sh.c.x, t.y - sh.c.y) < r)) continue;
    if (!best || r > best.r) best = { c: sh.c, r };
  }
  return best && round(best.c);
}

/** 文字 note の近くの洗面器の真ん中: 四角（角は丸くてもよい）で、中に排水口の丸があるもの。いちばん近いものを返す */
export function readSink(segs: WSeg[], note: Vec2): Vec2 | null {
  const R = SINK_REACH + SINK_L[1];
  const near = (x: number, y: number) => Math.abs(x - note.x) <= R && Math.abs(y - note.y) <= R;
  const shapes = clusters(segs.filter((s) => near(s.x1, s.y1) && near(s.x2, s.y2) && Math.hypot(s.x1 - s.x2, s.y1 - s.y2) <= SINK_L[1])).map(shapeOf);
  const drains = shapes.filter((s) => s.x1 - s.x0 <= 2 * DRAIN_MAX && s.x1 - s.x0 >= 2 * DRAIN_MIN && circleR(s) !== null);
  let best: { c: Vec2; d: number } | null = null;
  for (const s of shapes) {
    const L = Math.max(s.x1 - s.x0, s.y1 - s.y0), S = Math.min(s.x1 - s.x0, s.y1 - s.y0);
    if (L < SINK_L[0] || L > SINK_L[1] || S < SINK_S[0] || S > SINK_S[1] || (L >= PAN_L && S > L * PAN_RATIO)) continue;
    if (!drains.some((d) => d.c.x > s.x0 && d.c.x < s.x1 && d.c.y > s.y0 && d.c.y < s.y1)) continue;
    const d = Math.hypot(s.c.x - note.x, s.c.y - note.y);
    if (d <= SINK_REACH && (!best || d < best.d)) best = { c: s.c, d };
  }
  return best && round(best.c);
}
