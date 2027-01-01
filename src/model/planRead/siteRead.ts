/**
 * 配置図を読む（純関数）。
 * - 記号の大きさは図面の凡例から測る（汚水公共桝・汚水桝・雨水桝）。凡例そのものは数えない
 * - 汚水公共桝（大きな四角の中に ☒）・汚水桝（☒）・雨水桝（□）・水道メーター（「WM」）・敷地の高さ（「GL−950」）・BM（「BM+550=GL±0」「設計GL±0=BM+950」「設計GL:KBM+150」）と BM 基準の高さ（「KBM+300」）
 * - 配置図には通り芯が無いことが多いので、平面図の外壁と配置図の線の重なりで位置を合わせる（alignSite）
 */
import type { Vec2 } from '../building';
import type { FixtureType } from '../fixtures';
import { readNorth } from './northRead';
import { toWorldX, toWorldY, type PSeg, type PText, type ToWorld, type VectorPage } from './sheet';

export type SiteItem = { type: Extract<FixtureType, 'publicSewage' | 'manholeSewage' | 'manholeRain' | 'waterMeter' | 'outdoorFaucet'>; p: Vec2 };
/** 配置図から読めたもの（紙の座標 pt）。levels: 敷地の高さ（設計 GL からの mm）、bm: BM から GL±0 までの高さ(mm) */
export type SiteRead = {
  legend: { publicSewer?: number; sewer?: number; rain?: number } | null;
  items: SiteItem[];
  levels: { p: Vec2; gl: number; /** BM 基準の高さを GL 基準に直したもの */ kbm?: true }[];
  bm?: number;
  /** 「下水引込へ」などの文字の位置（公共ますの記号が無いとき、下水の引込側＝下流端のマスの手がかり） */
  sewerOut?: Vec2;
  /** 「前面道路」の文字の位置と幅員(mm) */
  road?: { p: Vec2; width?: number };
  /** 真北の向き（紙の上から時計回りの度）。真北の矢印が読めたときだけ */
  north?: number;
  /** BM 基準で書かれた高さ（「KBM+300」など）のうち、設計 GL との関係が書いてなくて使えなかった数 */
  kbmUnused?: number;
};

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const len = (s: PSeg) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
const LEGEND: Record<string, 'publicSewer' | 'sewer' | 'rain' | 'meter' | 'level' | 'other'> = {
  汚水公共桝: 'publicSewer', 公共桝: 'publicSewer', 汚水公共ます: 'publicSewer', 公共ます: 'publicSewer',
  汚水桝: 'sewer', 汚水ます: 'sewer', 雨水桝: 'rain', 雨水ます: 'rain', 水道メーター: 'meter', 敷地レベル: 'level',
  // 凡例の行として除くだけ（記号は数えない）
  立水栓: 'other', 散水栓: 'other', 浸透槽: 'other', 浸透桝: 'other', 玄関位置: 'other', 給湯器: 'other',
};
/** 四角の横の円・円弧（短い線の集まり）の中心と半径（最小二乗の円の当てはめ。半分しか描かれていない円でもよい）。円らしくなければ null */
export function circleNear(segs: PSeg[], b: { cx: number; cy: number; size: number }, reach: number): { c: Vec2; r: number } | null {
  const pts = segs.filter((s) => len(s) < 0.8).flatMap((s) => [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }])
    .filter((m) => Math.hypot(m.x - b.cx, m.y - b.cy) < reach && (Math.abs(m.x - b.cx) > b.size / 2 + 0.1 || Math.abs(m.y - b.cy) > b.size / 2 + 0.1));
  // 当てはめて、円から外れた点（近くの破線など）を除いてもう一度
  const first = fitCircle(pts);
  if (!first) return null;
  const on = pts.filter((p) => Math.abs(Math.hypot(p.x - first.c.x, p.y - first.c.y) - first.r) < 0.4);
  const fit = on.length >= 12 ? fitCircle(on) : null;
  return fit && fit.r > 0.3 && fit.sd < fit.r * 0.15 ? { c: fit.c, r: fit.r } : null;
}

/** 最小二乗の円（x² + y² + D·x + E·y + F = 0 を 3×3 の連立方程式で解く） */
function fitCircle(pts: Vec2[]): { c: Vec2; r: number; sd: number } | null {
  if (pts.length < 12) return null;
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0];
  for (const p of pts) {
    const row = [p.x, p.y, 1], z = -(p.x * p.x + p.y * p.y);
    for (let i = 0; i < 3; i++) { v[i] += row[i] * z; for (let j = 0; j < 3; j++) m[i][j] += row[i] * row[j]; }
  }
  const det = (a: number[][]) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d0 = det(m);
  if (Math.abs(d0) < 1e-9) return null;
  const col = (k: number) => m.map((r, i) => r.map((x, j) => (j === k ? v[i] : x)));
  const [D, E, F] = [0, 1, 2].map((k) => det(col(k)) / d0);
  const c = { x: -D / 2, y: -E / 2 };
  const r2 = c.x * c.x + c.y * c.y - F;
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2);
  const sd = Math.sqrt(pts.reduce((t, p) => t + (Math.hypot(p.x - c.x, p.y - c.y) - r) ** 2, 0) / pts.length);
  return { c, r, sd };
}

export type Box = { cx: number; cy: number; size: number; cross: boolean };

/**
 * 凡例の立水栓（□○）と同じ形か: 四角の上下左右、凡例と同じ離れの所に、凡例と同じ半径の円（半分以上描かれていればよい）がある。
 * 雨どいの丸（大きさ・離れが違う）や近くの別の円弧と見分ける
 */
export function isFaucet(segs: PSeg[], b: Box, f: { r: number; off: number }): boolean {
  const pts = segs.filter((s) => len(s) < 0.8).flatMap((s) => [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }])
    .filter((p) => Math.hypot(p.x - b.cx, p.y - b.cy) < f.off + f.r * 1.5);
  for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const c = { x: b.cx + ux * f.off, y: b.cy + uy * f.off };
    const on = pts.filter((p) => Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - f.r) < Math.max(0.3, f.r * 0.15));
    // 円の回り 12 区分のうち半分以上に点がある
    const bins = new Set(on.map((p) => Math.floor(((Math.atan2(p.y - c.y, p.x - c.x) + Math.PI) / (2 * Math.PI)) * 12) % 12));
    if (bins.size >= 6) return true;
  }
  return false;
}


/** 軸に平行な四角（上下の辺がそろっている）を探す。sizes の大きさ（±15%）だけ */
export function findBoxes(segs: PSeg[], sizes: number[]): Box[] {
  const hs = segs.filter((s) => Math.abs(s.y1 - s.y2) < 0.05 && sizes.some((z) => Math.abs(len(s) - z) <= z * 0.15));
  const out: Box[] = [];
  for (const h of hs) {
    const x0 = Math.min(h.x1, h.x2), x1 = Math.max(h.x1, h.x2), L = x1 - x0;
    const other = hs.find((g) => g !== h && Math.abs(Math.min(g.x1, g.x2) - x0) < 0.4 && Math.abs(Math.max(g.x1, g.x2) - x1) < 0.4 && Math.abs(g.y1 - h.y1 - L) < 0.4);
    if (!other) continue;
    const cx = (x0 + x1) / 2, cy = h.y1 + L / 2;
    if (out.some((b) => Math.hypot(b.cx - cx, b.cy - cy) < 0.3 && Math.abs(b.size - L) < 0.3)) continue;
    // 縦の辺もある（同じ間隔の平行線・ハッチを四角と取り違えない）
    const side = (x: number) => segs.some((s) => Math.abs(s.x1 - s.x2) < 0.05 && Math.abs(s.x1 - x) < 0.4 && Math.min(s.y1, s.y2) <= h.y1 + 0.4 + L * 0.2 && Math.max(s.y1, s.y2) >= h.y1 + L * 0.8 - 0.4);
    if (!side(x0) || !side(x1)) continue;
    // ×: 四角の中で、中心近くを通る右上がり・右下がりの斜めの線（角まで届かなくてもよい）
    const inside = (s: PSeg) => [s.x1, s.x2].every((x) => x >= x0 - 0.3 && x <= x1 + 0.3) && [s.y1, s.y2].every((y) => y >= h.y1 - 0.3 && y <= h.y1 + L + 0.3);
    const through = (s: PSeg) => { const d = Math.abs((s.x2 - s.x1) * (s.y1 - cy) - (s.x1 - cx) * (s.y2 - s.y1)) / Math.max(len(s), 1e-6); return d < L * 0.12; };
    const diags = segs.filter((s) => inside(s) && len(s) >= L * 0.5 && Math.abs(s.x1 - s.x2) > 0.1 && Math.abs(s.y1 - s.y2) > 0.1 && through(s));
    const cross = diags.some((s) => (s.x2 - s.x1) * (s.y2 - s.y1) > 0) && diags.some((s) => (s.x2 - s.x1) * (s.y2 - s.y1) < 0);
    out.push({ cx, cy, size: L, cross });
  }
  return out;
}

/**
 * BM（基準の高さ）から設計 GL±0 までの高さ(mm)。書き方は図面によって違う:
 * 「BM+550=GL±0」「設計GL±0=BM+950」（南風原町の実物）「設計GL:KBM+150」（KBM 基準の配置図の実物）。読めなければ undefined
 */
export function readBm(text: string): number | undefined {
  const s = bmText(text);
  // 「現況GL」「道路GL」「平均GL」「隣地GL」は設計 GL ではないので読まない
  const a = new RegExp(`K?BM([+-])${NUM}=(?:設計)?GL±0`).exec(s);
  if (a) return (a[1] === '-' ? -1 : 1) * Number(a[2]);
  const b = new RegExp(`(?<!現況|道路|平均|隣地)GL(?:±0)?[=:]K?BM(?:(±)0?(?![\\d.])|([+-])${NUM})`).exec(s);
  if (b) return b[1] ? 0 : (b[2] === '-' ? -1 : 1) * Number(b[3]);
  // BM を左に書いた逆向き（「BM=GL-550」= BM は GL より 550 低い → 設計 GL = BM + 550）
  const c = new RegExp(`K?BM(?:\\([^()]{1,12}\\))?[=:](?:設計)?GL(?:(±)0?(?![\\d.])|([+-])${NUM})`).exec(s);
  if (c) return c[1] ? 0 : (c[2] === '-' ? 1 : -1) * Number(c[3]);
  return undefined;
}
/** 高さの数（mm）: 桁区切りのカンマは外す。「0.95m」のような m の数や小数は読まない */
const NUM = '(\\d+)(?![\\d.]|m(?!m))';
const bmText = (text: string) => norm(text).replace(/[−‐‑–]/g, '-').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');

export function readSite(page: VectorPage): SiteRead {
  // 凡例: ラベルの左の同じ行にある記号の大きさ
  const all = page.texts.map((t) => ({ t, k: LEGEND[norm(t.s)] })).filter((x) => x.k);
  // 凡例: 縦に並んだ 3 つ以上のラベル（図の中の説明の「水道メーター」などは凡例にしない）
  const labels = all.filter(({ t }) => all.filter((o) => Math.abs(o.t.x - t.x) < 40 && Math.abs(o.t.y - t.y) < 120).length >= 3);
  const rows = labels.map(({ t }) => ({ y: t.y, x0: t.x - 110, x1: t.x + 5 }));
  const inLegend = (p: Vec2) => rows.some((r) => Math.abs(p.y - r.y) < 4 && p.x >= r.x0 && p.x <= r.x1);
  const sizeOf = (t: PText) => {
    const near = page.segs.filter((s) => len(s) >= 2.5 && Math.abs((s.y1 + s.y2) / 2 - t.y) <= 3.5 && Math.min(s.x1, s.x2) >= t.x - 110 && Math.max(s.x1, s.x2) <= t.x - 3);
    if (!near.length) return undefined;
    const xs = near.flatMap((s) => [s.x1, s.x2]);
    return Math.max(...xs) - Math.min(...xs);
  };
  const legend: NonNullable<SiteRead['legend']> = {};
  for (const { t, k } of labels) if (k === 'publicSewer' || k === 'sewer' || k === 'rain') legend[k] ??= sizeOf(t);
  const has = Object.values(legend).some((v) => v !== undefined);
  // 立水栓の凡例（□ と横の ○）: 円の半径と、四角の中心から円の中心までの距離
  const faucetLabel = labels.find(({ k, t }) => k === 'other' && /立水栓/.test(norm(t.s)));
  let faucet: { r: number; off: number } | null = null;
  if (faucetLabel && legend.rain) {
    const fb = findBoxes(page.segs, [legend.rain]).find((b) => Math.abs(b.cy - faucetLabel.t.y) < 3.5 && b.cx > faucetLabel.t.x - 110 && b.cx < faucetLabel.t.x);
    const c = fb && circleNear(page.segs, fb, fb.size * 2);
    if (fb && c) faucet = { r: c.r, off: Math.hypot(c.c.x - fb.cx, c.c.y - fb.cy) };
  }
  // 四角の中に文字がある（「WM」の枠・番号の札）ものは ます にしない
  const hasText = (b: Box) => page.texts.some((t) => Math.abs(t.x - b.cx) < b.size / 2 && Math.abs(t.y - b.cy) < b.size / 2);

  const items: SiteItem[] = [];
  if (has) {
    const sizes = [legend.publicSewer, legend.sewer, legend.rain].filter((v): v is number => v !== undefined);
    const boxes = findBoxes(page.segs, sizes).filter((b) => !inLegend({ x: b.cx, y: b.cy }) && !hasText(b));
    const is = (b: Box, z?: number) => z !== undefined && Math.abs(b.size - z) <= z * 0.15;
    const used = new Set<Box>();
    // 公共桝: 大きな四角の中に ☒（凡例の大きさが汚水桝と区別できるときだけ）
    if (legend.publicSewer && (!legend.sewer || legend.publicSewer > legend.sewer * 1.15)) {
      for (const b of boxes.filter((x) => is(x, legend.publicSewer))) {
        const inner = boxes.find((x) => x !== b && x.size < b.size && Math.hypot(x.cx - b.cx, x.cy - b.cy) < 0.5);
        if (!inner) continue;
        used.add(b); used.add(inner);
        items.push({ type: 'publicSewage', p: { x: b.cx, y: b.cy } });
      }
    }
    for (const b of boxes) {
      if (used.has(b)) continue;
      if (b.cross && is(b, legend.sewer)) items.push({ type: 'manholeSewage', p: { x: b.cx, y: b.cy } });
      else if (!b.cross && faucet && isFaucet(page.segs, b, faucet)) items.push({ type: 'outdoorFaucet', p: { x: b.cx, y: b.cy } });
      else if (!b.cross && is(b, legend.rain) && !is(b, legend.publicSewer)) items.push({ type: 'manholeRain', p: { x: b.cx, y: b.cy } });
    }
  }
  const levels: SiteRead['levels'] = [];
  let bm: number | undefined;
  let sewerOut: Vec2 | undefined;
  const kbmLevels: { p: Vec2; v: number }[] = [];
  for (const t of page.texts) {
    const s = norm(t.s);
    if (inLegend(t)) continue;
    if (s === 'WM') items.push({ type: 'waterMeter', p: { x: t.x, y: t.y } });
    const m = /^GL([±+\-−])(\d*)$/.exec(s);
    if (m) levels.push({ p: { x: t.x, y: t.y }, gl: m[1] === '±' ? 0 : (m[1] === '+' ? 1 : -1) * Number(m[2] || 0) });
    // 書き方が 2 つ以上あれば「設計GL」と書いたものを優先する
    const b = readBm(s);
    if (b !== undefined && (bm === undefined || /設計GL/.test(s))) bm = b;
    // KBM 基準の高さ（「KBM+300」）: 設計 GL と KBM の関係が分かってから GL 基準に直す
    const kb = /^K?BM(?:(±)0?|([+-])(\d+))$/.exec(bmText(t.s));
    if (kb) kbmLevels.push({ p: { x: t.x, y: t.y }, v: kb[1] ? 0 : (kb[2] === '+' ? 1 : -1) * Number(kb[3]) });
    if (!sewerOut && /下水.{0,3}引込/.test(s)) sewerOut = { x: t.x, y: t.y };
  }
  // 設計 GL = BM + bm なので、BM 基準の高さ v は GL 基準で v − bm。基準の関係が書いてなければ使わない（推測で入れない）
  if (bm !== undefined) for (const k of kbmLevels) levels.push({ p: k.p, gl: k.v - bm, kbm: true });
  // 凡例が無ければ文字から。「量水器」の横の「WM」は上で数えたものと同じ物（同じ位置の同じ種類は 1 つ）
  if (!has) for (const it of textItems(page.texts, page.segs)) if (!items.some((o) => o.type === it.type && Math.hypot(o.p.x - it.p.x, o.p.y - it.p.y) < 3)) items.push(it);
  // 凡例があってもメーターの記号が凡例に無いことが多い: 記号で読めなければ「水道メーター」の文字から（2026-12-23 大底邸）
  if (has && !items.some((o) => o.type === 'waterMeter')) items.push(...textItems(page.texts, page.segs).filter((it) => it.type === 'waterMeter' && !inLegend(it.p)));
  const road = readRoad(page.texts);
  const north = readNorth(page)?.deg;
  return { legend: has ? legend : null, items, levels, ...(bm !== undefined ? { bm } : {}), ...(sewerOut ? { sewerOut } : {}), ...(road ? { road } : {}), ...(north !== undefined ? { north } : {}), ...(bm === undefined && kbmLevels.length ? { kbmUnused: kbmLevels.length } : {}) };
}

/** 引出線の線とみなす長さの下限(pt)（先の丸・矢印の細かい線は除く）と、線の端どうしがつながっているとみなす離れ(pt) */
const LEADER_MIN = 5, LEADER_JOIN = 0.6;
/**
 * 注記の引出線が指している所（2026-12-23 実物: 「水道ﾒｰﾀｰ:／袖壁埋め込み」は敷地の外に書かれ、線の先の丸が敷地の中のメーター）。
 * 文字（続く行を含む）のすぐ下の横線の端から、斜めの線をたどった先。斜めの線が無ければ undefined（表の枠・下線は引出線ではない）
 */
function leaderEnd(t: PText, texts: PText[], segs: PSeg[]): Vec2 | undefined {
  let last = t;
  for (;;) {
    const next = texts.find((o) => o.y > last.y + 1 && o.y - last.y <= t.h * 1.8 && Math.abs(o.x - t.x) <= t.h * 4);
    if (!next) break;
    last = next;
  }
  const long = segs.filter((s) => len(s) >= LEADER_MIN);
  const flat = (s: PSeg) => Math.abs(s.y1 - s.y2) < 0.1;
  const slanted = long.filter((s) => Math.abs(s.x1 - s.x2) > 0.5 && Math.abs(s.y1 - s.y2) > 0.5);
  const joined = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y) <= LEADER_JOIN;
  const ends = (s: PSeg): [Vec2, Vec2] => [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }];
  const shelves = long.filter((s) => flat(s) && s.y1 > t.y && s.y1 - last.y <= t.h * 1.5 && Math.min(s.x1, s.x2) <= t.x && Math.max(s.x1, s.x2) >= t.x)
    .sort((a, b) => Math.abs(a.y1 - last.y) - Math.abs(b.y1 - last.y));
  for (const shelf of shelves) for (const start of ends(shelf)) {
    let p = start;
    const used = new Set<PSeg>();
    for (;;) {
      const s = slanted.find((o) => !used.has(o) && ends(o).some((e) => joined(e, p)));
      if (!s) break;
      used.add(s);
      const [a, b] = ends(s);
      p = joined(a, p) ? b : a;
    }
    if (used.size) return p;
  }
  return undefined;
}

/** 「汚」の丸を公共ます（つなぐ先）とみなす「既設汚水枡に接続」「公共」などの文字までの距離(pt)、「量水器」の横の「W」の記号までの距離(pt) */
const PUBLIC_NEAR = 60, METER_MARK = 20;
/**
 * 凡例の無い配置図の文字から置く物（2026-11-29 実物）: 丸の中の「汚」→ 汚水ます（近くに「既設汚水枡」「公共」の文字があれば汚水公共ます＝つなぐ先）、
 * 「量水器」「水道メーター」→ 水道メーター（すぐ横の「W」「WM」の記号、引出線があればその先の位置）
 */
function textItems(texts: PText[], segs: PSeg[]): SiteItem[] {
  const out: SiteItem[] = [];
  for (const t of texts) {
    const s = norm(t.s);
    if (s === '汚') {
      const pub = texts.some((o) => o !== t && /既設汚水[桝枡ます]|公共[桝枡ます]/.test(norm(o.s)) && Math.hypot(o.x - t.x, o.y - t.y) <= PUBLIC_NEAR);
      out.push({ type: pub ? 'publicSewage' : 'manholeSewage', p: { x: t.x, y: t.y } });
    } else if (/^(量水器|水道メーター)(\(.*\))?[:：]?$/.test(s)) { // 「水道ﾒｰﾀｰ:」（「袖壁埋め込み」などの注記が続く。2026-12-23 大底邸）
      const mark = texts.filter((o) => /^WM?$/.test(norm(o.s)) && Math.hypot(o.x - t.x, o.y - t.y) <= METER_MARK).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0];
      out.push({ type: 'waterMeter', p: mark ? { x: mark.x, y: mark.y } : leaderEnd(t, texts, segs) ?? { x: t.x, y: t.y } });
    }
  }
  return out;
}

/**
 * 道路の位置: 「道路境界線」の文字（境界の線の上に書かれる）の平均。無ければ「前面道路」の文字（道路の中の離れた所に書かれることが多い）。
 * どちらも無ければ undefined。幅員は「幅員：5.00ｍ」(mm)
 */
function readRoad(texts: PText[]): SiteRead['road'] {
  const name = texts.find((t) => /^前面道路/.test(norm(t.s)));
  const edge = texts.filter((t) => /^道路境界線?$/.test(norm(t.s)));
  if (!name && !edge.length) return undefined;
  const p = edge.length ? { x: edge.reduce((a, t) => a + t.x, 0) / edge.length, y: edge.reduce((a, t) => a + t.y, 0) / edge.length } : { x: name!.x, y: name!.y };
  const w = texts.map((t) => /幅員[:：]?(\d+(?:\.\d+)?)[mｍM]/.exec(norm(t.s))).find(Boolean);
  return { p, ...(w ? { width: Math.round(Number(w[1]) * 1000) } : {}) };
}

/** 平面図の外壁（芯 a→b、厚さ t、図面座標 mm） */
export type RefWall = { a: Vec2; b: Vec2; t: number };
type AxisLine = { v: boolean; c: number; lo: number; hi: number };
/** 配置図の線で家の外形とみなす長さの下限(mm) */
const MIN_LINE = 900;
/** 外壁の線と重なっているとみなす離れ(mm) */
const NEAR = 30;

/**
 * 配置図（縮尺 k mm/pt、回転なし）を平面図の外壁に合わせる。外壁の芯・外面・内面と配置図の縦横の線のずれを数え、
 * 重なる長さがいちばん長いずれを採る。外壁の長さの 7 割以上、かつ縦・横それぞれ向かい合う外壁に重ならなければ null（合わせられない）
 */
export function alignSite(page: VectorPage, k: number, ref: RefWall[]): ToWorld | null {
  const site: AxisLine[] = page.segs.filter((s) => len(s) * k >= MIN_LINE && (Math.abs(s.x1 - s.x2) < 0.05 || Math.abs(s.y1 - s.y2) < 0.05)).map((s) => {
    const v = Math.abs(s.x1 - s.x2) < 0.05;
    const [x1, y1, x2, y2] = [s.x1 * k, -s.y1 * k, s.x2 * k, -s.y2 * k];
    return { v, c: v ? x1 : y1, lo: v ? Math.min(y1, y2) : Math.min(x1, x2), hi: v ? Math.max(y1, y2) : Math.max(x1, x2) };
  });
  const walls = ref.filter((w) => Math.abs(w.a.x - w.b.x) < 1 || Math.abs(w.a.y - w.b.y) < 1).map((w) => {
    const v = Math.abs(w.a.x - w.b.x) < 1;
    return { v, c: v ? w.a.x : w.a.y, lo: v ? Math.min(w.a.y, w.b.y) : Math.min(w.a.x, w.b.x), hi: v ? Math.max(w.a.y, w.b.y) : Math.max(w.a.x, w.b.x), t: w.t };
  });
  const perimeter = walls.reduce((s, w) => s + (w.hi - w.lo), 0);
  if (!site.length || perimeter <= 0) return null;
  const votes = (v: boolean) => {
    const m = new Map<number, number>();
    for (const s of site.filter((x) => x.v === v)) for (const w of walls.filter((x) => x.v === v)) for (const o of [-w.t / 2, 0, w.t / 2]) {
      const d = Math.round((w.c + o - s.c) / 10) * 10;
      m.set(d, (m.get(d) ?? 0) + Math.min(s.hi - s.lo, w.hi - w.lo));
    }
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 20).map((x) => x[0]);
  };
  /** ずれ (dx, dy) で外壁と重なる長さ: 外壁ごとに、芯・外面・内面のどれかに乗る線の長さ（外壁の長さまで） */
  const score = (dx: number, dy: number) => walls.reduce((sum, w) => {
    let got = 0;
    for (const s of site) {
      if (s.v !== w.v) continue;
      const c = s.c + (s.v ? dx : dy), lo = s.lo + (s.v ? dy : dx), hi = s.hi + (s.v ? dy : dx);
      if (![-w.t / 2, 0, w.t / 2].some((o) => Math.abs(c - (w.c + o)) <= NEAR)) continue;
      got += Math.max(0, Math.min(hi, w.hi) - Math.max(lo, w.lo));
    }
    return sum + Math.min(got, w.hi - w.lo);
  }, 0);
  let best: { dx: number; dy: number; s: number } | null = null;
  for (const dx of votes(true)) for (const dy of votes(false)) {
    const s = score(dx, dy);
    if (!best || s > best.s) best = { dx, dy, s };
  }
  if (!best) return null;
  // 外壁の長さの 7 割以上、かつ縦・横それぞれ向かい合う 2 か所以上の外壁に重なる（軒の線の 2 辺だけで合わせない）
  const b0 = best;
  /** 外壁 1 本に重なる線の長さ（途切れた線は足す） */
  const covered = (w: (typeof walls)[number]) => site.reduce((sum, s) => {
    if (s.v !== w.v) return sum;
    const c = s.c + (w.v ? b0.dx : b0.dy), lo = s.lo + (w.v ? b0.dy : b0.dx), hi = s.hi + (w.v ? b0.dy : b0.dx);
    if (![-w.t / 2, 0, w.t / 2].some((o) => Math.abs(c - (w.c + o)) <= NEAR)) return sum;
    return sum + Math.max(0, Math.min(hi, w.hi) - Math.max(lo, w.lo));
  }, 0);
  const hit = (v: boolean) => {
    const cs = walls.filter((w) => w.v === v && covered(w) > (w.hi - w.lo) * 0.5).map((w) => w.c);
    return cs.length >= 2 && Math.max(...cs) - Math.min(...cs) > 1000;
  };
  if (best.s < 0.7 * perimeter || !hit(true) || !hit(false)) return null;
  // world x = px·k + dx = (px − ox)·k、world y = −py·k + dy = (oy − py)·k
  return { ox: -best.dx / k, oy: best.dy / k, k };
}

/** 長い線（図面座標 mm）。u は向き（x ≥ 0 にそろえた単位ベクトル） */
type LongLine = { x1: number; y1: number; x2: number; y2: number; ux: number; uy: number; len: number; /** 重み（ハッチのように密に並んだ線は小さい） */ w: number };
/** 長い線とみなす長さ(mm)、1 枚から使う本数、同じ線のつなぐすき間(mm) */
const LONG = 1500, MAX_LONG = 400, LINE_GAP = 600;
/** 平行とみなす向きのずれ（外積）、重なるとみなす離れ(mm)、ずれの候補の数 */
const PARALLEL = 0.005, ON_LINE = 25, CANDIDATES = 40, AXIS_CANDIDATES = 12;
/** 両端がそろう線とみなす端のずれ(mm) */
const SAME_END = 60;
/** 密に並んだ線とみなす離れ(mm)と、そのうち重みを減らさない本数（壁の両面・仕上げの線） */
const DENSE = 200, DENSE_FREE = 2;

/** 同じ向き・同じ線上の短い線（破線・途切れた線）をつなぎ、LONG 以上の線を長い順に MAX_LONG 本 */
function longLines(segs: { x1: number; y1: number; x2: number; y2: number }[]): LongLine[] {
  const groups = new Map<string, { ux: number; uy: number; n: number; t0: number; t1: number }[]>();
  for (const s of segs) {
    const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (!(L >= 50)) continue;
    let ux = (s.x2 - s.x1) / L, uy = (s.y2 - s.y1) / L;
    if (ux < -1e-9 || (Math.abs(ux) <= 1e-9 && uy < 0)) { ux = -ux; uy = -uy; }
    const n = -uy * s.x1 + ux * s.y1, a = ux * s.x1 + uy * s.y1, b = ux * s.x2 + uy * s.y2;
    const key = `${Math.round((Math.atan2(uy, ux) * 180) / Math.PI / 0.2)},${Math.round(n / 30)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push({ ux, uy, n, t0: Math.min(a, b), t1: Math.max(a, b) });
  }
  const out: LongLine[] = [];
  for (const g of groups.values()) {
    g.sort((p, q) => p.t0 - q.t0);
    const { ux, uy, n } = g[0];
    let lo = g[0].t0, hi = g[0].t1;
    const flush = () => { if (hi - lo >= LONG) out.push({ x1: ux * lo - uy * n, y1: uy * lo + ux * n, x2: ux * hi - uy * n, y2: uy * hi + ux * n, ux, uy, len: hi - lo, w: 1 }); };
    for (const e of g.slice(1)) {
      if (e.t0 <= hi + LINE_GAP) hi = Math.max(hi, e.t1);
      else { flush(); lo = e.t0; hi = e.t1; }
    }
    flush();
  }
  const top = out.sort((p, q) => q.len - p.len).slice(0, MAX_LONG);
  // ハッチ・屋根の線のように同じ向きで密に並ぶ線は、どこにずらしても重なるので重みを減らす（すぐ横の線が DENSE_FREE 本を超える分だけ）
  for (const a of top) {
    let n = 0;
    for (const b of top) {
      if (a === b || !parallel(a, b) || Math.abs(-a.uy * (b.x1 - a.x1) + a.ux * (b.y1 - a.y1)) > DENSE) continue;
      const a0 = a.ux * a.x1 + a.uy * a.y1, b0 = a.ux * b.x1 + a.uy * b.y1, b1 = a.ux * b.x2 + a.uy * b.y2;
      if (Math.min(a0 + a.len, Math.max(b0, b1)) - Math.max(a0, Math.min(b0, b1)) >= 0.5 * Math.min(a.len, b.len)) n++;
    }
    a.w = 1 / (1 + Math.max(0, n - DENSE_FREE));
  }
  return top;
}

const parallel = (a: LongLine, b: LongLine) => Math.abs(a.ux * b.uy - a.uy * b.ux) <= PARALLEL;
const isV = (l: LongLine) => Math.abs(l.ux) <= PARALLEL, isH = (l: LongLine) => Math.abs(l.uy) <= PARALLEL;

/**
 * 配置図（縮尺 k mm/pt、回転なし）を、1 階平面図の紙（planT で図面座標にする）に「長い線どうし」で合わせる。
 * 家の外形・敷地境界・道路境界など、両方の図面に描かれた線が重なるずれを探す（2026-11-29 実物: 平面詳細図の外壁の読み取りが
 * 途切れ、窓の記号の枠も混ざり、外壁だけでは合わせられなかった。平面詳細図にも敷地境界と家の外形が描かれている）。
 * 平行な線の端点の組の差を候補にし、縦線・横線のずれで 5mm 単位に詰め、重なる長さで選ぶ（密に並んだ線は軽く数える）。
 * 縦・横それぞれ 3m 以上、合計 8m 以上重なり、ほかの候補よりはっきり良いときだけ。そうでなければ null。
 * opts.grid: 平面図の通り芯の位置（図面座標。その線は使わない）、opts.area: 平面図の線を使う範囲（家のまわり、図面座標）
 */
export function alignSiteByLines(site: VectorPage, k: number, plan: VectorPage, planT: ToWorld, opts: { grid?: { xs: number[]; ys: number[] }; area?: { x0: number; x1: number; y0: number; y1: number } } = {}): ToWorld | null {
  const { grid, area } = opts;
  // 通り芯の線（配置図には描かれない。同じ間隔で並ぶので、軒・屋根の線と取り違えやすい）は使わない
  const onGrid = (l: LongLine) => !!grid && ((isV(l) && grid.xs.some((x) => Math.abs(l.x1 - x) < 5)) || (isH(l) && grid.ys.some((y) => Math.abs(l.y1 - y) < 5)));
  // 家のまわり（area）の線だけ。表題欄・図面の枠（縮尺が同じ図面どうしでは同じ線になる）を使わない
  const inArea = (l: LongLine) => !area || ((l.x1 + l.x2) / 2 >= area.x0 && (l.x1 + l.x2) / 2 <= area.x1 && (l.y1 + l.y2) / 2 >= area.y0 && (l.y1 + l.y2) / 2 <= area.y1);
  const P = longLines(plan.segs.map((s) => ({ x1: toWorldX(planT, s.x1), y1: toWorldY(planT, s.y1), x2: toWorldX(planT, s.x2), y2: toWorldY(planT, s.y2) }))
    .filter((s) => inArea({ ...s, ux: 0, uy: 0, len: 0, w: 1 }))).filter((l) => !onGrid(l) && inArea(l));
  // 配置図の図面座標（ずらす前）: x = px·k、y = −py·k
  const S = longLines(site.segs.map((s) => ({ x1: s.x1 * k, y1: -s.y1 * k, x2: s.x2 * k, y2: -s.y2 * k })));
  if (!P.length || !S.length) return null;
  // 候補: 平行な線の端点の組の差（配置図 − 平面図）を 100mm 単位で数える
  const votes = new Map<string, number>();
  for (const a of P) for (const b of S) {
    if (!parallel(a, b)) continue;
    for (const [px, py] of [[a.x1, a.y1], [a.x2, a.y2]]) for (const [qx, qy] of [[b.x1, b.y1], [b.x2, b.y2]]) {
      const key = `${Math.round((qx - px) / 100)},${Math.round((qy - py) / 100)}`;
      votes.set(key, (votes.get(key) ?? 0) + a.w * b.w);
    }
  }
  /** 縦線（v）または横線で、ずれ (tx, ty) のまわり ±200mm の細かいずれ（重なる長さの多い 5mm 単位） */
  const refine = (tx: number, ty: number, v: boolean): number => {
    const m = new Map<number, number>();
    for (const a of P) for (const b of S) {
      if (!(v ? isV(a) && isV(b) : isH(a) && isH(b))) continue;
      const d = v ? b.x1 - a.x1 - tx : b.y1 - a.y1 - ty;
      if (Math.abs(d) > 200) continue;
      const [alo, ahi, blo, bhi, sh] = v ? [Math.min(a.y1, a.y2), Math.max(a.y1, a.y2), Math.min(b.y1, b.y2), Math.max(b.y1, b.y2), ty] : [Math.min(a.x1, a.x2), Math.max(a.x1, a.x2), Math.min(b.x1, b.x2), Math.max(b.x1, b.x2), tx];
      const ov = Math.min(ahi + sh, bhi) - Math.max(alo + sh, blo);
      if (ov > 0) { const key = Math.round(d / 5) * 5; m.set(key, (m.get(key) ?? 0) + ov * a.w * b.w); }
    }
    const best = [...m].sort((p, q) => q[1] - p[1])[0];
    return best ? best[0] : 0;
  };
  /**
   * ずれ (tx, ty) で、平面図の長い線が配置図の線に重なる長さ（線ごとに線の長さまで）。h・v は横・縦の線だけの分。
   * 両端までそろう線（同じ CAD から描いた家の外形・敷地境界）は、密に並んだ線でも全部の長さを数える
   */
  const score = (tx: number, ty: number) => {
    let total = 0, h = 0, v = 0, exact = 0;
    for (const a of P) {
      let got = 0, same = false;
      const a0 = a.ux * (a.x1 + tx) + a.uy * (a.y1 + ty), a1 = a0 + a.len;
      for (const b of S) {
        if (!parallel(a, b) || Math.abs(-a.uy * (b.x1 - a.x1 - tx) + a.ux * (b.y1 - a.y1 - ty)) > ON_LINE) continue;
        const b0 = a.ux * b.x1 + a.uy * b.y1, b1 = a.ux * b.x2 + a.uy * b.y2;
        got += Math.max(0, Math.min(a1, Math.max(b0, b1)) - Math.max(a0, Math.min(b0, b1))) * b.w;
        if (Math.abs(a0 - Math.min(b0, b1)) <= SAME_END && Math.abs(a1 - Math.max(b0, b1)) <= SAME_END) same = true;
      }
      got = same ? a.len : Math.min(got, a.len) * a.w;
      if (same) exact += a.len;
      total += got;
      if (isH(a)) h += got;
      if (isV(a)) v += got;
    }
    return { total, h, v, exact };
  };
  // 縦線どうしの x のずれ・横線どうしの y のずれ（長さで重み）の上位の組み合わせも候補にする（端点がそろわない線のため）
  const axisVotes = (v: boolean) => {
    const m = new Map<number, number>();
    for (const a of P) for (const b of S) {
      if (!(v ? isV(a) && isV(b) : isH(a) && isH(b))) continue;
      const d = Math.round((v ? b.x1 - a.x1 : b.y1 - a.y1) / 50) * 50;
      m.set(d, (m.get(d) ?? 0) + Math.min(a.len, b.len) * a.w * b.w);
    }
    return [...m].sort((p, q) => q[1] - p[1]).slice(0, AXIS_CANDIDATES).map(([d]) => d);
  };
  const starts = [...votes].sort((p, q) => q[1] - p[1]).slice(0, CANDIDATES).map(([key]) => key.split(',').map((x) => Number(x) * 100));
  const ys = axisVotes(false);
  for (const dx of axisVotes(true)) for (const dy of ys) starts.push([dx, dy]);
  const cands: { tx: number; ty: number; total: number; h: number; v: number; exact: number }[] = [];
  for (const [cx, cy] of starts) {
    const tx = cx + refine(cx, cy, true), ty = cy + refine(cx, cy, false);
    if (cands.some((c) => Math.hypot(c.tx - tx, c.ty - ty) < 50)) continue;
    cands.push({ tx, ty, ...score(tx, ty) });
  }
  cands.sort((p, q) => q.total - p.total);
  const best = cands[0];
  if (!best || best.h < 3000 || best.v < 3000 || best.total < 8000) return null;
  // ほかの候補（500mm 以上離れたもの）よりはっきり良い: 重なる長さが 1.25 倍以上、または両端までそろう線が 5m 以上でほかの 2 倍以上
  const others = cands.filter((c) => Math.hypot(c.tx - best.tx, c.ty - best.ty) >= 500);
  const byTotal = !others.length || best.total >= others[0].total * 1.25;
  const byExact = best.exact >= 5000 && best.exact >= 2 * Math.max(0, ...others.map((c) => c.exact));
  if (!byTotal && !byExact) return null;
  // 図面座標 = 配置図の図面座標 − (tx, ty): x = px·k − tx = (px − tx/k)·k、y = −py·k − ty = (−ty/k − py)·k
  return { ox: best.tx / k, oy: -best.ty / k, k };
}
