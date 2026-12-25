/**
 * 配置図（または敷地の描かれた 1 階平面図）から敷地境界と道路を読む（純関数、図面座標 mm）。
 *
 * 1. 破線・一点鎖線の切れ端を、同じ向き・同じ位置の線どうしでつないで長い線にする
 * 2. 境界の候補から除く線: 家を横切る線（屋根・通り芯）、外壁と平行で外壁の長さ程度の近い線（軒・家の外形）
 * 3. 家の中心から外へ 0.5° おきに線を出し、家の外で最初に当たる線を拾う（「隣地境界線」「道路境界線」などの文字が
 *    添えられた線は、その手前 1.5m 以内のフェンス・ブロックの線より優先）。拾った線を角の順に並べ、隣どうしの交点を角にする
 * 4. 道路: 「道路境界線」の文字の辺。無ければ「前面道路」「幅員」の文字がある側の辺。
 *    幅員は「道路幅員6,070」「幅員：5.00ｍ」の文字、無ければ道路の向こう側の平行な線から測る。道路名は「町道292号」など
 * 読めないとき（家を囲む線が無い・形がおかしい）は null（作り物の境界を入れない）。
 */
import { isSimplePolygon, type Vec2 } from '../building';
import { pointInRing } from '../geo';
import type { SiteRoad } from '../doc';

export type WSeg = { x1: number; y1: number; x2: number; y2: number };
export type WText = { x: number; y: number; s: string };
export type BoundaryRead = {
  pts: Vec2[];
  roads: SiteRoad[];
  /** 図面の「敷地面積」(㎡) */
  areaRead?: number;
  /** 境界の文字（隣地境界線など）の付いた線で読んだ */
  byText: boolean;
  /** 幅員を文字でなく線の間隔から測った（目安。幅員には入れない）道路がある */
  widthFromLines?: boolean;
  /** 境界の文字（隣地境界線・道路境界線など）の付いた辺の数 */
  labeledEdges: number;
};

type Line = { th: number; c: number; s0: number; s1: number; ink: number; labeled?: boolean; road?: boolean };
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const ANG_TOL = 0.01; // rad（約 0.6°）
const OFF_TOL = 40; // mm
const GAP = 600; // 破線・一点鎖線のすき間(mm)
const MIN_LINE = 1500;
const u = (th: number) => ({ x: Math.cos(th), y: Math.sin(th) });
const pt = (l: Line, s: number): Vec2 => { const d = u(l.th); return { x: d.x * s - d.y * l.c, y: d.y * s + d.x * l.c }; };

/** 切れ端をつないだ長い線 */
export function mergeLines(segs: WSeg[]): Line[] {
  type P = { th: number; a: Vec2; b: Vec2; len: number };
  const ps: P[] = [];
  for (const g of segs) {
    const len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
    if (len < 20) continue;
    let th = Math.atan2(g.y2 - g.y1, g.x2 - g.x1);
    if (th < 0) th += Math.PI;
    if (th >= Math.PI - 1e-3) th -= Math.PI;
    ps.push({ th, a: { x: g.x1, y: g.y1 }, b: { x: g.x2, y: g.y2 }, len });
  }
  // 向きのまとめ: 長い線から順に、その向き ±ANG_TOL の線だけを集める（隣どうしをつなぐと、円弧・文字の線で
  // いろいろな向きが 1 つにつながってしまうので、連鎖はしない）。π と 0 の境目もまたぐ
  const byTh = ps.map((p, i) => ({ th: p.th, i })).sort((a, b) => a.th - b.th);
  const lower = (v: number) => { let lo = 0, hi = byTh.length; while (lo < hi) { const m = (lo + hi) >> 1; if (byTh[m].th < v) lo = m + 1; else hi = m; } return lo; };
  const used = new Uint8Array(ps.length);
  const groups: { th: number; items: P[] }[] = [];
  for (const seed of ps.map((_, i) => i).sort((a, b) => ps[b].len - ps[a].len)) {
    if (used[seed]) continue;
    const th0 = ps[seed].th, items: P[] = [];
    const take = (lo: number, hi: number) => { for (let k = lower(lo); k < byTh.length && byTh[k].th <= hi; k++) { const i = byTh[k].i; if (!used[i]) { used[i] = 1; items.push(ps[i]); } } };
    take(th0 - ANG_TOL, th0 + ANG_TOL);
    if (th0 - ANG_TOL < 0) take(th0 - ANG_TOL + Math.PI, Math.PI);
    if (th0 + ANG_TOL >= Math.PI) take(-1, th0 + ANG_TOL - Math.PI);
    groups.push({ th: th0, items });
  }
  const out: Line[] = [];
  for (const { th, items: grp } of groups) {
    const d = u(th);
    const items = grp.map((p) => {
      const sa = p.a.x * d.x + p.a.y * d.y, sb = p.b.x * d.x + p.b.y * d.y;
      return { c: (-d.y * p.a.x + d.x * p.a.y + -d.y * p.b.x + d.x * p.b.y) / 2, s0: Math.min(sa, sb), s1: Math.max(sa, sb), len: p.len };
    }).sort((p, q) => p.c - q.c);
    for (let k = 0; k < items.length;) {
      let m = k + 1;
      while (m < items.length && items[m].c - items[m - 1].c <= OFF_TOL) m++;
      const row = items.slice(k, m).sort((p, q) => p.s0 - q.s0);
      k = m;
      const c = row.reduce((t, p) => t + p.c * p.len, 0) / row.reduce((t, p) => t + p.len, 0);
      let cur: Line | null = null;
      for (const r of row) {
        if (cur && r.s0 <= cur.s1 + GAP) { cur.s1 = Math.max(cur.s1, r.s1); cur.ink += r.len; continue; }
        if (cur) out.push(cur);
        cur = { th, c, s0: r.s0, s1: r.s1, ink: r.len };
      }
      if (cur) out.push(cur);
    }
  }
  return out.filter((l) => l.s1 - l.s0 >= MIN_LINE && l.ink / (l.s1 - l.s0) >= 0.3);
}

/** 線分と線分の交差（端を ext だけ延ばす） */
function segHitsBox(l: Line, box: { x0: number; y0: number; x1: number; y1: number }): boolean {
  const a = pt(l, l.s0), b = pt(l, l.s1);
  // 線分を箱で切り取る（Liang–Barsky）
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - box.x0], [dx, box.x1 - a.x], [-dy, a.y - box.y0], [dy, box.y1 - a.y]]) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t0 <= t1;
}

const parseWidth = (s: string): number | undefined => {
  const m = /幅員[:：]?([\d,]+(?:\.\d+)?)(mm|m)?/.exec(norm(s));
  if (!m) return undefined;
  const raw = m[1];
  const v = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(v) || v <= 0) return undefined;
  const mm = raw.includes(',') || m[2] === 'mm' || (v >= 100 && m[2] !== 'm') ? v : v * 1000;
  return mm >= 1000 && mm <= 60000 ? Math.round(mm) : undefined;
};
/** 道路の種類（建築基準法の道路）。「建築基準法42条1項1号」「法第42条第2項」→「法42条1項1号」「法42条2項」 */
// 「法42条1項1号」「建築基準法第42条第2項」。法の付かない「42条1項1号道路」も（2026-12-25 実物）
const ROAD_KIND = /(?:(?:建築基準)?法第?|(?<![\d.]))42条第?(\d)項(?:第?(\d+)号)?/;
export function parseRoadKind(s: string): string | undefined {
  const m = ROAD_KIND.exec(norm(s));
  return m ? `法42条${m[1]}項${m[2] ? `${m[2]}号` : ''}` : undefined;
}
// 道路名: 「町道292号」「市道1号」、または「区8-1号線」「与那城58号線」（種類の「42条1項1号」は先に除いて読む）
const ROAD_NAME_RE = /(国道|県道|府道|都道|道道|市道|町道|村道|区道|私道)[0-9A-Za-z\-一-龥ぁ-んァ-ン]*?号線?|[一-龥ぁ-んァ-ン]{0,8}\d+(?:-\d+)?号線|(国道|県道|府道|都道|道道|市道|町道|村道|区道|私道)/;
const ROAD_NAME = { exec: (s: string) => ROAD_NAME_RE.exec(s.replace(new RegExp(ROAD_KIND.source, 'g'), ' ').replace(/^(?:前面)?道路/, '')) };

/**
 * 1 文字ずつに分かれた文字（縦書きの「道／路／幅／員」など）を、縦か横に並んだものどうしでつなぐ。
 * 隣の 1 文字までの距離がいちばん近い 1 文字の間隔の 1.6 倍以内（かつ 800mm 以内）で、並ぶ向きに沿っているものを 1 本にする（数字だけの並びはつながない）。
 * 縦は上（y の大きい方）から、横は左から読む。つないだ文字は元の 1 文字の代わりに置く
 */
/** 1 文字ずつの文字をつなぐ間隔の上限(mm)。1/200 の図面で 3mm の文字なら 600mm */
const MAX_CHAR_GAP = 800;
export function joinCharRuns(texts: WText[]): WText[] {
  const ones = texts.map((t, i) => ({ t, i })).filter((x) => norm(x.t.s).length === 1);
  if (ones.length < 2) return texts;
  const nn = ones.map((a) => Math.min(...ones.filter((b) => b !== a).map((b) => Math.hypot(a.t.x - b.t.x, a.t.y - b.t.y))));
  const used = new Set<number>();
  const out: WText[] = [];
  for (const dir of ['v', 'h'] as const) {
    const link = new Map<number, number>(); // k → 次の文字の番号（縦は下、横は右）
    ones.forEach((a, k) => {
      let best = -1, bd = Infinity;
      ones.forEach((b, j) => {
        if (j === k) return;
        const along = dir === 'v' ? a.t.y - b.t.y : b.t.x - a.t.x, side = dir === 'v' ? Math.abs(a.t.x - b.t.x) : Math.abs(a.t.y - b.t.y);
        if (along <= 0 || side > 0.3 * along || along > 1.6 * Math.min(nn[k], nn[j]) || along > MAX_CHAR_GAP) return;
        if (along < bd) { bd = along; best = j; }
      });
      if (best >= 0) link.set(k, best);
    });
    const hasPrev = new Set(link.values());
    const digitsOnly = (chain: number[]) => chain.every((c) => /^[\d.,]$/.test(norm(ones[c].t.s)));
    ones.forEach((_, k) => {
      if (hasPrev.has(k) || !link.has(k) || used.has(k)) return;
      const chain = [k];
      while (link.has(chain.at(-1)!) && !chain.includes(link.get(chain.at(-1)!)!) && !used.has(link.get(chain.at(-1)!)!)) chain.push(link.get(chain.at(-1)!)!);
      // 数字だけの並び（寸法の数字・番号）はつながない（離れた数字を 1 つの数にしない）
      if (chain.length < 2 || digitsOnly(chain)) return;
      chain.forEach((c) => used.add(c));
      const xs = chain.map((c) => ones[c].t);
      out.push({ x: xs.reduce((t, q) => t + q.x, 0) / xs.length, y: xs.reduce((t, q) => t + q.y, 0) / xs.length, s: xs.map((q) => norm(q.s)).join('') });
    });
  }
  if (!out.length) return texts;
  const drop = new Set([...used].map((k) => ones[k].i));
  return [...texts.filter((_, i) => !drop.has(i)), ...out];
}

/**
 * 「道路幅員」の文字と数字が別々の文字になっている図面: 文字のいちばん近く（reach mm 以内）の数字を幅員とみて、
 * 「道路幅員6,000」の 1 つの文字にした写しを足す（元の文字はそのまま）
 */
function pairWidthLabels(texts: WText[], reach: number): WText[] {
  const num = /^[\d,]+(?:\.\d+)?(?:mm|m)?$/;
  const extra: WText[] = [];
  for (const t of texts) {
    if (!/^(?:道路)?幅員[:：]?$/.test(norm(t.s))) continue;
    // 幅員らしい数字だけ（1〜60m。「17.448」のように小数 3 桁の境界の長さ(m)は除く）
    // 小数 3 桁の数字は、ほかに幅員らしい数字が無く、「境界線」の文字よりこの「幅員」の文字に近いときだけ（2026-12-25 実物:「道路幅員 6.800」）
    const bounds = texts.filter((q) => /境界線/.test(norm(q.s)));
    const near = (q: WText) => Math.hypot(q.x - t.x, q.y - t.y);
    const three = (q: WText) => /\.\d{3}$/.test(norm(q.s));
    const ok = (q: WText) => num.test(norm(q.s)) && parseWidth(`幅員${norm(q.s)}`) !== undefined && near(q) <= reach;
    const byNear = (p: WText, q: WText) => near(p) - near(q);
    const n = texts.filter((q) => ok(q) && !three(q)).sort(byNear)[0]
      ?? texts.filter((q) => ok(q) && three(q) && !bounds.some((b) => Math.hypot(q.x - b.x, q.y - b.y) < near(q))).sort(byNear)[0];
    if (n) extra.push({ x: t.x, y: t.y, s: `道路幅員${norm(n.s)}` });
  }
  return [...texts, ...extra];
}

/** 点から線分までの距離 */
function distSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

export function readBoundary(segs: WSeg[], texts: WText[], houseWalls: { a: Vec2; b: Vec2 }[]): BoundaryRead | null {
  if (!houseWalls.length) return null;
  texts = pairWidthLabels(joinCharRuns(texts), 1500);
  const hx = houseWalls.flatMap((w) => [w.a.x, w.b.x]), hy = houseWalls.flatMap((w) => [w.a.y, w.b.y]);
  const hb = { x0: Math.min(...hx), y0: Math.min(...hy), x1: Math.max(...hx), y1: Math.max(...hy) };
  const c0 = { x: (hb.x0 + hb.x1) / 2, y: (hb.y0 + hb.y1) / 2 };
  const all = mergeLines(segs);
  const lines = all.filter((l) => {
    // 家を横切る線（屋根・通り芯・間取り）
    if (segHitsBox(l, { x0: hb.x0 + 200, y0: hb.y0 + 200, x1: hb.x1 - 200, y1: hb.y1 - 200 })) return false;
    return true;
  });
  // 境界の文字を、いちばん近い（向きに沿った）線に付ける
  const lens = texts.filter((t) => /^\d{1,3}\.\d{3}$/.test(norm(t.s)));
  const roadOn = new Map<Line, number[]>(), sideOn = new Set<Line>();
  for (const t of texts) {
    const s = norm(t.s);
    if (!/境界/.test(s)) continue;
    let best: Line | null = null, bd = 1200;
    for (const l of lines) {
      const d = u(l.th);
      const along = t.x * d.x + t.y * d.y, off = Math.abs(-d.y * t.x + d.x * t.y - l.c);
      if (along < l.s0 - 500 || along > l.s1 + 500 || off > bd) continue;
      best = l; bd = off;
    }
    if (!best) continue;
    best.labeled = true;
    if (/道路境界/.test(s)) {
      // 添えられた辺の長さ（「道路境界線」のすぐ下の「1.000」。m）。無ければ線の長さとみる
      const n = lens.filter((q) => Math.hypot(q.x - t.x, q.y - t.y) <= 800).sort((p, q) => Math.hypot(p.x - t.x, p.y - t.y) - Math.hypot(q.x - t.x, q.y - t.y))[0];
      roadOn.set(best, [...(roadOn.get(best) ?? []), n ? Number(norm(n.s)) * 1000 : Infinity]);
    } else if (/隣地境界/.test(s)) sideOn.add(best);
  }
  // 「隣地境界線」も付いた長い線に、短い段（1m 程度）の「道路境界線」が寄っただけなら道路にしない（2026-12-25 実物: 角の 1m 程度の段）
  for (const [l, ls] of roadOn) if (!sideOn.has(l) || ls.some((v) => v >= (l.s1 - l.s0) * 0.3)) l.road = true;
  // 軒・家の外形: 外壁と平行で 1.5m 以内、家の幅程度（家の両端から 1.6m 以内）に収まる線（文字の付いた線は残す）。
  // 外壁は窓・出入口で切れているので、1 本の外壁ではなく家全体の幅と比べる
  const corners = houseWalls.flatMap((w) => [w.a, w.b]);
  const eaveLike = (l: Line) => {
    const d = u(l.th);
    const near = houseWalls.some((w) => {
      const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      if (L < 1) return false;
      const wx = (w.b.x - w.a.x) / L, wy = (w.b.y - w.a.y) / L;
      return Math.abs(d.x * wy - d.y * wx) <= 0.02 && Math.abs(-d.y * w.a.x + d.x * w.a.y - l.c) <= 1500;
    });
    if (!near) return false;
    const ss = corners.map((p) => p.x * d.x + p.y * d.y);
    return l.s0 >= Math.min(...ss) - 1600 && l.s1 <= Math.max(...ss) + 1600;
  };
  const cand = lines.filter((l) => l.labeled || !eaveLike(l));
  if (cand.length < 3) return null;

  // 家の中心から外へ線を出す
  const roadTexts = texts.filter((t) => /道路(?!境界)|幅員|号線/.test(norm(t.s)));
  const N = 720, EXT = 300, SIN_MIN = Math.sin((15 * Math.PI) / 180);
  const hits: (number | null)[] = [];
  for (let k = 0; k < N; k++) {
    const a = (2 * Math.PI * k) / N, r = { x: Math.cos(a), y: Math.sin(a) };
    // 家の箱から出るまでの距離
    const tx = r.x > 1e-9 ? (hb.x1 - c0.x) / r.x : r.x < -1e-9 ? (hb.x0 - c0.x) / r.x : Infinity;
    const ty = r.y > 1e-9 ? (hb.y1 - c0.y) / r.y : r.y < -1e-9 ? (hb.y0 - c0.y) / r.y : Infinity;
    const tHouse = Math.min(tx, ty);
    const hs: { i: number; t: number }[] = [];
    cand.forEach((l, i) => {
      const d = u(l.th);
      const cr = r.x * d.y - r.y * d.x;
      if (Math.abs(cr) < SIN_MIN) return;
      // c0 + r t が線の上: -d.y (c0.x + r.x t) + d.x (c0.y + r.y t) = c
      const t = (l.c - (-d.y * c0.x + d.x * c0.y)) / (-d.y * r.x + d.x * r.y);
      if (!(t > tHouse + 150)) return;
      const s = (c0.x + r.x * t) * d.x + (c0.y + r.y * t) * d.y;
      if (s < l.s0 - EXT || s > l.s1 + EXT) return;
      hs.push({ i, t });
    });
    hs.sort((p, q) => p.t - q.t);
    const first = hs[0];
    // 文字の無い線（塀・駐車場の線など）の 6m 先までに境界の文字の付いた線があればそちら（2026-12-23 大底邸: 1.5m では塀の線を拾った）。
    // ただし 1.5m より先で、間に道路の文字（道路中心線・幅員・道路名）があれば、それは道路の向こう側の線なので採らない
    const side = (l: Line, p: Vec2) => { const d = u(l.th); return Math.sign(-d.y * p.x + d.x * p.y - l.c); };
    const across = (near: Line, far: { i: number; t: number }) => {
      const F = cand[far.i], hit = { x: c0.x + r.x * far.t, y: c0.y + r.y * far.t };
      // 2 本の線の間にあり、どちらの線にも沿った範囲（線の端から 500 以内）にある道路の文字
      const within = (l: Line, p: Vec2) => { const d = u(l.th), s = p.x * d.x + p.y * d.y; return s >= l.s0 - 500 && s <= l.s1 + 500; };
      return roadTexts.some((x) => side(near, x) !== side(near, c0) && side(F, x) === side(F, c0) && within(near, x) && within(F, x) && Math.hypot(x.x - hit.x, x.y - hit.y) < 15000);
    };
    const lab = first && !cand[first.i].labeled ? hs.find((h) => cand[h.i].labeled && h.t <= first.t + 6000 && (h.t <= first.t + 1500 || !across(cand[first.i], h))) : undefined;
    hits.push((lab ?? first)?.i ?? null);
  }
  if (hits.filter((h) => h === null).length > N * 0.05) return null;
  // 続けて当たった線のまとまり（輪）。短すぎるまとまり（角のかすり）は除く
  type Run = { i: number; n: number };
  const runsOf = (hs: (number | null)[]): Run[] => {
    const rs: Run[] = [];
    for (const h of hs) { if (h === null) continue; const last = rs[rs.length - 1]; if (last && last.i === h) last.n++; else rs.push({ i: h, n: 1 }); }
    if (rs.length > 1 && rs[0].i === rs[rs.length - 1].i) { rs[0].n += rs.pop()!.n; }
    return rs;
  };
  let runs = runsOf(hits).filter((r) => r.n >= 3 || cand[r.i].labeled);
  runs = runsOf(runs.flatMap((r) => Array(r.n).fill(r.i)));
  // 境界の文字が付いた線だけでほぼ 1 周する（9 割以上）なら、文字の無い線（塀・駐車場の線など）のまとまりは除く（2026-12-23 大底邸）
  const labN = runs.filter((r) => cand[r.i].labeled).reduce((t, r) => t + r.n, 0);
  if (runs.filter((r) => cand[r.i].labeled).length >= 3 && labN >= runs.reduce((t, r) => t + r.n, 0) * 0.9) runs = runsOf(runs.filter((r) => cand[r.i].labeled).flatMap((r) => Array(r.n).fill(r.i)));
  if (runs.length < 3) return null;
  // 角: 隣どうしの線の交点（平行なら近い端どうしをつなぐ）。edgeLine[k]: 辺 k（pts[k] → pts[k+1]）の線
  const pts: Vec2[] = [], edgeLine: Line[] = [];
  for (let k = 0; k < runs.length; k++) {
    const A = cand[runs[(k - 1 + runs.length) % runs.length].i], B = cand[runs[k].i];
    const da = u(A.th), db = u(B.th);
    const cr = da.x * db.y - da.y * db.x;
    if (Math.abs(cr) < 0.05) {
      // 段のある敷地: A の端と B の端のいちばん近い組
      const ea = [pt(A, A.s0), pt(A, A.s1)], eb = [pt(B, B.s0), pt(B, B.s1)];
      let best: [Vec2, Vec2] = [ea[0], eb[0]], bd = Infinity;
      for (const p of ea) for (const q of eb) { const dd = Math.hypot(p.x - q.x, p.y - q.y); if (dd < bd) { bd = dd; best = [p, q]; } }
      if (bd > 5000) return null;
      pts.push(best[0]); edgeLine.push({ ...A, labeled: false, road: false });
      pts.push(best[1]); edgeLine.push(B);
      continue;
    }
    // A: -da.y x + da.x y = A.c,  B: -db.y x + db.x y = B.c
    const x = (A.c * db.x - B.c * da.x) / (-da.y * db.x + db.y * da.x);
    const y = Math.abs(da.x) > Math.abs(db.x) ? (A.c + da.y * x) / da.x : (B.c + db.y * x) / db.x;
    const p = { x, y };
    // 交点が線の端から離れすぎていれば読めていない
    const off = (l: Line) => { const d = u(l.th), s = p.x * d.x + p.y * d.y; return Math.max(0, l.s0 - s, s - l.s1); };
    if (off(A) > 3000 || off(B) > 3000) return null;
    pts.push(p); edgeLine.push(B);
  }
  const P = pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  const area = Math.abs(P.reduce((t, a, i) => { const b = P[(i + 1) % P.length]; return t + a.x * b.y - b.x * a.y; }, 0) / 2);
  if (!isSimplePolygon(P) || area > 5e9 || area < (hb.x1 - hb.x0) * (hb.y1 - hb.y0)) return null;
  if (!houseWalls.every((w) => pointInRing(w.a, P) && pointInRing(w.b, P))) return null;

  // 道路
  const edge = (k: number): [Vec2, Vec2] => [P[k], P[(k + 1) % P.length]];
  let roadEdges = edgeLine.map((l, k) => (l.road ? k : -1)).filter((k) => k >= 0);
  if (!roadEdges.length) {
    const hint = texts.filter((t) => /前面道路|^道路$|幅員/.test(norm(t.s)) && !pointInRing(t, P));
    const ks = new Set<number>();
    for (const t of hint) {
      let bk = -1, bd = 15000;
      for (let k = 0; k < P.length; k++) { const [a, b] = edge(k); const d = distSeg(t, a, b); if (d < bd) { bd = d; bk = k; } }
      if (bk >= 0) ks.add(bk);
    }
    roadEdges = [...ks].sort((a, b) => a - b);
  }
  const ccw = P.reduce((t, a, i) => { const b = P[(i + 1) % P.length]; return t + a.x * b.y - b.x * a.y; }, 0) > 0;
  let fromLines = false;
  const nearestEdge = (t: Vec2, only?: number[]) => { let bk = -1, bd = Infinity; for (let k = 0; k < P.length; k++) { if (only && !only.includes(k)) continue; const [a, b] = edge(k); const d = distSeg(t, a, b); if (d < bd) { bd = d; bk = k; } } return bk; };
  const roads: SiteRoad[] = roadEdges.map((k) => {
    const [a, b] = edge(k);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const near = (t: WText) => distSeg(t, a, b);
    // 幅員・道路名の文字は、敷地の外で いちばん近い辺がこの道路の辺のものだけ（角地で別の道路のものを使わない）
    // いちばん近い辺がこの道路の辺の文字。角の近くで隣地の辺とほぼ同じ近さ（差 1m 以内）なら道路の辺のほうに付ける（2026-12-25 実物: 敷地の角の外の「道路幅員 6.800」）
    const mine = (t: WText) => {
      if (pointInRing(t, P) || near(t) > 20000) return false;
      if (nearestEdge(t) === k) return true;
      const any = distSeg(t, ...edge(nearestEdge(t)));
      return nearestEdge(t, roadEdges) === k && near(t) <= any + 1000;
    };
    const wt = texts.map((t) => ({ t, w: parseWidth(t.s) })).filter((x) => x.w && mine(x.t)).sort((p, q) => near(p.t) - near(q.t))[0];
    const width = wt?.w;
    let widthGuess: number | undefined;
    if (!width) {
      // 道路の向こう側の平行な線（辺の長さの 3 割以上重なる）
      const L = Math.hypot(b.x - a.x, b.y - a.y), ex = (b.x - a.x) / L, ey = (b.y - a.y) / L;
      const out = ccw ? { x: ey, y: -ex } : { x: -ey, y: ex };
      const sa = a.x * ex + a.y * ey, sb = b.x * ex + b.y * ey;
      const ds = all.flatMap((l) => {
        const d = u(l.th);
        if (Math.abs(d.x * ey - d.y * ex) > 0.035) return [];
        const p0 = pt(l, (l.s0 + l.s1) / 2), dist = (p0.x - mid.x) * out.x + (p0.y - mid.y) * out.y;
        if (dist < 1500 || dist > 20000) return [];
        const q0 = pt(l, l.s0), q1 = pt(l, l.s1), la = q0.x * ex + q0.y * ey, lb = q1.x * ex + q1.y * ey;
        const ov = Math.min(Math.max(sa, sb), Math.max(la, lb)) - Math.max(Math.min(sa, sb), Math.min(la, lb));
        return ov >= 0.3 * L ? [{ dist, solid: l.ink / (l.s1 - l.s0) >= 0.8 }] : [];
      }).sort((p, q) => p.dist - q.dist);
      if (ds.length) {
        const twice = ds.find((d) => Math.abs(d.dist - 2 * ds[0].dist) <= 0.1 * d.dist);
        // 中心線（一点鎖線）とその 2 倍の所の線 → 2 倍の所。1 本だけなら、実線は向こう側、鎖線は中心線とみる
        const w = twice ? twice.dist : ds[0].solid ? ds[0].dist : 2 * ds[0].dist;
        widthGuess = Math.round(w / 10) * 10;
        fromLines = true;
      }
    }
    const nm = texts.map((t) => ({ t, m: ROAD_NAME.exec(norm(t.s)) })).filter((x) => x.m && mine(x.t)).sort((p, q) => near(p.t) - near(q.t))[0];
    const kd = texts.map((t) => ({ t, k: parseRoadKind(t.s) })).filter((x) => x.k && mine(x.t)).sort((p, q) => near(p.t) - near(q.t))[0];
    return { edge: k, ...(width ? { width } : {}), ...(widthGuess ? { widthGuess } : {}), ...(nm ? { name: nm.m![0].trim() } : {}), ...(kd ? { kind: kd.k } : {}) };
  });
  const am = texts.map((t) => /敷地面積[:：]?([\d,]+(?:\.\d+)?)(?:m2|m²)/.exec(norm(t.s))).find(Boolean);
  const areaRead = am ? Number(am[1].replace(/,/g, '')) : undefined;
  return { pts: P, roads, ...(areaRead && areaRead > 0 ? { areaRead } : {}), byText: edgeLine.some((l) => l.labeled), labeledEdges: edgeLine.filter((l) => l.labeled).length, ...(fromLines ? { widthFromLines: true } : {}) };
}
