import { describe, expect, it } from 'vitest';
import { alignSiteByLines } from './siteRead';
import { PT_TO_MM, toWorldX, toWorldY, type PSeg, type ToWorld, type VectorPage } from './sheet';

/** 図面座標(mm)の線 */
type W = [number, number, number, number];
const page = (segs: PSeg[]): VectorPage => ({ widthPt: 1191, heightPt: 842, segs, texts: [] });
const K_PLAN = PT_TO_MM * 50, K_SITE = PT_TO_MM * 100;
const PLAN_T: ToWorld = { ox: 0, oy: 842, k: K_PLAN };
/** 平面図の紙（1/50、通り芯の無い図面は紙の左下が原点） */
const planPage = (ws: W[]) => page(ws.map(([x1, y1, x2, y2]) => ({ x1: x1 / K_PLAN, y1: 842 - y1 / K_PLAN, x2: x2 / K_PLAN, y2: 842 - y2 / K_PLAN, w: 1 })));
/** 配置図の紙（1/100）。図面座標を (tx, ty) ずらして描く */
const sitePage = (ws: W[], tx: number, ty: number) => page(ws.map(([x1, y1, x2, y2]) => ({ x1: (x1 + tx) / K_SITE, y1: -(y1 + ty) / K_SITE, x2: (x2 + tx) / K_SITE, y2: -(y2 + ty) / K_SITE, w: 0.5 })));

/** L 字の家の外形（外面）と、斜めの敷地境界 */
const HOUSE: W[] = [[0, 0, 10490, 0], [10490, 0, 10490, 4550], [10490, 4550, 6370, 4550], [6370, 4550, 6370, 9100], [6370, 9100, 0, 9100], [0, 9100, 0, 0]];
const LOT: W[] = [[-1500, -1200, 13000, -1500], [13000, -1500, 13200, 11000], [13200, 11000, -900, 11400], [-900, 11400, -1500, -1200]];
/** 平面図にだけある線（間仕切り・家具・寸法線） */
const PLAN_ONLY: W[] = [[3640, 0, 3640, 9100], [0, 5005, 6370, 5005], [1000, 2000, 3000, 2000], [-3000, -3000, 14000, -3000]];

describe('配置図を長い線で平面図に合わせる（2026-11-29 実物: 外壁の読み取りが途切れていても合わせる）', () => {
  it('家の外形・敷地境界が両方にあれば、配置図のずれを 10mm 以内で当てる（配置図にだけある線・ハッチがあっても）', () => {
    const hatch: W[] = Array.from({ length: 30 }, (_, i) => [i * 400, 0, i * 400 + 6000, 6000] as W);
    const road: W[] = [[-5000, 12500, 20000, 12500], [-5000, 17500, 20000, 17500]];
    const t = alignSiteByLines(sitePage([...HOUSE, ...LOT, ...hatch, ...road], 12000, -19000), K_SITE, planPage([...HOUSE, ...LOT, ...PLAN_ONLY]), PLAN_T)!;
    expect(t).not.toBeNull();
    // 配置図の紙の上の家の角 (10490, 4550) → 図面座標で (10490, 4550)
    const px = (10490 + 12000) / K_SITE, py = -(4550 - 19000) / K_SITE;
    expect(Math.abs(toWorldX(t, px) - 10490)).toBeLessThan(10);
    expect(Math.abs(toWorldY(t, py) - 4550)).toBeLessThan(10);
    expect(t.k).toBeCloseTo(K_SITE, 6);
  });

  it('建物と関係の無い線しか無い配置図は合わせない（null）', () => {
    const other: W[] = [[0, 0, 3000, 2000], [500, 7000, 9000, 7600], [2000, -4000, 2600, 5000]];
    expect(alignSiteByLines(sitePage(other, 5000, 5000), K_SITE, planPage([...HOUSE, ...PLAN_ONLY]), PLAN_T)).toBeNull();
  });

  it('配置図に同じ形の家が 2 軒（1 間ずれ）あり、どちらにも合うときは合わせない', () => {
    const copy = HOUSE.map(([x1, y1, x2, y2]) => [x1 + 910 * 12, y1, x2 + 910 * 12, y2] as W);
    expect(alignSiteByLines(sitePage([...HOUSE, ...copy], 12000, -19000), K_SITE, planPage(HOUSE), PLAN_T)).toBeNull();
  });
  it('同じ間隔の格子しか無い（どこにずらしても同じだけ重なる）ときは合わせない', () => {
    const lattice: W[] = [...Array.from({ length: 8 }, (_, i) => [i * 910, 0, i * 910, 6370] as W), ...Array.from({ length: 8 }, (_, i) => [0, i * 910, 6370, i * 910] as W)];
    const big: W[] = [...Array.from({ length: 20 }, (_, i) => [i * 910 - 5000, -5000, i * 910 - 5000, 12000] as W), ...Array.from({ length: 20 }, (_, i) => [-5000, i * 910 - 5000, 12000, i * 910 - 5000] as W)];
    expect(alignSiteByLines(sitePage(big, 0, 0), K_SITE, planPage(lattice), PLAN_T)).toBeNull();
  });
});
