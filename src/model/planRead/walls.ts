/**
 * 帯（strips.ts）→ 壁の芯線。建物の外の誤検出を捨て、壁の並びの切れ目を開口部にし、端を相手の壁芯まで伸ばし、
 * 外壁・内壁を見分ける。すべて純粋関数、座標は図面座標(mm)。
 */
import type { Vec2 } from '../building';
import type { Strip, WSeg } from './strips';

export type WallOpening = { /** 壁の a 端から開口の中心まで */ offset: number; width: number };
export type WallSpec = { a: Vec2; b: Vec2; thickness: number; kind: 'exterior' | 'interior'; openings: WallOpening[] };

/** 壁の並び（同じ線上の帯をつないだもの）。gaps は開口部にする切れ目 */
type Run = { dir: 'h' | 'v'; c: number; lo: number; hi: number; t: number; gaps: [number, number][] };

/** 同じ線上とみなす芯のずれ / つながっているとみなすすき間 / 開口部とみなす切れ目の幅 */
const SAME_LINE = 40, TOUCH = 220, OPEN_MIN = 250, OPEN_MAX = 4200;
/** 建具の線が切れ目の外へはみ出してよい長さ */
const PASS = 300;
/** 短い壁を挟んでつなぐとき、窓・建具とみなす線の本数 */
const WINDOW_LINES = 3;
/** 壁の続きの短い壁とみなす厚さのちがい(mm)（仕上げの線でできた別の厚さの帯は続きではない） */
const POST_T = 15;
/** 通り芯（とその中間）へ寄せる距離 */
const GRID_SNAP = 45;
const CELL = 100;

const rectOf = (s: { dir: 'h' | 'v'; c: number; lo: number; hi: number; t: number }, pad = 0) =>
  s.dir === 'h'
    ? { x0: s.lo - pad, x1: s.hi + pad, y0: s.c - s.t / 2 - pad, y1: s.c + s.t / 2 + pad }
    : { x0: s.c - s.t / 2 - pad, x1: s.c + s.t / 2 + pad, y0: s.lo - pad, y1: s.hi + pad };
type Rect = ReturnType<typeof rectOf>;
const hit = (a: Rect, b: Rect) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
const collinear = (a: Strip, b: Strip) => a.dir === b.dir && Math.abs(a.c - b.c) <= SAME_LINE;

/** 表の罫線とみなす段数、上下の段の線がそろっているとみなすずれ(mm) */
const RULED_ROWS = 3, RULED_SAME = 15;
/**
 * 表の罫線・階段を除く: 同じ幅の帯が 3 段以上、線を分け合って積み重なっている所（2026-12-23 実物: 窓の記号の表の行を外壁と取り違えた）。
 * 段の高さもそろっているものだけ（仕上げの線で厚さのちがう帯が重なった壁は残す）。本物の壁が厚さぶんずつぴったり 3 枚並ぶことはない
 */
export function dropRuled(strips: Strip[]): Strip[] {
  const same = (a: number, b: number) => Math.abs(a - b) <= RULED_SAME;
  const drop = new Set<Strip>();
  const sorted = [...strips].sort((a, b) => a.c - b.c);
  for (const s of sorted) {
    if (drop.has(s)) continue;
    const stack = [s];
    for (const o of sorted) {
      const top = stack[stack.length - 1];
      if (o.dir === s.dir && o.c > top.c && same(o.lo, s.lo) && same(o.hi, s.hi) && same(o.t, s.t) && same(o.c - o.t / 2, top.c + top.t / 2)) stack.push(o);
    }
    if (stack.length >= RULED_ROWS) stack.forEach((x) => drop.add(x));
  }
  return drop.size ? strips.filter((s) => !drop.has(s)) : strips;
}

/** 塊を作る帯の本数の上限（住宅の図面 1 枚は数十本） */
export const MAX_STRIPS = 3000;
/** これより離れた帯は別の塊（窓の多い壁は細い線で描かれて帯にならないので、少し離れていても同じ建物とみなす） */
const NEAR = 2000;

/**
 * 建物の帯だけを残す: 近い帯どうしを 1 つの塊とし、
 * いちばん長い塊と、その範囲の内側にある塊を採る（図面の外側にある表の枠などを捨てる）。
 */
export function buildingStrips(input: Strip[]): Strip[] {
  // 総当たりで塊を作るので、多すぎるときは長い帯から採る
  const strips = input.length > MAX_STRIPS ? [...input].sort((a, b) => b.hi - b.lo - (a.hi - a.lo)).slice(0, MAX_STRIPS) : input;
  const n = strips.length;
  const parent = strips.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = strips[i], b = strips[j];
    const near = hit(rectOf(a, NEAR / 2), rectOf(b, NEAR / 2));
    if (near) parent[find(i)] = find(j);
  }
  const groups = new Map<number, Strip[]>();
  strips.forEach((s, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), s]));
  const len = (g: Strip[]) => g.reduce((s, x) => s + x.hi - x.lo, 0);
  const sorted = [...groups.values()].sort((p, q) => len(q) - len(p));
  if (!sorted.length) return [];
  const box = bounds(sorted[0].map((s) => rectOf(s)), 300);
  return sorted.filter((g, i) => i === 0 || g.every((s) => inside(rectOf(s), box))).flat();
}

function bounds(rs: Rect[], pad = 0): Rect {
  return { x0: Math.min(...rs.map((r) => r.x0)) - pad, x1: Math.max(...rs.map((r) => r.x1)) + pad, y0: Math.min(...rs.map((r) => r.y0)) - pad, y1: Math.max(...rs.map((r) => r.y1)) + pad };
}
const inside = (r: Rect, b: Rect) => r.x0 >= b.x0 && r.x1 <= b.x1 && r.y0 >= b.y0 && r.y1 <= b.y1;

/** 通り芯とその中間（半間）の位置 */
export function snapLines(grid: number[]): number[] {
  const g = [...grid].sort((a, b) => a - b);
  return [...g, ...g.slice(1).map((v, i) => (v + g[i]) / 2)];
}
const snap = (v: number, lines: number[]) => {
  let best = v, d = GRID_SNAP;
  for (const l of lines) if (Math.abs(l - v) <= d) { best = l; d = Math.abs(l - v); }
  return best === v ? Math.round(v / 5) * 5 : best;
};

/**
 * 切れ目に建具（サッシ・ドアの線）が描かれているか: 壁の厚さの中を、切れ目の半分以上にわたって走る線がある
 * （壁を貫いて続く通り芯は数えない）。
 * minLines: その線の本数の下限。
 * 何も無い切れ目は壁の終わり（通り抜けられる所）として開けたままにする。
 */
function hasJoinery(segs: WSeg[], dir: 'h' | 'v', c: number, t: number, lo: number, hi: number, minLines = 1): boolean {
  const band = t / 2 + 40;
  /** 切れ目の半分以上を走る線の、壁に直角な位置（5mm 以内は同じ線） */
  const lines: number[] = [];
  for (const s of segs) {
    const along = dir === 'h' ? [s.x1, s.x2] : [s.y1, s.y2], across = dir === 'h' ? [s.y1, s.y2] : [s.x1, s.x2];
    if (Math.abs(across[0] - c) > band || Math.abs(across[1] - c) > band) continue;
    const s0 = Math.min(along[0], along[1]), s1 = Math.max(along[0], along[1]);
    // 切れ目を大きく越えて続く線は通り芯・寸法線（建具ではない）
    if (s0 < lo - PASS || s1 > hi + PASS) continue;
    const a = Math.max(lo, s0), b = Math.min(hi, s1);
    const pos = (across[0] + across[1]) / 2;
    if (b - a > 50 && b - a >= (hi - lo) * 0.5 && !lines.some((v) => Math.abs(v - pos) < 5)) lines.push(pos);
  }
  return lines.length >= minLines;
}

/**
 * 同じ線上の帯を壁の並びにまとめる。建具のある切れ目は開口部として 1 本の壁にする。
 * stubs: 窓と窓の間・角の短い壁の候補。切れ目が 1 つの建具で埋まらないとき、間の短い壁の両側がそれぞれ建具で埋まっていればつなぐ。
 * 壁の端の先は、建具の向こうの短い壁まで伸ばす（窓が角の柱まで続く外壁）
 */
function toRuns(strips: Strip[], segs: WSeg[], stubs: Strip[]): Run[] {
  const runs: Run[] = [];
  const rest = [...strips].sort((a, b) => (a.dir === b.dir ? a.c - b.c || a.lo - b.lo : a.dir < b.dir ? -1 : 1));
  const used = new Set<Strip>();
  for (const s of rest) {
    if (used.has(s)) continue;
    const line = rest.filter((x) => !used.has(x) && collinear(s, x)).sort((a, b) => a.lo - b.lo);
    line.forEach((x) => used.add(x));
    const total = line.reduce((v, x) => v + x.hi - x.lo, 0);
    const c = line.reduce((v, x) => v + x.c * (x.hi - x.lo), 0) / total;
    const t = line.reduce((v, x) => v + x.t * (x.hi - x.lo), 0) / total;
    const opening = (lo: number, hi: number, minLines = 1) => hi - lo >= OPEN_MIN && hi - lo <= OPEN_MAX && hasJoinery(segs, s.dir, c, t, lo, hi, minLines);
    // 短い壁は独立柱のこともあるので、窓・建具とはっきり分かる所（ガラス・枠の線が 3 本以上）だけつなぐ。床の段差・仕上げの境の線ではつながない
    const window = (lo: number, hi: number) => opening(lo, hi, WINDOW_LINES);
    const posts = stubs.filter((x) => collinear({ ...s, c }, x) && Math.abs(x.t - t) <= POST_T && !line.some((l) => x.lo < l.hi && l.lo < x.hi)).sort((a, b) => a.lo - b.lo);
    /** from（壁の端）から to（次の壁の端。無ければ壁の先）まで、短い壁を挟んで建具でつながっていれば、その開口部と届いた所 */
    const across = (from: number, to: number | null, sign: 1 | -1): { gaps: [number, number][]; end: number } | null => {
      const gaps: [number, number][] = [];
      let at = from;
      for (const p of sign > 0 ? posts : [...posts].reverse()) {
        const [near, end] = sign > 0 ? [p.lo, p.hi] : [p.hi, p.lo];
        if ((near - at) * sign <= 0 || (to !== null && (to - end) * sign <= 0)) continue;
        const g: [number, number] = sign > 0 ? [at, near] : [near, at];
        if (!window(...g)) break;
        gaps.push(g);
        at = end;
      }
      if (to === null) return gaps.length ? { gaps, end: at } : null;
      if (!gaps.length || !window(Math.min(at, to), Math.max(at, to))) return null;
      return { gaps: [...gaps, [at, to]], end: to };
    };
    let cur: Run = { dir: s.dir, c, lo: line[0].lo, hi: line[0].hi, t, gaps: [] };
    const before = across(cur.lo, null, -1);
    if (before) { cur.lo = before.end; cur.gaps.push(...before.gaps.reverse()); }
    for (const x of line.slice(1)) {
      const gap = x.lo - cur.hi;
      if (gap <= TOUCH) cur.hi = Math.max(cur.hi, x.hi);
      else if (opening(cur.hi, x.lo)) { cur.gaps.push([cur.hi, x.lo]); cur.hi = x.hi; }
      else {
        const via = across(cur.hi, x.lo, 1);
        if (via) { cur.gaps.push(...via.gaps); cur.hi = x.hi; }
        else { runs.push(cur); cur = { dir: s.dir, c, lo: x.lo, hi: x.hi, t, gaps: [] }; }
      }
    }
    const after = across(cur.hi, null, 1);
    if (after) { cur.hi = after.end; cur.gaps.push(...after.gaps); }
    runs.push(cur);
  }
  return runs;
}

/** 壁の端を、直角に交わる相手の壁芯まで伸ばす（縮める）。角・T 字で芯線どうしが届くようにする */
function joinEnds(runs: Run[]): Run[] {
  return runs.map((r) => {
    const end = (v: number, sign: -1 | 1) => {
      let best = v, d = Infinity;
      for (const o of runs) {
        if (o.dir === r.dir) continue;
        if (r.c < o.lo - TOUCH || r.c > o.hi + TOUCH) continue;
        const reach = o.t / 2 + TOUCH;
        // 相手の芯が端のすぐ先（または厚さの内側）にあるときだけ
        const gap = (o.c - v) * sign;
        if (gap < -reach || gap > reach) continue;
        if (Math.abs(gap) < d) { best = o.c; d = Math.abs(gap); }
      }
      return best;
    };
    return { ...r, lo: end(r.lo, -1), hi: end(r.hi, 1) };
  });
}

/**
 * 外壁の見分け: 壁を 100mm の升目に塗り、図面の外から塗りつぶして届いた升目に面していて、
 * かつその側から他の壁に当たらずに外まで見通せる壁を外壁とする（中庭を囲む壁は内壁になることがある）。
 * 開口部と同じ線上の切れ目は塞いでから塗る。
 */
function exteriorFlags(runs: Run[]): boolean[] {
  if (!runs.length) return [];
  const all = bounds(runs.map((r) => rectOf(r)), CELL * 3);
  const nx = Math.ceil((all.x1 - all.x0) / CELL), ny = Math.ceil((all.y1 - all.y0) / CELL);
  const WALL = 1, OUT = 2;
  const grid = new Uint8Array(nx * ny);
  const paint = (r: Rect) => {
    for (let j = Math.max(0, Math.floor((r.y0 - all.y0) / CELL)); j <= Math.min(ny - 1, Math.floor((r.y1 - all.y0) / CELL)); j++)
      for (let i = Math.max(0, Math.floor((r.x0 - all.x0) / CELL)); i <= Math.min(nx - 1, Math.floor((r.x1 - all.x0) / CELL)); i++) grid[j * nx + i] = WALL;
  };
  for (const r of runs) paint(rectOf({ ...r, t: Math.max(r.t, CELL) }));
  // 同じ線上の切れ目（建具が読めなかった開口部）を塞ぐ
  for (const a of runs) for (const b of runs) {
    if (a === b || a.dir !== b.dir || Math.abs(a.c - b.c) > SAME_LINE || b.lo <= a.hi) continue;
    if (b.lo - a.hi <= OPEN_MAX) paint(rectOf({ dir: a.dir, c: a.c, lo: a.hi, hi: b.lo, t: CELL }));
  }
  const stack = [0];
  grid[0] = OUT;
  while (stack.length) {
    const k = stack.pop()!, i = k % nx, j = (k - i) / nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const p = i + di, q = j + dj;
      if (p < 0 || q < 0 || p >= nx || q >= ny || grid[q * nx + p]) continue;
      grid[q * nx + p] = OUT;
      stack.push(q * nx + p);
    }
  }
  return runs.map((r) => {
    const side = (sign: -1 | 1) => {
      let out = 0, n = 0;
      for (let s = r.lo + CELL / 2; s < r.hi; s += CELL) {
        const off = r.c + sign * (Math.max(r.t, CELL) / 2 + CELL);
        const x = r.dir === 'h' ? s : off, y = r.dir === 'h' ? off : s;
        const i = Math.floor((x - all.x0) / CELL), j = Math.floor((y - all.y0) / CELL);
        n++;
        if (i < 0 || j < 0 || i >= nx || j >= ny || grid[j * nx + i] === OUT) out++;
      }
      return n > 0 && out / n >= 0.5;
    };
    // 掃き出し窓などで外周が切れていると室内まで塗れてしまうので、「外まで見通せる」ことも条件にする
    return (side(-1) && seesOut(r, runs, -1)) || (side(1) && seesOut(r, runs, 1));
  });
}

/** 壁の sign 側から直角に見て、半分以上の位置で他の壁に当たらずに外まで抜ける */
function seesOut(r: Run, runs: Run[], sign: -1 | 1): boolean {
  let free = 0, n = 0;
  for (let s = r.lo + CELL / 2; s < r.hi; s += CELL) {
    n++;
    const blocked = runs.some((o) => {
      if (o === r) return false;
      const q = rectOf(o);
      const [a0, a1, c0, c1] = r.dir === 'h' ? [q.x0, q.x1, q.y0, q.y1] : [q.y0, q.y1, q.x0, q.x1];
      return s >= a0 && s <= a1 && (sign > 0 ? c1 > r.c + r.t : c0 < r.c - r.t);
    });
    if (!blocked) free++;
  }
  return n > 0 && free / n >= 0.5;
}

export type WallReadOptions = { /** 通り芯の位置（x と y）。あれば壁芯を通り芯へ寄せる */ gridX?: number[]; gridY?: number[]; /** 窓と窓の間・角の短い壁の候補（detectStrips を短い長さまで見たもの） */ stubs?: Strip[] };

/**
 * 帯 → 壁。segs は図面のすべての線（建具の有無を見る）。
 * 長い壁から順に返す（短い壁を長い壁に T 字でつなげるため）。
 */
export function wallsFromStrips(strips: Strip[], segs: WSeg[], o: WallReadOptions = {}): WallSpec[] {
  const lx = snapLines(o.gridX ?? []), ly = snapLines(o.gridY ?? []);
  const snapC = (s: Strip): Strip => ({ ...s, c: snap(s.c, s.dir === 'h' ? ly : lx) });
  const snapped = buildingStrips(dropRuled(strips)).map(snapC);
  // 建具になりうる線だけ先に選ぶ（軸に平行で、開口部より長くない線）
  const joinery = segs.filter((s) => {
    const dx = Math.abs(s.x2 - s.x1), dy = Math.abs(s.y2 - s.y1);
    return (dx < 1 || dy < 1) && dx + dy > 50 && dx + dy <= OPEN_MAX + PASS * 2;
  });
  const runs = joinEnds(toRuns(snapped, joinery, (o.stubs ?? []).map(snapC))).filter((r) => r.hi - r.lo >= OPEN_MIN);
  const ext = exteriorFlags(runs);
  return runs
    .map((r, i): WallSpec => {
      const pt = (s: number): Vec2 => (r.dir === 'h' ? { x: Math.round(s), y: Math.round(r.c) } : { x: Math.round(r.c), y: Math.round(s) });
      return {
        a: pt(r.lo), b: pt(r.hi), thickness: Math.min(500, Math.max(50, Math.round(r.t / 5) * 5)), kind: ext[i] ? 'exterior' : 'interior',
        openings: r.gaps.map(([g0, g1]) => ({ offset: (g0 + g1) / 2 - r.lo, width: g1 - g0 })),
      };
    })
    .sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y));
}

/** 小さな帯の塊とみなす長さの合計(mm)、つながっているとみなす距離(mm)、家の範囲の外とみなす離れ(mm)、家の範囲を決める壁の長さ(mm) */
const STRAY_TOTAL = 4000, STRAY_GAP = 150, STRAY_OUT = 300, MAIN_LEN = 1200;
const distToSpec = (p: Vec2, w: WallSpec) => {
  const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / L2)) : 0;
  return Math.hypot(p.x - (w.a.x + t * dx), p.y - (w.a.y + t * dy));
};
const DIM_OUT = 300, DIM_NEAR = 450, DIM_TIE = 200, DIM_NUM = /^\d{1,2}[,.]\d{3}(\.\d)?$|^\d{2,4}(\.\d)?$/;
/**
 * 通り芯の外側の寸法線を壁から除く（2026-12-25 実物: CAD の画面を「Microsoft Print to PDF」で印刷した平面図は線の太さが全部 0.72pt で、
 * 並んだ 2 段の寸法線が壁の両面に見えた。外周の壁が寸法線まで広がり、敷地境界も読めなくなった）。
 * 芯が通り芯の範囲の外へ DIM_OUT 以上出ている帯のうち、寸法の数字（910・3,185・9.100）が 2 つ以上、帯の芯から DIM_NEAR 以内に乗っていて、端がほかの壁につながっていないもの
 */
export function dropDimensionWalls(specs: WallSpec[], texts: { x: number; y: number; s: string }[], grid: { xs: Map<number, number>; ys: Map<number, number> } | null): WallSpec[] {
  if (!grid || grid.xs.size < 2 || grid.ys.size < 2) return specs;
  const gx = [...grid.xs.values()], gy = [...grid.ys.values()];
  const box = { x0: Math.min(...gx), x1: Math.max(...gx), y0: Math.min(...gy), y1: Math.max(...gy) };
  const nums = texts.filter((t) => DIM_NUM.test(t.s.normalize('NFKC').replace(/\s+/g, '')));
  const isDim = (w: WallSpec) => {
    const h = Math.abs(w.a.y - w.b.y) < 1, v = Math.abs(w.a.x - w.b.x) < 1;
    if (!h && !v) return false;
    const c = h ? w.a.y : w.a.x, [lo, hi] = h ? [Math.min(w.a.x, w.b.x), Math.max(w.a.x, w.b.x)] : [Math.min(w.a.y, w.b.y), Math.max(w.a.y, w.b.y)];
    const out = h ? c < box.y0 - DIM_OUT || c > box.y1 + DIM_OUT : c < box.x0 - DIM_OUT || c > box.x1 + DIM_OUT;
    if (!out) return false;
    return nums.filter((t) => { const [tc, ts] = h ? [t.y, t.x] : [t.x, t.y]; return Math.abs(tc - c) <= DIM_NEAR && ts >= lo - 100 && ts <= hi + 100; }).length >= 2;
  };
  const cand = new Set(specs.filter(isDim));
  if (!cand.size) return specs;
  // 端が通り芯の内側の壁につながっている帯（バルコニー・手すり壁）は残す。寸法線は家から離れて浮いている
  const others = specs.filter((w) => !cand.has(w));
  const tied = (w: WallSpec) => [w.a, w.b].some((p) => others.some((o) => distToSpec(p, o) <= DIM_TIE));
  const kept = specs.filter((w) => !cand.has(w) || tied(w));
  return kept.length === specs.length ? specs : kept;
}

/**
 * 家の外にある小さな帯の塊（窓・建具の記号の表の枠、室外機など）を壁から除く（2026-11-29 実物: 平面詳細図の「AW/4」の表の行と枠を外壁と取り違えた）。
 * 端どうしがつながる帯を塊にし、長さの合計が STRAY_TOTAL 以下で、塊ごと長い壁（MAIN_LEN 超）の範囲の外へ STRAY_OUT 以上出ているものだけ（家の中の腰壁などは残す）
 */
export function dropStrayWalls(specs: WallSpec[]): WallSpec[] {
  const L = (w: WallSpec) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  const main = specs.filter((w) => L(w) > MAIN_LEN);
  if (!main.length) return specs;
  const xs = main.flatMap((w) => [w.a.x, w.b.x]), ys = main.flatMap((w) => [w.a.y, w.b.y]);
  const box = { x0: Math.min(...xs) - STRAY_OUT, x1: Math.max(...xs) + STRAY_OUT, y0: Math.min(...ys) - STRAY_OUT, y1: Math.max(...ys) + STRAY_OUT };
  // 塊（どちらかの端がもう一方の帯から STRAY_GAP 以内）
  const parent = specs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  specs.forEach((w, i) => specs.forEach((o, j) => {
    if (j <= i) return;
    if ([w.a, w.b].some((p) => distToSpec(p, o) < STRAY_GAP) || [o.a, o.b].some((p) => distToSpec(p, w) < STRAY_GAP)) parent[find(i)] = find(j);
  }));
  const groups = new Map<number, WallSpec[]>();
  specs.forEach((w, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), w]));
  const drop = new Set<WallSpec>();
  for (const g of groups.values()) {
    const gx = g.flatMap((w) => [w.a.x, w.b.x]), gy = g.flatMap((w) => [w.a.y, w.b.y]);
    const outside = Math.max(...gx) < box.x0 || Math.min(...gx) > box.x1 || Math.max(...gy) < box.y0 || Math.min(...gy) > box.y1;
    if (outside && g.reduce((t, w) => t + L(w), 0) <= STRAY_TOTAL) for (const w of g) drop.add(w);
  }
  return drop.size ? specs.filter((w) => !drop.has(w)) : specs;
}
