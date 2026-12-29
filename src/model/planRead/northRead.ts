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
 * 腕の先 = 長い線 2 本が 3〜35° で 1 点に集まる所。その向きは 2 本の線の間の逆向き。
 * 星形であること（ほかに 90°・180°・270° 向きの腕の先が 2 つ以上あり、軸が 1 点で交わる）と、
 * 文字のすぐ近くの腕がいちばん長く、文字がその腕の先の外にあることを確かめる（寸法線の矢じり・敷地の鋭い角を読まない）
 */
function readStar(page: VectorPage): { deg: number; tip: Vec2 } | undefined {
  const res: { deg: number; tip: Vec2 }[] = [];
  for (const t of page.texts) {
    if (!LABEL.test(norm(t.s))) continue;
    const h = Math.max(t.h, 2);
    const segs = page.segs.filter((g) => len(g) >= 1.5 * h && len(g) <= 40 * h && Math.min(Math.hypot(g.x1 - t.x, g.y1 - t.y), Math.hypot(g.x2 - t.x, g.y2 - t.y)) < 40 * h);
    const ends = segs.flatMap((g) => {
      const L = len(g), dx = (g.x2 - g.x1) / L, dy = (g.y2 - g.y1) / L;
      return [{ p: { x: g.x1, y: g.y1 }, out: { x: dx, y: dy } }, { p: { x: g.x2, y: g.y2 }, out: { x: -dx, y: -dy } }];
    });
    // 腕の先: 同じ点から出る線のうち、3〜35° で開くいちばん広い組
    const tips: { p: Vec2; u: Vec2 }[] = [];
    for (const e of ends) {
      if (tips.some((q) => Math.hypot(q.p.x - e.p.x, q.p.y - e.p.y) < 0.5)) continue;
      const at = ends.filter((o) => Math.hypot(o.p.x - e.p.x, o.p.y - e.p.y) < 0.5);
      let best: { cos: number; u: Vec2 } | null = null;
      for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
        const c = at[i].out.x * at[j].out.x + at[i].out.y * at[j].out.y;
        if (c < Math.cos((35 * Math.PI) / 180) || c > Math.cos((3 * Math.PI) / 180) || (best && c >= best.cos)) continue;
        const ux = -(at[i].out.x + at[j].out.x), uy = -(at[i].out.y + at[j].out.y), ul = Math.hypot(ux, uy);
        best = { cos: c, u: { x: ux / ul, y: uy / ul } };
      }
      if (best) tips.push({ p: e.p, u: best.u });
    }
    for (const n of tips) {
      if (Math.hypot(n.p.x - t.x, n.p.y - t.y) > 6 * h) continue;
      // ほかの腕: 北の腕と 90°・180°・270°（±15°）の向き
      const arms = tips.filter((o) => o !== n && [90, 180, 270].some((k) => {
        const d = ((Math.atan2(n.u.x * o.u.y - n.u.y * o.u.x, n.u.x * o.u.x + n.u.y * o.u.y) * 180) / Math.PI + 360) % 360;
        return Math.abs(d - k) < 15;
      }));
      if (arms.length < 2) continue;
      // 星の中心: 北の腕の軸と、横向きの腕の軸の交点
      const side = arms.find((o) => Math.abs(n.u.x * o.u.x + n.u.y * o.u.y) < 0.5);
      if (!side) continue;
      const d = n.u.x * side.u.y - n.u.y * side.u.x;
      const k = ((side.p.x - n.p.x) * side.u.y - (side.p.y - n.p.y) * side.u.x) / d;
      const c = { x: n.p.x + n.u.x * k, y: n.p.y + n.u.y * k };
      const armLen = (q: { p: Vec2 }) => Math.hypot(q.p.x - c.x, q.p.y - c.y);
      // 軸がほぼ中心を通る腕だけを星の腕とみる
      const onStar = arms.filter((o) => Math.abs((o.p.x - c.x) * o.u.y - (o.p.y - c.y) * o.u.x) < Math.max(1, armLen(o) * 0.1));
      if (onStar.length < 2 || k > 0) continue; // k > 0: 中心が先の外側（腕の先ではない）
      if (onStar.some((o) => armLen(o) >= armLen(n) * 0.95)) continue; // 北の腕がいちばん長い
      if ((t.x - c.x) * n.u.x + (t.y - c.y) * n.u.y < armLen(n) * 0.8) continue; // 文字は北の腕の先の外
      res.push({ deg: ((Math.round((Math.atan2(n.u.x, -n.u.y) * 180) / Math.PI) % 360) + 360) % 360, tip: n.p });
    }
  }
  if (!res.length) return undefined;
  const diff = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  if (res.some((r) => diff(r.deg, res[0].deg) > 5)) return undefined; // 向きの違う星が 2 つ以上
  return res[0];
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
        const c = -((q.x - tip.x) * ux + (q.y - tip.y) * uy) / ql;
        return c > Math.cos((35 * Math.PI) / 180) && c < Math.cos((2 * Math.PI) / 180); // 重ねて描いた同じ線は除く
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
