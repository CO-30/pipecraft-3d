/**
 * 配置図の真北の矢印を読む（純関数）。
 * 2 つの形を読む: (1) 矢印 — 「真北」「N」「北」「N（真北）」の文字のすぐ近くに先がある線を矢印の軸とみて、その向き（紙の上から時計回りの度）を返す。
 * 線 1 本だけでは別の線と区別できないので、矢じり・横棒・丸のどれかが付いているものだけ読む。
 * (2) 星形 — 4 方向の細い三角の腕のうち、文字のいちばん近くの腕の先の向き（readStar）。
 * 配置図は回転せずに平面図へ合わせる（ToWorld は平行移動と縮尺だけ）ので、この角度がそのまま工事の方位になる
 */
import type { Vec2 } from '../building';
import type { PSeg, VectorPage } from './sheet';

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
/** 方位の文字: 「真北」「N」「北」「NORTH」と、「N（真北）」「真北N」のような組み合わせ */
const LABEL = /^(真北|N|北|NORTH|N\(真北\)|真北\(?N\)?)$/;
const len = (s: PSeg) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);

/** 線分どうしが交わる点の、それぞれの線の上の位置（0〜1）。平行なら null */
function cross(a: PSeg, b: PSeg): { t: number; u: number } | null {
  const rx = a.x2 - a.x1, ry = a.y2 - a.y1, sx = b.x2 - b.x1, sy = b.y2 - b.y1;
  const d = rx * sy - ry * sx;
  if (Math.abs(d) < 1e-9) return null;
  const qx = b.x1 - a.x1, qy = b.y1 - a.y1;
  return { t: (qx * sy - qy * sx) / d, u: (qx * ry - qy * rx) / d };
}

export function readNorth(page: VectorPage): { deg: number; tip: Vec2 } | undefined {
  return readArrow(page) ?? readStar(page);
}

/**
 * 星形の方位記号（4 方向の細長い三角の腕。北の腕だけ長く、先に「N（真北）」。CAD の部品に多い。2026-12 の実物 4 邸）。
 * 文字のいちばん近くの「腕の先」（2 本以上の線が細い角度で 1 点に集まる所）を北の先とし、2 本の線の間の向きを北とする
 */
function readStar(page: VectorPage): { deg: number; tip: Vec2 } | undefined {
  type Cand = { deg: number; tip: Vec2; gap: number };
  const cands: Cand[] = [];
  for (const t of page.texts) {
    if (!LABEL.test(norm(t.s))) continue;
    const h = Math.max(t.h, 2);
    const near = page.segs.filter((g) => len(g) >= 1.5 * h && len(g) <= 40 * h && Math.min(Math.hypot(g.x1 - t.x, g.y1 - t.y), Math.hypot(g.x2 - t.x, g.y2 - t.y)) < 8 * h);
    // 端ごとに、そこから出る線の向き（単位ベクトル）を集める
    const ends: { p: Vec2; out: Vec2; L: number }[] = near.flatMap((g) => {
      const L = len(g), dx = (g.x2 - g.x1) / L, dy = (g.y2 - g.y1) / L;
      return [{ p: { x: g.x1, y: g.y1 }, out: { x: dx, y: dy }, L }, { p: { x: g.x2, y: g.y2 }, out: { x: -dx, y: -dy }, L }];
    });
    for (const e of ends) {
      const gap = Math.hypot(e.p.x - t.x, e.p.y - t.y);
      if (gap > 6 * h) continue;
      // 同じ点から出る線（長い順に 2 本）。腕の両側の線は 3〜35° 開く
      const at = ends.filter((o) => Math.hypot(o.p.x - e.p.x, o.p.y - e.p.y) < 0.5).sort((a, b) => b.L - a.L);
      if (at.length < 2) continue;
      const [a, b] = at;
      const cos = a.out.x * b.out.x + a.out.y * b.out.y;
      if (cos < Math.cos((35 * Math.PI) / 180) || cos > Math.cos((3 * Math.PI) / 180)) continue;
      // 腕の先から外へ向かう向き（2 本の線の間の逆向き）
      const ux = -(a.out.x + b.out.x), uy = -(a.out.y + b.out.y);
      const deg = ((Math.round((Math.atan2(ux, -uy) * 180) / Math.PI) % 360) + 360) % 360;
      cands.push({ deg, tip: e.p, gap });
    }
  }
  if (!cands.length) return undefined;
  cands.sort((a, b) => a.gap - b.gap);
  return { deg: cands[0].deg, tip: cands[0].tip };
}

function readArrow(page: VectorPage): { deg: number; tip: Vec2 } | undefined {
  type Cand = { deg: number; tip: Vec2; marks: number; gap: number };
  const cands: Cand[] = [];
  for (const t of page.texts) {
    if (!LABEL.test(norm(t.s))) continue;
    const h = Math.max(t.h, 2);
    for (const g of page.segs) {
      const L = len(g);
      if (L < Math.max(1.5 * h, 4) || L > 30 * h) continue;
      const d1 = Math.hypot(g.x1 - t.x, g.y1 - t.y), d2 = Math.hypot(g.x2 - t.x, g.y2 - t.y);
      const [tip, tail, dTip, dTail] = d1 <= d2 ? [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }, d1, d2] : [{ x: g.x2, y: g.y2 }, { x: g.x1, y: g.y1 }, d2, d1];
      if (dTip > 3 * h || dTail < dTip + L / 2) continue;
      const ux = (tip.x - tail.x) / L, uy = (tip.y - tail.y) / L;
      const near = (p: Vec2, q: Vec2, r: number) => Math.hypot(p.x - q.x, p.y - q.y) <= r;
      const snap = Math.max(1, L * 0.05);
      // 矢じり: 先から後ろ向きに 8〜60° 開いた線。軸の両側にあるか、片側でもその線の先が軸へ戻っていれば（片矢じり）矢じりとみる。
      // 敷地の角（90°）や寸法線の端の斜線（先を横切る）は当てはまらない
      // 先から同じくらい長い線がもう 1 本、細い角度で出ていれば星形の記号の腕の片側（軸ではない）。readStar で読む
      const twin = page.segs.some((o) => {
        if (o === g || len(o) < L * 0.5) return false;
        const q = near({ x: o.x1, y: o.y1 }, tip, snap) ? { x: o.x2, y: o.y2 } : near({ x: o.x2, y: o.y2 }, tip, snap) ? { x: o.x1, y: o.y1 } : null;
        if (!q) return false;
        const ql = Math.hypot(q.x - tip.x, q.y - tip.y);
        return -((q.x - tip.x) * ux + (q.y - tip.y) * uy) / ql > Math.cos((35 * Math.PI) / 180);
      });
      if (twin) continue;
      const strokes = page.segs.filter((o) => o !== g && (near({ x: o.x1, y: o.y1 }, tip, snap) || near({ x: o.x2, y: o.y2 }, tip, snap))).flatMap((o) => {
        const q = near({ x: o.x1, y: o.y1 }, tip, snap) ? { x: o.x2, y: o.y2 } : { x: o.x1, y: o.y1 };
        const vx = q.x - tip.x, vy = q.y - tip.y, vl = Math.hypot(vx, vy);
        if (vl < 1e-6 || vl > L * 0.5) return [];
        const back = -(vx * ux + vy * uy) / vl;
        return back > 0.5 && back < 0.99 ? [{ q, side: Math.sign(ux * vy - uy * vx) }] : [];
      });
      const onAxis = (p: Vec2) => { const t = (p.x - tail.x) * ux + (p.y - tail.y) * uy; return t > 0 && t < L && Math.abs((p.x - tail.x) * uy - (p.y - tail.y) * ux) <= snap; };
      const head = (strokes.some((a) => a.side > 0) && strokes.some((a) => a.side < 0))
        || strokes.some((a) => page.segs.some((o) => o !== g && ((near({ x: o.x1, y: o.y1 }, a.q, snap) && onAxis({ x: o.x2, y: o.y2 })) || (near({ x: o.x2, y: o.y2 }, a.q, snap) && onAxis({ x: o.x1, y: o.y1 })))));
      // 横棒: 軸と 45° 以上の角度で、軸の中ほどで交わる線
      const bar = page.segs.some((o) => {
        if (o === g) return false;
        const c = cross(g, o);
        return c && c.t > 0.1 && c.t < 0.9 && c.u >= 0 && c.u <= 1 && len(o) < L && Math.abs(((o.x2 - o.x1) * ux + (o.y2 - o.y1) * uy) / len(o)) < Math.SQRT1_2;
      });
      // 丸: 軸の中点のまわり（軸の 3〜7 割の距離）に短い線が 8 本以上
      const mx = (g.x1 + g.x2) / 2, my = (g.y1 + g.y2) / 2;
      const ring = page.segs.filter((o) => o !== g && len(o) < L / 4 && [Math.hypot(o.x1 - mx, o.y1 - my), Math.hypot(o.x2 - mx, o.y2 - my)].every((r) => r > L * 0.3 && r < L * 0.7)).length >= 8;
      const marks = +head + +bar + +ring;
      if (!marks) continue;
      const deg = ((Math.round((Math.atan2(ux, -uy) * 180) / Math.PI) % 360) + 360) % 360;
      cands.push({ deg, tip, marks, gap: dTip });
    }
  }
  if (!cands.length) return undefined;
  cands.sort((a, b) => b.marks - a.marks || a.gap - b.gap);
  const best = cands[0];
  // 同じ確からしさで向きの違う矢印が 2 つ以上あれば、どれか決められないので読まない（推測で入れない）
  const diff = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  if (cands.some((c) => c.marks === best.marks && diff(c.deg, best.deg) > 5)) return undefined;
  return { deg: best.deg, tip: best.tip };
}
