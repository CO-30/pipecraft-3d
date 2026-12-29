import { describe, expect, it } from 'vitest';
import type { Op, Sheet } from './sheet';
import { cutAt, drawFloorFlag, drawHeaderBar, drawHotLine, fillet, flagCands, sliceLine, wallOutline, type P } from './waterSymbols';

const sheet = (): Sheet => ({ width: 420, height: 297, ops: [] });
type Poly = Extract<Op, { t: 'poly' }>;
const polys = (s: Sheet) => s.ops.filter((o): o is Poly => o.t === 'poly');

describe('給水平面図の記号（受理された給水平面図の形）', () => {
  it('お湯の線は水の線と交わる所の前後を切る。つなぎ目で触れるだけの線では切らない', () => {
    const hot: P[] = [{ x: 0, y: 0 }, { x: 20, y: 0 }];
    expect(cutAt(hot, [[{ x: 10, y: -5 }, { x: 10, y: 5 }]], 0.9)).toEqual([[0, 9.1], [10.9, 20]]);
    expect(cutAt(hot, [[{ x: 0, y: -5 }, { x: 0, y: 5 }]], 0.9)).toEqual([[0, 20]]);
  });

  it('水の管が並んで交わる所では、間に短い切れ端（点のごみ）を残さない', () => {
    const hot: P[] = [{ x: 0, y: 0 }, { x: 20, y: 0 }];
    const cold = [9, 11.5, 14].map((x) => [{ x, y: -5 }, { x, y: 5 }]);
    expect(cutAt(hot, cold, 0.9)).toEqual([[0, 8.1], [14.9, 20]]);
  });

  it('お湯は一点鎖線で、切った区間には何も描かない', () => {
    const s = sheet();
    drawHotLine(s, [{ x: 0, y: 0 }, { x: 40, y: 0 }], [[0, 15], [25, 40]], '#f00');
    const xs = polys(s).map((o) => [o.pts[0][0], o.pts[o.pts.length - 1][0]]);
    expect(xs.length).toBeGreaterThan(6);
    expect(xs.every(([a, b]) => b <= 15 + 1e-6 || a >= 25 - 1e-6)).toBe(true);
  });

  it('ヘッダーは、つないだ口の数だけ山を描く（口の数が図で数えられる）', () => {
    const s = sheet();
    drawHeaderBar(s, [{ x: 0, y: 0 }, { x: 14, y: 0 }], [1, 3, 5, 7, 9, 11, 13].map((x) => ({ p: { x, y: 0 }, dir: { x: 0, y: x % 2 ? -1 : 1 } })), '#f00');
    expect(polys(s).filter((o) => o.pts.length === 4)).toHaveLength(1);
    expect(polys(s).filter((o) => o.pts.length === 3)).toHaveLength(7);
  });

  it('曲がりを丸めても、端の点は動かない', () => {
    const r = fillet([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 1);
    expect(r[0]).toEqual({ x: 0, y: 0 });
    expect(r[r.length - 1]).toEqual({ x: 10, y: 10 });
    expect(r.some((p) => p.x === 10 && p.y === 0)).toBe(false);
  });

  it('折れ線の一部を長さで切り出す', () => {
    expect(sliceLine([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 5, 15)).toEqual([{ x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }]);
  });

  it('旗の引出線は ○ の縁から竿の元まで。旗は竿の先に三角', () => {
    const c = flagCands({ x: 100, y: 100 }, 1.5, [{ s: '2階', size: 2.4 }, { s: 'PB13', size: 2.4 }], [-90])[0];
    expect(c.leader!.y1).toBeCloseTo(98.5);
    expect(c.leader!.y2).toBeCloseTo(c.tip.y + 2.9);
    const s = sheet();
    drawFloorFlag(s, c.tip, c.dir, '#f00');
    expect(polys(s)[0].pts[0][1]).toBeCloseTo(c.leader!.y2);
  });

  it('壁は厚みの 2 本線で、突き当たりの中に線を残さない', () => {
    const wall = (ax: number, ay: number, bx: number, by: number) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, t: 100 });
    const ls = wallOutline([wall(0, 0, 4000, 0), wall(4000, 0, 4000, 3000), wall(4000, 3000, 0, 3000), wall(0, 3000, 0, 0), wall(2000, 0, 2000, 3000)]);
    const inside = (p: P) => p.x > 1951 && p.x < 2049 && p.y > -49 && p.y < 49;
    for (const [a, b] of ls) expect(inside({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })).toBe(false);
    const total = ls.reduce((n, [a, b]) => n + Math.hypot(b.x - a.x, b.y - a.y), 0);
    // 外側 4100×2＋3100×2、内側（間仕切りの両側の 2 部屋）1900×4＋2900×4
    expect(total).toBeCloseTo(14400 + 19200, -1);
  });
});
