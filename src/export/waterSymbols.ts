/**
 * 給水平面図の記号と線（受理された給水平面図〈2026-12-24 ユーザー「正解」〉の形）。単位は用紙 mm。
 * - 単水栓・便器・洗濯機など: ○ に 4 本の短い線。立ち上がりは一部が切れた円
 * - 混合水栓: 給水と給湯の立ち上がりを横線で結び、下に半分塗った三角
 * - 他の階への立て管: 黒い ○ から黒い引出線を建物の外へ引き、先に赤い旗
 * - 給水＝実線、給湯＝一点鎖線。給湯は給水と交わる所で切る。ポリブテン管の曲がりは丸める
 */
import type { Cand, LabelLine, Rect } from './labelLayout';
import { textWidth } from './labelLayout';
import type { Sheet } from './sheet';

export type P = { x: number; y: number };
type Pt = [number, number];
/** 図面の黒（文字・引出線・壁） */
export const INK = '#1f2328';
/** 給水・給湯の管、記号、壁、器具の形の線の太さ */
export const PIPE_W = 0.25, MARK_W = 0.2, WALL_W = 0.18, SHAPE_W = 0.13;

const around4 = (c: P, r: number): Rect => ({ x1: c.x - r, y1: c.y - r, x2: c.x + r, y2: c.y + r });

/** 一部が切れた円（立ち上がり）。open: 切れている向き */
export function drawRise(sheet: Sheet, c: P, open: P, color: string, r = 0.7): Rect {
  const a0 = Math.atan2(open.y, open.x), gap = (45 * Math.PI) / 180, n = 14;
  const pts: Pt[] = Array.from({ length: n + 1 }, (_, i) => { const a = a0 + gap + ((2 * Math.PI - 2 * gap) * i) / n; return [c.x + Math.cos(a) * r, c.y + Math.sin(a) * r]; });
  sheet.ops.push({ t: 'poly', pts, w: MARK_W, color });
  return around4(c, r + 0.1);
}

/** 単水栓: 立ち上がり c から dir の向きへ短い線を出し、先に ○ と 4 本の線。占める範囲を返す */
export function drawTap(sheet: Sheet, c: P, dir: P, color: string): Rect[] {
  const r = 0.65, L = 2.6, q = { x: c.x + dir.x * L, y: c.y + dir.y * L };
  sheet.ops.push({ t: 'line', x1: c.x, y1: c.y, x2: q.x - dir.x * r, y2: q.y - dir.y * r, w: MARK_W, color });
  sheet.ops.push({ t: 'circle', cx: q.x, cy: q.y, r, stroke: color, fill: '#ffffff', lw: MARK_W });
  const k = Math.SQRT1_2;
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) sheet.ops.push({ t: 'line', x1: q.x + sx * k * r, y1: q.y + sy * k * r, x2: q.x + sx * k * (r + 0.55), y2: q.y + sy * k * (r + 0.55), w: MARK_W, color });
  return [drawRise(sheet, c, dir, color), around4(q, r + 0.45)];
}

/** 混合水栓: 立ち上がり a・b を dir の側で横線で結び、下に半分塗った三角 */
export function drawMixer(sheet: Sheet, a: P, b: P, dir: P, color: string): Rect[] {
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  // 横線は a・b のうち dir の側へ遠い方からさらに 1.5
  const far = Math.max((a.x - m.x) * dir.x + (a.y - m.y) * dir.y, (b.x - m.x) * dir.x + (b.y - m.y) * dir.y) + 1.5;
  const foot = (p: P) => { const k = far - ((p.x - m.x) * dir.x + (p.y - m.y) * dir.y); return { x: p.x + dir.x * k, y: p.y + dir.y * k }; };
  const fa = foot(a), fb = foot(b);
  sheet.ops.push({ t: 'poly', pts: [[a.x, a.y], [fa.x, fa.y], [fb.x, fb.y], [b.x, b.y]], w: MARK_W, color });
  const c = { x: (fa.x + fb.x) / 2, y: (fa.y + fb.y) / 2 }, n = { x: -dir.y, y: dir.x }, h = 1.3, w = 0.75;
  const base = { x: c.x + dir.x * h, y: c.y + dir.y * h };
  const L: Pt = [base.x + n.x * w, base.y + n.y * w], R: Pt = [base.x - n.x * w, base.y - n.y * w];
  sheet.ops.push({ t: 'poly', pts: [[c.x, c.y], L, R], close: true, w: MARK_W, color, fill: '#ffffff' });
  sheet.ops.push({ t: 'poly', pts: [[c.x, c.y], [base.x, base.y], R], close: true, w: MARK_W, color, fill: color });
  const xs = [fa.x, fb.x, L[0], R[0]], ys = [fa.y, fb.y, L[1], R[1]];
  return [drawRise(sheet, a, dir, color, 0.55), drawRise(sheet, b, dir, color, 0.55), { x1: Math.min(...xs) - 0.2, y1: Math.min(...ys) - 0.2, x2: Math.max(...xs) + 0.2, y2: Math.max(...ys) + 0.2 }];
}

/** 仕切弁・止水栓 ⋈。dir は管の向き */
export function drawGate(sheet: Sheet, c: P, dir: P, color: string): Rect {
  const l = 0.9, h = 0.5, n = { x: -dir.y, y: dir.x };
  const at = (u: number, v: number): Pt => [c.x + dir.x * u + n.x * v, c.y + dir.y * u + n.y * v];
  sheet.ops.push({ t: 'poly', pts: [at(-l, -h), at(-l, h), at(l, -h), at(l, h)], close: true, w: MARK_W, color, fill: '#ffffff' });
  return around4(c, l + 0.1);
}

/** ヘッダー: 細い棒と、つないだ口ごとの小さな山。ends: 棒の両端、ports: つないだ口の位置と管の出る向き */
export function drawHeaderBar(sheet: Sheet, ends: [P, P], ports: { p: P; dir: P }[], color: string): Rect {
  const [a, b] = ends, L = Math.hypot(b.x - a.x, b.y - a.y) || 1, u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = { x: -u.y, y: u.x }, h = 0.28;
  const at = (p: P, s: number, v: number): Pt => [p.x + u.x * s + n.x * v, p.y + u.y * s + n.y * v];
  sheet.ops.push({ t: 'poly', pts: [at(a, 0, -h), at(b, 0, -h), at(b, 0, h), at(a, 0, h)], close: true, w: MARK_W, color, fill: color });
  for (const { p, dir } of ports) {
    const s = Math.sign(dir.x * n.x + dir.y * n.y) || 1;
    sheet.ops.push({ t: 'poly', pts: [at(p, -0.24, s * h), at(p, 0, s * (h + 0.42)), at(p, 0.24, s * h)], close: true, w: 0.1, color, fill: color });
  }
  return { x1: Math.min(a.x, b.x) - 0.6, y1: Math.min(a.y, b.y) - 0.6, x2: Math.max(a.x, b.x) + 0.6, y2: Math.max(a.y, b.y) + 0.6 };
}

/** 曲がりを丸めた点の列（r: 丸みの半径。短い区間ではその半分まで） */
export function fillet(pts: P[], r: number): P[] {
  if (pts.length < 3 || r <= 0) return pts;
  const out: P[] = [pts[0]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const p = pts[i], a = pts[i - 1], b = pts[i + 1];
    const la = Math.hypot(a.x - p.x, a.y - p.y), lb = Math.hypot(b.x - p.x, b.y - p.y);
    if (la < 1e-6 || lb < 1e-6) continue;
    const ua = { x: (a.x - p.x) / la, y: (a.y - p.y) / la }, ub = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb };
    const cos = ua.x * ub.x + ua.y * ub.y;
    if (cos < -0.999 || cos > 0.999) { out.push(p); continue; }
    const k = Math.min(r, la / 2, lb / 2), s = { x: p.x + ua.x * k, y: p.y + ua.y * k }, e = { x: p.x + ub.x * k, y: p.y + ub.y * k };
    for (let j = 0; j <= 5; j++) { const t = j / 5, m = 1 - t; out.push({ x: m * m * s.x + 2 * m * t * p.x + t * t * e.x, y: m * m * s.y + 2 * m * t * p.y + t * t * e.y }); }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const lenOf = (pts: P[]) => pts.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - pts[i].x, q.y - pts[i].y), 0);
/** 折れ線の、始点からの長さ s0〜s1 の部分 */
export function sliceLine(pts: P[], s0: number, s1: number): P[] {
  const out: P[] = [];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-9) continue;
    const at = (d: number): P => ({ x: a.x + ((b.x - a.x) * d) / L, y: a.y + ((b.y - a.y) * d) / L });
    const u = Math.max(s0, s), v = Math.min(s1, s + L);
    if (v > u + 1e-9) { if (!out.length) out.push(at(u - s)); out.push(at(v - s)); }
    s += L;
  }
  return out;
}

/** 折れ線 pts のうち、線 others と交わる所の前後 gap を除いた区間（始点からの長さ）。端のすぐそば（つなぎ目）で触れるだけの線では切らない */
export function cutAt(pts: P[], others: P[][], gap: number): [number, number][] {
  const total = lenOf(pts), holes: [number, number][] = [];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b.x - a.x, b.y - a.y);
    for (const o of others) for (let j = 1; j < o.length; j++) {
      const c = o[j - 1], d = o[j], den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den, u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const at = s + t * L;
      if (at < 0.3 || at > total - 0.3) continue;
      holes.push([at - gap, at + gap]);
    }
    s += L;
  }
  holes.sort((p, q) => p[0] - q[0]);
  const keep: [number, number][] = [];
  let from = 0;
  // 交わりと交わりの間に残る短い切れ端は描かない（点のごみに見える）
  for (const [h0, h1] of holes) { if (h0 > from + (from > 0 ? 1.2 : 0.2)) keep.push([from, h0]); from = Math.max(from, h1); }
  if (total > from + 0.2) keep.push([from, total]);
  return keep;
}

/** 給湯の一点鎖線を折れ線に沿って描く（keep の区間だけ） */
export function drawHotLine(sheet: Sheet, pts: P[], keep: [number, number][], color: string, w = PIPE_W): void {
  const DASH = 3, GAP = 0.7, DOT = 0.8;
  const seg = (s0: number, s1: number) => { const q = sliceLine(pts, s0, s1); if (q.length > 1) sheet.ops.push({ t: 'poly', pts: q.map((p): Pt => [p.x, p.y]), w, color }); };
  for (const [k0, k1] of keep) {
    // 短い区間は切れ目の無い 1 本にする（点だけ残って見えなくならないように）
    if (k1 - k0 <= DASH + GAP) { seg(k0, k1); continue; }
    for (let s = k0; s < k1; s += DASH + GAP + DOT + GAP) {
      seg(s, Math.min(k1, s + DASH));
      if (s + DASH + GAP < k1) seg(s + DASH + GAP, Math.min(k1, s + DASH + GAP + DOT));
    }
  }
}

/** 他の階への立て管の旗: 引出線の先（赤）に、辺が突き抜けた三角 */
export function drawFloorFlag(sheet: Sheet, tip: P, dir: P, color: string): void {
  // 竿は引出線と同じ向き。三角は竿の右側（紙で右へ開く側）
  const s = dir.y < 0 ? 1 : -1, n = { x: -dir.y * s, y: dir.x * s };
  const at = (u: number, v: number): Pt => [tip.x + dir.x * u + n.x * v, tip.y + dir.y * u + n.y * v];
  sheet.ops.push({ t: 'poly', pts: [at(-FLAG, 0), at(0, 0), at(-1.6, 1.4), at(-1.6, -0.75)], w: MARK_W, color });
}
const FLAG = 2.9;

/** 旗の置き場所の候補。c: 立て管の ○ の中心、r: ○ の半径。lines は旗の横に書く文字。tip・dir は旗の先と引出線の向き */
export type FlagCand = Cand & { tip: P; dir: P };
export function flagCands(c: P, r: number, lines: LabelLine[], prefer: number[], reach: number[] = [14, 18, 22, 27, 33, 40]): FlagCand[] {
  const w = Math.max(...lines.map((l) => textWidth(l.s, l.size))), lh = Math.max(...lines.map((l) => l.size)) * 1.35;
  const out: FlagCand[] = [];
  reach.forEach((d, di) => prefer.forEach((deg, i) => {
    const a = (deg * Math.PI) / 180, dir = { x: Math.cos(a), y: Math.sin(a) }, tip = { x: c.x + dir.x * d, y: c.y + dir.y * d };
    for (const side of [1, -1]) {
      const x = side > 0 ? tip.x + 2.1 : tip.x - 2.1 - w, y0 = tip.y + (dir.y < 0 ? 0.6 : -lh * lines.length);
      const texts = lines.map((l, k) => ({ t: 'text' as const, x, y: y0 + lh * k + l.size * 0.86, s: l.s, size: l.size, color: l.color }));
      out.push({ texts, tip, dir, penalty: di * 14 + i * 3 + (side > 0 ? 0 : 8), marks: [{ x1: tip.x - 1.7, y1: Math.min(tip.y, tip.y - dir.y * FLAG) - 0.2, x2: tip.x + 1.7, y2: Math.max(tip.y, tip.y - dir.y * FLAG) + 0.2 }],
        leader: { x1: c.x + dir.x * r, y1: c.y + dir.y * r, x2: tip.x - dir.x * FLAG, y2: tip.y - dir.y * FLAG, color: INK } });
    }
  }));
  return out;
}

/** 厚みのある壁の輪郭線（重なる所・突き当たりの内側の線は消す）。w: 中心線と厚み。端は厚みの半分だけ延ばして角をつなぐ */
export function wallOutline(walls: { a: P; b: P; t: number }[]): [P, P][] {
  const quads = walls.flatMap(({ a, b, t }) => {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-6) return [];
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, h = t / 2, n = { x: -u.y, y: u.x };
    const at = (p: P, s: number, v: number): P => ({ x: p.x + u.x * s + n.x * v, y: p.y + u.y * s + n.y * v });
    return [{ a, u, n, h, L, c: [at(a, -h, -h), at(b, h, -h), at(b, h, h), at(a, -h, h)] }];
  });
  const out: [P, P][] = [];
  quads.forEach((q, qi) => q.c.forEach((p0, i) => {
    const p1 = q.c[(i + 1) % 4], L = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    let keep: [number, number][] = [[0, 1]];
    quads.forEach((o, oi) => {
      if (oi === qi || !keep.length) return;
      // 線分を相手の四角の中に入る範囲 [t0, t1] で切る。同じ線の上に重なるときは先の壁の線だけ残す
      let t0 = 0, t1 = 1;
      const e = oi < qi ? 1e-6 : -1e-6;
      const f = (p: P): [number, number] => [(p.x - o.a.x) * o.u.x + (p.y - o.a.y) * o.u.y, (p.x - o.a.x) * o.n.x + (p.y - o.a.y) * o.n.y];
      const [s0, v0] = f(p0), [s1, v1] = f(p1);
      for (const [x0, x1, lo, hi] of [[s0, s1, -o.h - e, o.L + o.h + e], [v0, v1, -o.h - e, o.h + e]] as const) {
        const d = x1 - x0;
        if (Math.abs(d) < 1e-9) { if (x0 <= lo || x0 >= hi) t1 = -1; continue; }
        const a = (lo - x0) / d, b = (hi - x0) / d;
        t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      }
      if (t1 <= t0) return;
      keep = keep.flatMap(([k0, k1]): [number, number][] => [[k0, Math.min(k1, t0)], [Math.max(k0, t1), k1]]).filter(([k0, k1]) => (k1 - k0) * L > 1);
    });
    const at = (t: number): P => ({ x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t });
    for (const [k0, k1] of keep) out.push([at(k0), at(k1)]);
  }));
  return out;
}

/** 器具の形（輪郭の中の線）: 横 0〜1、奥行き 0（壁の側）〜1 の座標の折れ線 */
const oval = (cx: number, cy: number, rx: number, ry: number): Pt[] => Array.from({ length: 25 }, (_, i) => { const a = (i / 24) * 2 * Math.PI; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; });
const box = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
export function fixtureShape(type: string): { outline: boolean; lines: Pt[][] } {
  switch (type) {
    case 'toilet': return { outline: false, lines: [box(0.05, 0, 0.95, 0.24), oval(0.5, 0.62, 0.46, 0.38), oval(0.5, 0.66, 0.32, 0.26)] };
    case 'kitchen': return { outline: true, lines: [box(0.24, 0.16, 0.5, 0.86), oval(0.42, 0.5, 0.035, 0.14), oval(0.76, 0.32, 0.03, 0.12), oval(0.71, 0.66, 0.03, 0.12), oval(0.81, 0.66, 0.03, 0.12)] };
    case 'washbasin': case 'handWash': return { outline: true, lines: [oval(0.5, 0.55, 0.32, 0.34)] };
    case 'bathtub': return { outline: true, lines: [box(0.05, 0.1, 0.95, 0.9)] };
    case 'washer': return { outline: true, lines: [oval(0.5, 0.5, 0.34, 0.34)] };
    default: return { outline: true, lines: [] };
  }
}
