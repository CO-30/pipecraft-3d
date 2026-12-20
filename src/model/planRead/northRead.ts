/**
 * 配置図の真北の矢印を読む（純関数）。
 * 「真北」「N」「北」の文字のすぐ近くに先がある線を矢印の軸とみて、その向き（紙の上から時計回りの度）を返す。
 * 線 1 本だけでは別の線と区別できないので、矢じり・横棒・丸のどれかが付いているものだけ読む。
 * 配置図は回転せずに平面図へ合わせる（ToWorld は平行移動と縮尺だけ）ので、この角度がそのまま工事の方位になる
 */
import type { Vec2 } from '../building';
import type { PSeg, VectorPage } from './sheet';

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const LABEL = /^(真北|N|北|NORTH)$/i;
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
      const others = page.segs.filter((o) => o !== g);
      // 矢じり: 先から軸の 2 割以内に端がある、軸と向きの違う短い線
      const head = others.some((o) => len(o) < L * 0.5 && Math.min(Math.hypot(o.x1 - tip.x, o.y1 - tip.y), Math.hypot(o.x2 - tip.x, o.y2 - tip.y)) < L * 0.2
        && Math.abs(((o.x2 - o.x1) * ux + (o.y2 - o.y1) * uy) / len(o)) < 0.995);
      // 横棒: 軸と 45° 以上の角度で、軸の中ほどで交わる線
      const bar = others.some((o) => {
        const c = cross(g, o);
        return c && c.t > 0.1 && c.t < 0.9 && c.u >= 0 && c.u <= 1 && len(o) < L && Math.abs(((o.x2 - o.x1) * ux + (o.y2 - o.y1) * uy) / len(o)) < Math.SQRT1_2;
      });
      // 丸: 軸の中点のまわり（軸の 3〜7 割の距離）に短い線が 8 本以上
      const mx = (g.x1 + g.x2) / 2, my = (g.y1 + g.y2) / 2;
      const ring = others.filter((o) => len(o) < L / 4 && [Math.hypot(o.x1 - mx, o.y1 - my), Math.hypot(o.x2 - mx, o.y2 - my)].every((r) => r > L * 0.3 && r < L * 0.7)).length >= 8;
      const marks = +head + +bar + +ring;
      if (!marks) continue;
      const deg = ((Math.round((Math.atan2(ux, -uy) * 180) / Math.PI) % 360) + 360) % 360;
      cands.push({ deg, tip, marks, gap: dTip });
    }
  }
  if (!cands.length) return undefined;
  const best = cands.sort((a, b) => b.marks - a.marks || a.gap - b.gap)[0];
  return { deg: best.deg, tip: best.tip };
}
