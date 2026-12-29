/**
 * 平面図の線のうち、給水・排水の平面図の下図に残す線を選ぶ（2026-12-24 ユーザー: 「消す部分も正解を参考に。中身も同じように」）。
 * 受理された実物は、建築の平面図から文字・部屋名の枠・通り芯・寸法・引出線・色の付いた線・床のタイル・建具の番号と開く向きの矢印・換気の記号を消し、
 * 壁・柱・建具・窓・階段・設備・家具の線は残している。同じ選び方をする。純粋関数（紙の座標: pt・左上原点・y 下向き）
 */
import type { Building } from '../building';
import { encodeLine, MAX_ART_POINTS, type FloorArt } from '../floorArt';
import type { PText, ToWorld } from './sheet';

export type PStroke = { pts: [number, number][]; w: number; /** #rrggbb */ color: string };
/** 残す範囲（紙の座標） */
export type ArtBox = { x1: number; y1: number; x2: number; y2: number };

type Prim = { pts: [number, number][]; w: number; closed: boolean; box: ArtBox; /** 一続きの破線（同じ番号の短い線） */ chain?: number };

const PT_MM = 25.4 / 72;
/** 1 ページの線がこれより多い図面は選ばない（端末が固まらないように。壁と器具の形で描く） */
const MAX_PICK = 150_000;
/** 破線の 1 本とみなす長さの上限（紙の pt）。柱の間で切れている壁の線は、これより長い */
const DASH = 15;
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const boxOf = (pts: readonly (readonly number[])[]): ArtBox => {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of pts) { if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; }
  return { x1, y1, x2, y2 };
};
const inBox = (b: ArtBox, a: ArtBox, m = 0) => b.x1 >= a.x1 - m && b.x2 <= a.x2 + m && b.y1 >= a.y1 - m && b.y2 <= a.y2 + m;
const spanOf = (b: ArtBox) => Math.max(b.x2 - b.x1, b.y2 - b.y1);

/** 色: 黒・濃い灰は残し、色の付いた線（注意書き・補強・換気の経路など）と、黒い図の中の薄い灰（通り芯など）、下の線を隠す白い線は消す */
export function inkOnly(strokes: PStroke[]): PStroke[] {
  const rgb = (c: string) => { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c); return m ? m.slice(1).map((h) => parseInt(h, 16)) : [0, 0, 0]; };
  const kind = (c: string) => { const [r, g, b] = rgb(c), hi = Math.max(r, g, b), lo = Math.min(r, g, b); return lo > 235 ? 'white' : hi - lo > 48 ? 'color' : hi > 80 ? 'gray' : 'ink'; };
  const memo = new Map<string, string>();
  const k = (c: string) => { let v = memo.get(c); if (!v) memo.set(c, v = kind(c)); return v; };
  const n = { ink: 0, gray: 0, color: 0, white: 0 } as Record<string, number>;
  for (const s of strokes) n[k(s.color)]++;
  // 図の全部が灰（薄く書き出した図面）なら灰を残す
  const gray = n.ink < n.gray * 0.5;
  return strokes.filter((s) => k(s.color) === 'ink' || (gray && k(s.color) === 'gray'));
}

/** 破線・一点鎖線: 続けて描かれた、同じ直線の上の短い線に同じ番号を付ける（折れ線につなぐ前に見る。角の線が隣の辺とつながらないように） */
function chainOf(strokes: PStroke[]): (number | undefined)[] {
  const out: (number | undefined)[] = strokes.map(() => undefined);
  let id = 0;
  for (let i = 1; i < strokes.length; i++) {
    const a = strokes[i - 1], b = strokes[i];
    if (a.pts.length !== 2 || b.pts.length !== 2 || a.w !== b.w) continue;
    const gap = Math.min(dist(a.pts[1], b.pts[0]), dist(a.pts[0], b.pts[1]));
    if (gap > 6 || gap < 0.1) continue;
    const ends = [...a.pts, ...b.pts].sort((p, q) => p[0] - q[0] || p[1] - q[1]), [p, q] = [ends[0], ends[3]], L = dist(p, q);
    if ([ends[1], ends[2]].some((r) => Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / L > 0.12)) continue;
    out[i] = out[i - 1] ??= ++id;
  }
  return out;
}

/** 1 本ずつ分かれた線を、描いた順に端でつないで折れ線に戻す（四角・円・引出線の形で見分けるため）。破線と曲線はつながない */
function joinStrokes(strokes: PStroke[]): Prim[] {
  const out: Prim[] = [], chain = chainOf(strokes);
  const add = (pts: [number, number][], w: number, c?: number) => { if (pts.length > 1) out.push({ pts, w, closed: pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 0.1, box: boxOf(pts), ...(c ? { chain: c } : {}) }); };
  let cur: PStroke | null = null;
  const flush = () => { if (cur) add(cur.pts, cur.w); cur = null; };
  strokes.forEach((s, i) => {
    if (chain[i] || s.pts.length >= 8) { flush(); add(s.pts, s.w, chain[i]); return; }
    const c = cur as PStroke | null;
    if (c && c.w === s.w && dist(c.pts[c.pts.length - 1], s.pts[0]) < 0.06 && !(c.pts.length > 3 && dist(c.pts[0], c.pts[c.pts.length - 1]) < 0.06)) c.pts.push(...s.pts.slice(1));
    else { flush(); cur = { ...s, pts: [...s.pts] }; }
  });
  flush();
  return out;
}

/** 点の集まり。近く（r 以内）にあるかを、線が何万本あっても速く調べる */
class Points<T> {
  private m = new Map<string, { p: readonly number[]; v: T }[]>();
  private r: number;
  constructor(r: number) { this.r = r; }
  add(p: readonly number[], v: T): void { const k = `${Math.floor(p[0] / this.r)},${Math.floor(p[1] / this.r)}`, a = this.m.get(k); if (a) a.push({ p, v }); else this.m.set(k, [{ p, v }]); }
  some(q: readonly number[], ok: (v: T) => boolean = () => true): boolean {
    const X = Math.floor(q[0] / this.r), Y = Math.floor(q[1] / this.r);
    for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) if (this.m.get(`${x},${y}`)?.some((e) => dist(e.p, q) < this.r && ok(e.v))) return true;
    return false;
  }
}

/** c が線分 ab の上（m 以内・両端の内側）にあるか */
const between = (a: readonly number[], b: readonly number[], c: readonly number[], m: number) => { const L = dist(a, b); if (L < 1e-6) return false; const t = ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / L; return t > 0 && t < L && Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / L < m; };

const isCircle = (p: Prim) => {
  if (!p.closed || p.pts.length < 9) return false;
  const w = p.box.x2 - p.box.x1, h = p.box.y2 - p.box.y1;
  if (Math.abs(w - h) > 0.08 * Math.max(w, h)) return false;
  const cx = (p.box.x1 + p.box.x2) / 2, cy = (p.box.y1 + p.box.y2) / 2, r = (w + h) / 4;
  return p.pts.every((q) => Math.abs(Math.hypot(q[0] - cx, q[1] - cy) - r) < 0.06 * r + 0.05);
};

/** 同じ長さ・同じ向きの短い線が縦横に並ぶ所（床のタイルの目地）と、その間を通る長い目地 */
function tileLines(prims: Prim[], k: number): Set<Prim> {
  const drop = new Set<Prim>(), edge: { w: number; area: ArtBox; pitch: number }[] = [];
  type L = { p: Prim; hz: boolean; at: number; lo: number; hi: number };
  const lines: L[] = [];
  for (const p of prims) {
    if (p.pts.length !== 2 || p.chain) continue;
    const { x1, y1, x2, y2 } = p.box, hz = y2 - y1 < 0.05, vt = x2 - x1 < 0.05;
    if (hz !== vt) lines.push({ p, hz, at: hz ? y1 : x1, lo: hz ? x1 : y1, hi: hz ? x2 : y2 });
  }
  for (const hz of [true, false]) for (const w of new Set(lines.map((l) => l.p.w))) {
    const same = lines.filter((l) => l.hz === hz && l.p.w === w && (l.hi - l.lo) * k >= 150 && (l.hi - l.lo) * k <= 700).sort((a, b) => a.hi - a.lo - (b.hi - b.lo));
    for (let i = 0; i < same.length;) {
      let j = i;
      while (j < same.length && same[j].hi - same[j].lo - (same[i].hi - same[i].lo) < 0.12) j++;
      const g = same.slice(i, j), kinds = (v: number[]) => new Set(v.map((x) => Math.round(x * 2))).size;
      i = j;
      // 階段の段は 1 列だけ・畳は長い。目地は列にも行にも並ぶ
      if (g.length < 12 || kinds(g.map((l) => l.lo)) < 3 || kinds(g.map((l) => l.at)) < 4) continue;
      // 目地どうしは直角の長い目地で区切られる: 両端が同じ長い線に 3 本以上当たる
      const cross = lines.filter((l) => l.hz !== hz && l.p.w === w);
      const hit = cross.filter((c) => g.filter((l) => (Math.abs(l.lo - c.at) < 0.3 || Math.abs(l.hi - c.at) < 0.3) && l.at > c.lo - 0.3 && l.at < c.hi + 0.3).length >= 3);
      if (hit.length < 3) continue;
      const tiles = g.filter((l) => hit.some((c) => Math.abs(l.lo - c.at) < 0.3 || Math.abs(l.hi - c.at) < 0.3));
      for (const l of [...tiles, ...hit]) drop.add(l.p);
      // 端で切れた目地（同じ高さの列で、長い目地に当たる短いもの）
      const area = boxOf([...tiles, ...hit].flatMap((l) => l.p.pts));
      edge.push({ w, area, pitch: g[g.length - 1].hi - g[g.length - 1].lo });
      for (const l of lines) if (l.p.w === w && inBox(l.p.box, area, 0.5) && (l.hz !== hz || hit.some((c) => Math.abs(l.lo - c.at) < 0.3 || Math.abs(l.hi - c.at) < 0.3))) drop.add(l.p);
    }
  }
  // 端で切れた列: 消した目地に端が当たる線もたどって消す（隣の部屋の壁や台まで消さないよう、目地の並ぶ所から 2 枚ぶんの中だけ）
  for (const { w, area, pitch } of edge) {
    const rest = new Set(lines.filter((l) => !drop.has(l.p) && l.p.w === w && inBox(l.p.box, area, pitch * 2))), gone = lines.filter((l) => drop.has(l.p) && l.p.w === w && inBox(l.p.box, area, 0.5));
    const touch = (a: L, b: L) => a.hz !== b.hz && ((Math.min(Math.abs(a.lo - b.at), Math.abs(a.hi - b.at)) < 0.3 && a.at > b.lo - 0.3 && a.at < b.hi + 0.3) || (Math.min(Math.abs(b.lo - a.at), Math.abs(b.hi - a.at)) < 0.3 && b.at > a.lo - 0.3 && b.at < a.hi + 0.3));
    for (let g = gone.pop(); g; g = gone.pop()) for (const l of rest) if (touch(g, l)) { rest.delete(l); drop.add(l.p); gone.push(l); }
  }
  return drop;
}

/** 天井・床下の点検口、エアコンなど: 破線の四角に斜めの破線が入った記号 */
function dashedMarks(prims: Prim[], chainBox: Map<number, ArtBox>, k: number): Set<Prim> {
  const drop = new Set<Prim>(), flat = (b: ArtBox) => Math.min(b.x2 - b.x1, b.y2 - b.y1) < 0.3;
  const sides = [...chainBox.values()].filter(flat);
  for (const d of [...chainBox.values()]) {
    const w = d.x2 - d.x1, h = d.y2 - d.y1;
    if (flat(d) || Math.max(w, h) * k > 1300 || Math.min(w, h) * k < 80) continue;
    const over = (a1: number, a2: number, b1: number, b2: number) => Math.min(a2, b2) - Math.max(a1, b1);
    const on = [
      sides.filter((s) => s.y2 - s.y1 < 0.3 && Math.abs(s.y1 - d.y1) < 3.5 && over(s.x1, s.x2, d.x1, d.x2) > w * 0.7),
      sides.filter((s) => s.y2 - s.y1 < 0.3 && Math.abs(s.y1 - d.y2) < 3.5 && over(s.x1, s.x2, d.x1, d.x2) > w * 0.7),
      sides.filter((s) => s.x2 - s.x1 < 0.3 && Math.abs(s.x1 - d.x1) < 3.5 && over(s.y1, s.y2, d.y1, d.y2) > h * 0.7),
      sides.filter((s) => s.x2 - s.x1 < 0.3 && Math.abs(s.x1 - d.x2) < 3.5 && over(s.y1, s.y2, d.y1, d.y2) > h * 0.7),
    ].map((a) => a.filter((s) => spanOf(s) * k <= 1300));
    if (on.filter((a) => a.length).length < 3) continue;
    const all = boxOf([d, ...on.flat()].flatMap((b) => [[b.x1, b.y1], [b.x2, b.y2]])), small = spanOf(all) * k <= 750;
    // 大きいもの（エアコン）は、下にある家具の破線を残して、枠と斜めの線だけ消す
    for (const p of prims) if (inBox(p.box, all, 0.5) && spanOf(p.box) < DASH && (small || [d, ...on.flat()].some((b) => inBox(p.box, b, 0.3)))) drop.add(p);
  }
  // 天井の換気口: 200mm ほどの破線の四角
  const cxy = (b: ArtBox) => [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2], hzs = sides.filter((b) => b.y2 - b.y1 < 0.3 && spanOf(b) * k > 90 && spanOf(b) * k < 280), vts = sides.filter((b) => b.x2 - b.x1 < 0.3 && spanOf(b) * k > 90 && spanOf(b) * k < 280);
  for (const a of hzs) for (const b of hzs) {
    const [ax, ay] = cxy(a), [bx, by] = cxy(b), n = by - ay;
    if (Math.abs(ax - bx) > 1.5 || n * k < 150 || n * k > 280 || n < spanOf(a) * 0.9) continue;
    const at = (x: number) => vts.some((v) => { const [vx, vy] = cxy(v); return Math.abs(vx - x) < 1 && Math.abs(vy - (ay + by) / 2) < 1.5; });
    if (!at(ax - n / 2) || !at(ax + n / 2)) continue;
    const w = prims.find((p) => p.chain && inBox(p.box, a, 0.1))?.w;
    for (const p of prims) if (p.w === w && inBox(p.box, { x1: ax - n / 2, y1: ay, x2: ax + n / 2, y2: by }, 0.8)) drop.add(p);
  }
  return drop;
}

/**
 * 残す線を選ぶ。t: 紙 → 図面座標、keep: 残す範囲（建物の外形を少し広げた四角。紙の座標）、taps: 水栓の位置（紙の座標。水栓の記号は配管の記号で描き直すので消す）
 */
export function pickFloorArt(strokes: PStroke[], texts: PText[], t: ToWorld, keep: ArtBox, taps: { x: number; y: number }[] = []): PStroke[] {
  const k = t.k, prims = joinStrokes(inkOnly(strokes));
  const drop = new Set<Prim>();
  // 建物の外へ出る線（通り芯・寸法線・引出線・敷地の線）。破線は 1 本として見る
  const outChain = new Set<number>(), long = new Set(prims.filter((p) => p.chain && spanOf(p.box) >= DASH).map((p) => p.chain!)), chainBox = new Map<number, ArtBox>();
  for (const p of prims) if (p.chain) { const b = chainBox.get(p.chain); chainBox.set(p.chain, b ? { x1: Math.min(b.x1, p.box.x1), y1: Math.min(b.y1, p.box.y1), x2: Math.max(b.x2, p.box.x2), y2: Math.max(b.y2, p.box.y2) } : p.box); }
  for (const [id, b] of chainBox) {
    // 長い破線（軒・梁など上にあるもの）は消す。斜めの一点鎖線（吹抜けの ×）は残す
    const level = Math.min(b.x2 - b.x1, b.y2 - b.y1) < 0.3;
    if (!inBox(b, keep) || (level && !long.has(id) && spanOf(b) * k > 2500)) outChain.add(id);
  }
  for (const p of prims) if (!inBox(p.box, keep) || (p.chain && outChain.has(p.chain))) drop.add(p);
  /** 建物の外まで出ている 1 本の線（丸から出る矢印を見分ける） */
  const out = prims.filter((p) => !p.chain && p.pts.length <= 4 && drop.has(p) && !(p.box.x2 < keep.x1 || p.box.x1 > keep.x2 || p.box.y2 < keep.y1 || p.box.y1 > keep.y2));
  const live = () => prims.filter((p) => !drop.has(p));
  // 外壁の外だけにある線（外の機械など）
  const wall = 100 / k, body = { x1: keep.x1 + wall, y1: keep.y1 + wall, x2: keep.x2 - wall, y2: keep.y2 - wall };
  for (const p of live()) if (p.box.x2 < body.x1 || p.box.x1 > body.x2 || p.box.y2 < body.y1 || p.box.y1 > body.y2) drop.add(p);
  for (const p of tileLines(live(), k)) drop.add(p);
  for (const p of dashedMarks(live(), new Map([...chainBox].filter(([id]) => !long.has(id) && !outChain.has(id))), k)) drop.add(p);
  for (const q of taps) {
    // 水栓柱: 小さな丸と、それに付いた四角・突起
    const r = 300 / k, ring = live().find((p) => isCircle(p) && spanOf(p.box) * k < 220 && inBox(p.box, { x1: q.x - r, y1: q.y - r, x2: q.x + r, y2: q.y + r }));
    if (!ring) continue;
    const d = spanOf(ring.box) * 1.3, near = { x1: ring.box.x1 - d, y1: ring.box.y1 - d, x2: ring.box.x2 + d, y2: ring.box.y2 + d };
    for (const p of live()) if (p.w === ring.w && spanOf(p.box) * k < 220 && inBox(p.box, near)) drop.add(p);
  }

  // 文字の入った枠と丸（部屋名・建具の番号・仕上げの記号）。中の線も消す
  const marks: ArtBox[] = [];
  const rings = live().filter((p) => isCircle(p));
  // 換気扇（丸の中に羽根の丸が 2 つ）と、その中心を通る風の向きの矢印
  for (const p of rings) if (rings.filter((q) => q !== p && spanOf(q.box) > spanOf(p.box) * 0.3 && spanOf(q.box) < spanOf(p.box) * 0.6 && inBox(q.box, p.box, 0.3)).length === 2) {
    marks.push(p.box);
    const c = [(p.box.x1 + p.box.x2) / 2, (p.box.y1 + p.box.y2) / 2], tips: (readonly number[])[] = [];
    for (const q of live()) if (q.pts.length <= 4 && spanOf(q.box) < spanOf(p.box) * 4 && q.pts.some((b, i) => i > 0 && between(q.pts[i - 1], b, c, 0.8) && dist(q.pts[i - 1], b) > spanOf(p.box) * 1.2)) { drop.add(q); tips.push(q.pts[0], q.pts[q.pts.length - 1]); }
    for (const q of live()) if (q.pts.length <= 4 && spanOf(q.box) < spanOf(p.box) * 0.6 && tips.some((a) => q.pts.some((b) => dist(a, b) < 0.3))) drop.add(q);
  }
  const straight = live().filter((q) => q.pts.length === 2);
  for (const p of live()) {
    if (!p.closed) continue;
    const w = p.box.x2 - p.box.x1, h = p.box.y2 - p.box.y1;
    const inner = texts.filter((q) => q.x > p.box.x1 && q.x < p.box.x2 && q.y > p.box.y1 - 0.5 && q.y < p.box.y2 + 0.5);
    if (isCircle(p)) {
      const chords = straight.filter((q) => inBox(q.box, p.box, 0.3) && spanOf(q.box) > w * 0.4 && Math.min(q.box.x2 - q.box.x1, q.box.y2 - q.box.y1) < 0.05).length;
      if (w * PT_MM <= 6 && ((inner.length > 0 && w < 4 * inner[0].h) || chords >= 3)) marks.push(p.box);
    } else if (p.pts.length <= 6 && inner.length > 0 && Math.min(w, h) <= 1.8 * inner[0].h && Math.max(w, h) <= 14 * inner[0].h) marks.push(p.box);
  }
  for (const p of live()) if (marks.some((m) => inBox(p.box, m, 0.3))) drop.add(p);

  // 引出線・寸法線: 端に小さな黒丸が付いた線
  const dots = new Points<null>(1.2);
  for (const p of prims) if (p.closed && p.pts.length >= 8 && spanOf(p.box) * PT_MM <= 0.7) { dots.add([(p.box.x1 + p.box.x2) / 2, (p.box.y1 + p.box.y2) / 2], null); drop.add(p); }
  const atDot = (q: readonly number[]) => dots.some(q);
  for (const p of live()) if (!p.closed && p.pts.length <= 5 && (atDot(p.pts[0]) || atDot(p.pts[p.pts.length - 1]))) drop.add(p);
  // 文字のすぐ下を通る横線で終わる折れ線（黒丸の無い引出線）
  for (const p of live()) {
    if (p.closed || p.pts.length !== 3) continue;
    const under = [[p.pts[0], p.pts[1]], [p.pts[1], p.pts[2]]].some(([a, b]) => Math.abs(a[1] - b[1]) < 0.05 && texts.some((q) => q.x > Math.min(a[0], b[0]) - 2 && q.x < Math.max(a[0], b[0]) + 2 && a[1] - q.y > 0 && a[1] - q.y < q.h * 1.2));
    if (under) drop.add(p);
  }
  // 建具の開く向きの矢印（片側だけの矢じり）
  const arrows: Prim[] = [], ends = new Points<Prim>(0.1);
  for (const q of live()) if (!q.closed && q.pts.length <= 3) { ends.add(q.pts[0], q); ends.add(q.pts[q.pts.length - 1], q); }
  for (const p of live()) {
    if (p.closed || p.pts.length < 3 || p.pts.length > 4) continue;
    const L = p.pts.slice(1).map((q, i) => dist(q, p.pts[i])), main = Math.max(...L), m = L.indexOf(main);
    const sharp = (i: number, j: number, c: number) => { const u = [p.pts[i][0] - p.pts[c][0], p.pts[i][1] - p.pts[c][1]], v = [p.pts[j][0] - p.pts[c][0], p.pts[j][1] - p.pts[c][1]]; return (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1])) > 0.75; };
    const barbs = L.map((l, i) => (i !== m && l < main * 0.5 && l * PT_MM < 4 ? (i < m ? sharp(i, i + 2, i + 1) : sharp(i - 1, i + 1, i)) : i === m));
    // 先に別の線（もう片方の矢じり）が付いていれば、階段の上がる向きの矢印なので残す
    const tips = [m, m + 1].filter((i) => i > 0 && i < p.pts.length - 1).map((i) => p.pts[i]);
    const both = tips.some((c) => ends.some(c, (q) => q !== p && !drop.has(q) && spanOf(q.box) < main * 0.5));
    if (barbs.every(Boolean) && !both) { drop.add(p); arrows.push(p); }
  }
  // 矢じりを 1 本だけ付けた短い矢印（水の流れ・勾配の向き）。両側に矢じりのある矢印（階段の上がる向き）は残す
  const two = live().filter((p) => p.pts.length === 2 && !p.chain), twoEnds = new Points<Prim>(0.1);
  for (const o of two) for (const r of o.pts) twoEnds.add(r, o);
  for (let i = 0; i < two.length - 1; i++) {
    const [a, b] = [two[i], two[i + 1]], [m, s] = spanOf(a.box) >= spanOf(b.box) ? [a, b] : [b, a], Lm = dist(m.pts[0], m.pts[1]), Ls = dist(s.pts[0], s.pts[1]);
    if (Ls * PT_MM > 3 || Ls < 0.3 || Ls > Lm * 0.5 || Lm * k > 1500) continue;
    for (const [tip, tail] of [[m.pts[0], m.pts[1]], [m.pts[1], m.pts[0]]]) for (const [q, e] of [[s.pts[0], s.pts[1]], [s.pts[1], s.pts[0]]]) {
      if (dist(tip, q) > 0.1) continue;
      const cos = ((tail[0] - tip[0]) * (e[0] - q[0]) + (tail[1] - tip[1]) * (e[1] - q[1])) / (Lm * Ls);
      if (cos > 0.85 && cos < 0.9995 && !twoEnds.some(tip, (o) => o !== m && o !== s)) { drop.add(m); drop.add(s); arrows.push(m); }
    }
  }
  // 矢印の根もとの小さな丸
  for (const p of live()) if (isCircle(p) && spanOf(p.box) * k < 250 && [...arrows, ...out].some((a) => [a.pts[0], a.pts[a.pts.length - 1]].some((q) => inBox(boxOf([q]), p.box, 0.5)))) drop.add(p);
  return live().map((p) => ({ pts: p.pts, w: p.w, color: '#000000' }));
}

/** 階段の段の番号・UP・DN と、パイプスペースの「PS」。受理された実物に残っている文字 */
export function keptTexts(texts: PText[], k: number, keep: ArtBox): PText[] {
  const uniq: PText[] = [];
  for (const t of texts) {
    const s = t.s.normalize('NFKC').trim();
    if (/^(UP|DN|PS|[1-9]\d?)$/i.test(s) && t.x > keep.x1 && t.x < keep.x2 && t.y > keep.y1 && t.y < keep.y2 && !uniq.some((u) => u.s === s && Math.hypot(u.x - t.x, u.y - t.y) < 3)) uniq.push({ ...t, s });
  }
  const stairs = uniq.filter((t) => /^(UP|DN)$/i.test(t.s));
  const near = uniq.filter((t) => /^\d/.test(t.s) && Number(t.s) >= 1 && Number(t.s) <= 20 && stairs.some((u) => Math.hypot(u.x - t.x, u.y - t.y) * k < 5000));
  // 段の番号は隣の番号とすぐ近くに並ぶ（部屋や建具の番号を拾わない）
  const step = (t: PText) => near.some((o) => Math.abs(Number(o.s) - Number(t.s)) === 1 && Math.hypot(o.x - t.x, o.y - t.y) * k < 1500);
  return uniq.filter((t) => !/^\d/.test(t.s) || (near.includes(t) && step(t)));
}

/** 太い線（壁の輪郭など）とみなす境: 残った線の太さの長さで重み付けした中央値の 1.5 倍 */
function boldFrom(art: PStroke[]): number {
  const len = new Map<number, number>();
  for (const s of art) { let L = 0; for (let i = 1; i < s.pts.length; i++) L += dist(s.pts[i - 1], s.pts[i]); len.set(s.w, (len.get(s.w) ?? 0) + L); }
  const ws = [...len].sort((a, b) => a[0] - b[0]), half = ws.reduce((a, [, l]) => a + l, 0) / 2;
  let sum = 0;
  for (const [w, l] of ws) { sum += l; if (sum >= half) return ws[ws.length - 1][0] > w * 1.5 ? w * 1.5 : ws.length > 1 && w > ws[0][0] * 1.5 ? w * 0.99 : Infinity; }
  return Infinity;
}

/** 平面図 1 枚から、その階の下図の線を作る（下敷きの画素の座標。pxPerPt: 画像 1pt あたりの画素）。線がほとんど無い図面（スキャン）は undefined */
export function floorArtFor(strokes: PStroke[], texts: PText[], place: { floorId: string; toWorld: ToWorld }, building: Building, fixtures: { type: string; floorId: string; x: number; y: number }[], pxPerPt: number): FloorArt | undefined {
  const t = place.toWorld, order = building.floors.findIndex((f) => f.id === place.floorId);
  // 下の階の屋根・ベランダも平面図に描かれるので、その階から下の外形の全部
  const floors = new Set(building.floors.slice(0, order + 1).map((f) => f.id));
  const ends = Object.values(building.walls).filter((w) => floors.has(w.floorId)).flatMap((w) => [building.corners[w.a], building.corners[w.b]]);
  if (order < 0 || ends.length < 6 || strokes.length > MAX_PICK) return undefined;
  const M = 250, b = boxOf(ends.map((p) => [p.x, p.y])), px = (x: number) => x / t.k + t.ox, py = (y: number) => t.oy - y / t.k;
  const keep = { x1: px(b.x1 - M), x2: px(b.x2 + M), y1: py(b.y2 + M), y2: py(b.y1 - M) };
  const taps = fixtures.filter((f) => f.type === 'outdoorFaucet' && f.floorId === place.floorId).map((f) => ({ x: px(f.x), y: py(f.y) }));
  const art = pickFloorArt(strokes, texts, t, keep, taps);
  if (art.length < 60 || art.reduce((a, s) => a + s.pts.length, 0) > MAX_ART_POINTS) return undefined;
  const heavy = boldFrom(art), line = (s: PStroke) => encodeLine(s.pts.map(([x, y]) => [x * pxPerPt, y * pxPerPt]));
  const marks = keptTexts(texts, t.k, keep).map((q) => ({ x: Math.round(q.x * pxPerPt * 10), y: Math.round(q.y * pxPerPt * 10), h: Math.max(1, Math.round(q.h * pxPerPt * 10)), s: q.s }));
  const fx = fixtures.filter((f) => f.floorId === place.floorId).map((f) => ({ t: f.type, x: Math.round(px(f.x) * pxPerPt * 10), y: Math.round(py(f.y) * pxPerPt * 10) }));
  return { thin: art.filter((s) => s.w < heavy).map(line), bold: art.filter((s) => s.w >= heavy).map(line), ...(marks.length ? { marks } : {}), ...(fx.length ? { fx } : {}) };
}
