import { describe, expect, it } from 'vitest';
import { readNorth } from './northRead';
import type { PSeg, PText, VectorPage } from './sheet';

const page = (segs: PSeg[], texts: PText[]): VectorPage => ({ widthPt: 1190, heightPt: 842, segs, texts });
const s = (x1: number, y1: number, x2: number, y2: number, w = 0.24): PSeg => ({ x1, y1, x2, y2, w });

/** 実物の配置図（2026-12）の真北の記号: 長い軸・中ほどの横棒・先の片側の矢じり、先の上に「真北」 */
const REAL = page([
  s(725.04, 245.16, 698.04, 208.68), s(698.04, 208.68, 699.72, 216.72), s(699.72, 216.72, 704.28, 213.24), s(721.08, 222.72, 704.76, 234.84),
  s(722.88, 254.76, 721.44, 254.76, 0.48), s(717.24, 254.76, 669.6, 254.76, 0.48), s(683.88, 261, 679.68, 261),
], [{ x: 695.76, y: 202.68, h: 7.68, s: '真北' }, { x: 237.3, y: 626.7, h: 7.08, s: '■北側 5m+1.25*L' }]);

/** 中心 (cx, cy)・長さ 50 の矢印を deg（紙の上から時計回り）に向け、先に矢じり、先の先に文字 */
function arrow(deg: number, label = 'N', opts: { head?: boolean; cross?: boolean; circle?: boolean } = { head: true }): VectorPage {
  const cx = 300, cy = 300, a = (deg * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a);
  const P = (t: number, n = 0) => [cx + ux * t - uy * n, cy + uy * t + ux * n] as const;
  const segs: PSeg[] = [s(...P(-25), ...P(25))];
  if (opts.head) segs.push(s(...P(25), ...P(18, 3)), s(...P(25), ...P(18, -3)));
  if (opts.cross) segs.push(s(...P(0, -8), ...P(0, 8)));
  if (opts.circle) for (let i = 0; i < 24; i++) {
    const b0 = (i / 24) * 2 * Math.PI, b1 = ((i + 1) / 24) * 2 * Math.PI;
    segs.push(s(cx + 18 * Math.cos(b0), cy + 18 * Math.sin(b0), cx + 18 * Math.cos(b1), cy + 18 * Math.sin(b1)));
  }
  const [tx, ty] = P(31);
  return page(segs, [{ x: tx, y: ty, h: 6, s: label }]);
}

describe('配置図の真北の矢印（readNorth）', () => {
  it('実物の記号から、紙の上から時計回りの角度を読む（約 324°）', () => {
    const r = readNorth(REAL)!;
    expect(r).toBeDefined();
    expect(r.deg).toBeGreaterThanOrEqual(323);
    expect(r.deg).toBeLessThanOrEqual(324);
    expect(r.tip.x).toBeCloseTo(698.04, 1);
  });
  it.each([0, 45, 90, 180, 270, 15])('%i° の矢印を読む', (deg) => {
    expect(readNorth(arrow(deg))?.deg).toBe(deg);
  });
  it('「N」「Ｎ」「北」「真 北」の文字に応じる', () => {
    for (const l of ['Ｎ', '北', '真 北', 'NORTH']) expect(readNorth(arrow(30, l))?.deg).toBe(30);
  });
  it('横棒だけの矢印・丸の中を通る矢印（Jw_cad の方位記号）も読む', () => {
    expect(readNorth(arrow(120, 'N', { cross: true }))?.deg).toBe(120);
    expect(readNorth(arrow(200, 'N', { circle: true }))?.deg).toBe(200);
  });
  it('矢じり・横棒・丸の無い線 1 本は矢印とみなさない', () => {
    expect(readNorth(arrow(30, 'N', {}))).toBeUndefined();
  });
  it('「北側斜線」など北を含む別の文字の近くの線は読まない', () => {
    expect(readNorth(arrow(30, '北側斜線'))).toBeUndefined();
    expect(readNorth(arrow(30, '■北側 5m+1.25*L'))).toBeUndefined();
  });
  it('文字が無い・線が無いときは読まない', () => {
    expect(readNorth(page([], []))).toBeUndefined();
    expect(readNorth(page([], [{ x: 10, y: 10, h: 5, s: '真北' }]))).toBeUndefined();
  });
  it('文字から遠い矢印は使わない', () => {
    const p = arrow(30);
    expect(readNorth({ ...p, texts: p.texts.map((t) => ({ ...t, x: t.x + 200 })) })).toBeUndefined();
  });
  it('寸法線の端の斜線・敷地の角（90°）の近くの「N」「北」は矢印とみなさない', () => {
    // 寸法線: 横の線の端を斜線が横切る。端の上に「N」
    const dim = page([s(100, 300, 160, 300), s(157, 303, 163, 297)], [{ x: 160, y: 294, h: 5, s: 'N' }]);
    expect(readNorth(dim)).toBeUndefined();
    // 敷地の角: 2 本の線が直角に会う。角の近くに「北」
    const corner = page([s(100, 300, 100, 240), s(100, 240, 104, 240)], [{ x: 100, y: 235, h: 5, s: '北' }]);
    expect(readNorth(corner)).toBeUndefined();
  });
  it('同じくらい確かな矢印が別の向きで 2 つあれば読まない', () => {
    const a = arrow(30), b = arrow(200);
    const moved = { ...b, segs: b.segs.map((g) => ({ ...g, x1: g.x1 + 400, x2: g.x2 + 400 })), texts: b.texts.map((t) => ({ ...t, x: t.x + 400 })) };
    expect(readNorth(page([...a.segs, ...moved.segs], [...a.texts, ...moved.texts]))).toBeUndefined();
  });
  it('小文字の「n」には応じない', () => {
    expect(readNorth(arrow(30, 'n'))).toBeUndefined();
  });
  it('「N（真北）」「真北N」の文字にも応じる', () => {
    for (const l of ['Ｎ（真北）', 'N(真北)', '真北N', '真北(N)']) expect(readNorth(arrow(30, l))?.deg).toBe(30);
    expect(readNorth(arrow(30, 'N（真北）方向'))).toBeUndefined();
  });
  it.each([262, 45, 0, 135])('星形の方位記号（北の腕だけ長い 4 本の細い三角）から %i° を読む', (deg) => {
    expect(readNorth(star(deg))?.deg).toBe(deg);
  });
  it('星形の記号でも、文字が東の腕（短い腕）の横にあれば読まない。軸の無い矢じり・敷地の鋭い角の近くの「N」も読まない', () => {
    const p = star(0);
    expect(readNorth({ ...p, texts: [{ x: 300 + 32, y: 300, h: 6, s: 'Ｎ（真北）' }] })).toBeUndefined();
    // 開いた矢じりだけ（軸の無い「＜」）は星形の腕にしない
    const vee = page([s(160, 300, 150, 297), s(160, 300, 150, 303)].map((g) => ({ ...g, x2: g.x1 - (g.x1 - g.x2) * 3, y2: g.y1 - (g.y1 - g.y2) * 3 })), [{ x: 166, y: 300, h: 5, s: 'N' }]);
    expect(readNorth(vee)).toBeUndefined();
    // 敷地の 20° の角
    const corner = page([s(100, 300, 200, 300), s(100, 300, 194, 266)], [{ x: 94, y: 300, h: 5, s: '北' }]);
    expect(readNorth(corner)).toBeUndefined();
  });
  it('軸を二重に描いた矢印も読む（重ねた同じ線を星形の腕とみない）', () => {
    const p = arrow(30);
    expect(readNorth({ ...p, segs: [...p.segs, { ...p.segs[0] }] })?.deg).toBe(30);
  });
  it('星形の記号でも、文字が無い・遠いときは読まない', () => {
    const p = star(45);
    expect(readNorth({ ...p, texts: [] })).toBeUndefined();
    expect(readNorth({ ...p, texts: p.texts.map((t) => ({ ...t, x: t.x + 300 })) })).toBeUndefined();
  });
});

/** 星形の方位記号: 中心 (300, 300)、北の腕 60・ほかの腕 25、腕の幅 6。北の腕の先の少し外に「Ｎ（真北）」 */
function star(deg: number): VectorPage {
  const cx = 300, cy = 300;
  const segs: PSeg[] = [];
  for (const [k, L] of [[0, 60], [90, 25], [180, 25], [270, 25]] as const) {
    const a = ((deg + k) * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a), vx = -uy, vy = ux;
    const tip = [cx + ux * L, cy + uy * L] as const;
    segs.push(s(...tip, cx + vx * 3, cy + vy * 3), s(...tip, cx - vx * 3, cy - vy * 3));
    // 片側の塗り（短い斜線）
    for (let i = 1; i < 6; i++) segs.push(s(cx + ux * L * i / 6, cy + uy * L * i / 6, cx + ux * L * i / 6 + vx * 3 * (1 - i / 6), cy + uy * L * i / 6 + vy * 3 * (1 - i / 6)));
  }
  const a = (deg * Math.PI) / 180;
  return page(segs, [{ x: cx + Math.sin(a) * 70, y: cy - Math.cos(a) * 70, h: 6, s: 'Ｎ（真北）' }]);
}
