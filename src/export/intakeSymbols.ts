/**
 * 給水の取出しの記号（南部水道企業団で受理された給水平面図の形）。
 * 記号は配管に沿って置く: u＝道路から建物への向き（単位ベクトル）、v＝それと直角。単位は用紙 mm。
 */
import { textWidth, type Cand, type LabelLine, type Rect } from './labelLayout';
import type { Sheet } from './sheet';

type P = { x: number; y: number };

/** 沿った向きの座標 (u, v) を用紙の座標にする。u が紙の下向きのとき v は右向き */
const frame = (o: P, dir: P) => (u: number, v: number): [number, number] => [o.x + dir.x * u + dir.y * v, o.y + dir.y * u - dir.x * v];

/** (u, 0) を中心とする、家側（side=1）または道路側（side=-1）が切れた円弧 */
function arcPts(at: (u: number, v: number) => [number, number], u: number, r: number, side: 1 | -1): [number, number][] {
  const open = (40 * Math.PI) / 180, n = 12;
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = open + ((2 * Math.PI - 2 * open) * i) / n;
    return at(u + side * Math.cos(a) * r, Math.sin(a) * r);
  });
}

const boundsOf = (pts: [number, number][], pad = 0.2): Rect => ({
  x1: Math.min(...pts.map((p) => p[0])) - pad, y1: Math.min(...pts.map((p) => p[1])) - pad,
  x2: Math.max(...pts.map((p) => p[0])) + pad, y2: Math.max(...pts.map((p) => p[1])) + pad,
});

/** サドル分水栓: 配水管をまたぐ円弧と両脇の短い線、引込の付け根の継手。dir は分水栓から量水器への向き。占める範囲を返す */
export function drawSaddle(sheet: Sheet, tap: P, dir: P, color: string): Rect {
  const at = frame(tap, dir), w = 0.3;
  const poly = (...pts: [number, number][]) => sheet.ops.push({ t: 'poly', pts, w, color });
  sheet.ops.push({ t: 'poly', pts: arcPts(at, 0, 0.9, 1), w, color });
  for (const v of [-1.35, 1.35]) poly(at(-0.6, v), at(0.6, v));
  poly(at(1.4, -0.65), at(1.4, 0.65));
  poly(at(2.4, -0.65), at(1.8, -0.65), at(1.8, 0.65), at(2.4, 0.65));
  return boundsOf([at(-0.9, -1.35), at(-0.9, 1.35), at(2.4, -1.35), at(2.4, 1.35)]);
}

/** 量水器の箱の幅 */
const BOX_W = 1.8;
const boxCorners = (start: P, dir: P, len: number): [number, number][] => { const at = frame(start, dir), h = BOX_W / 2; return [at(0, -h), at(0, h), at(len, h), at(len, -h)]; };
/** 量水器の箱が占める範囲（文字をよける） */
export const meterBoxRect = (start: P, dir: P, len: number): Rect => boundsOf(boxCorners(start, dir, len));
/** 量水器まわりの箱: 道路側から 継手・止水栓（⋈）・量水器（M）・逆止弁（N）・継手。start は箱の道路側の端の中心 */
export function drawMeterBox(sheet: Sheet, start: P, dir: P, len: number, color: string): void {
  const at = frame(start, dir), r = Math.min(0.62, len * 0.075), w = 0.25;
  sheet.ops.push({ t: 'poly', pts: boxCorners(start, dir, len), close: true, w: 0.25, color: '#1f2328', fill: '#ffffff' });
  const U = (f: number) => f * len;
  const poly = (...pts: [number, number][]) => sheet.ops.push({ t: 'poly', pts, w, color });
  // 記号の間をつなぐ管
  for (const [a, b] of [[0, 0.23], [0.385, 0.42], [0.58, 0.615], [0.77, 1]] as const) poly(at(U(a), 0), at(U(b), 0));
  sheet.ops.push({ t: 'poly', pts: arcPts(at, U(0.135), r, 1), w, color });
  const [a0, a1] = [U(0.23), U(0.385)];
  poly(at(a0, -r), at(a0, r), at(a1, -r), at(a1, r), at(a0, -r)); // 止水栓 ⋈
  const [b0, b1] = [U(0.42), U(0.58)];
  poly(at(b0, r), at(b0, -r), at((b0 + b1) / 2, 0), at(b1, -r), at(b1, r)); // 量水器 M
  const [c0, c1] = [U(0.615), U(0.77)];
  poly(at(c0, -r), at(c0, r), at(c1, -r), at(c1, r)); // 逆止弁 N
  sheet.ops.push({ t: 'poly', pts: arcPts(at, U(0.865), r, -1), w, color });
}

/** 斜めに引き出して横線を引き、線の上に 1 行目、下に 2 行目を書く札の候補（実物: 「サドル分水栓」「75×20」） */
export function elbowLabel(ax: number, ay: number, over: LabelLine, under: LabelLine, leaderColor: string): Cand[] {
  const w = Math.max(textWidth(over.s, over.size), textWidth(under.s, under.size)) + 1;
  const out: Cand[] = [];
  [7, 10, 14, 19, 26, 36, 50].forEach((d, di) => {
    [-50, -130, -30, -150, 50, 130, 30, 150].forEach((deg, i) => {
      const a = (deg * Math.PI) / 180, ex = ax + Math.cos(a) * d, ey = ay + Math.sin(a) * d;
      const s = Math.cos(a) > 0 ? 1 : -1, mid = ex + (s * w) / 2;
      const text = (l: LabelLine, y: number) => ({ t: 'text' as const, x: mid - textWidth(l.s, l.size) / 2, y, s: l.s, size: l.size, color: l.color });
      out.push({
        texts: [text(over, ey - 0.7), text(under, ey + under.size * 0.86 + 0.6)],
        leader: { x1: ax, y1: ay, x2: ex, y2: ey, color: leaderColor },
        shelf: { x1: ex, y1: ey, x2: ex + s * w, y2: ey, color: leaderColor },
        penalty: di * 20 + i,
      });
    });
  });
  return out;
}
