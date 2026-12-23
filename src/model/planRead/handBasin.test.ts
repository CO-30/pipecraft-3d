import { describe, expect, it } from 'vitest';
import { readHandBasin, readSink } from './handBasin';
import type { WSeg } from './strips';

const circle = (cx: number, cy: number, rx: number, ry = rx, n = 48): WSeg[] => Array.from({ length: n }, (_, i) => {
  const p = (k: number) => ({ x: cx + rx * Math.cos((2 * Math.PI * k) / n), y: cy + ry * Math.sin((2 * Math.PI * k) / n) });
  return { x1: p(i).x, y1: p(i).y, x2: p(i + 1).x, y2: p(i + 1).y, w: 0.2 };
});
const room = { x0: 1900, x1: 3600, y0: 5970, y1: 6770 };

describe('トイレの中の手洗器の丸（2026-12-23 大底邸: 文字は無く、カウンターの丸だけ）', () => {
  it('部屋の中の直径 25cm の丸を手洗器として読む', () => {
    expect(readHandBasin([...circle(2050, 6600, 125)], [], room)).toEqual({ x: 2050, y: 6600 });
  });
  it('文字の入った丸（床仕上げの記号）・楕円（便器）・小さな丸・部屋の外の丸・途中までの円弧は読まない', () => {
    expect(readHandBasin(circle(2300, 6400, 110), [{ x: 2300, y: 6400, s: 'FT' }], room)).toBeNull();
    expect(readHandBasin(circle(2900, 6400, 230, 170), [], room)).toBeNull();
    expect(readHandBasin(circle(2050, 6600, 40), [], room)).toBeNull();
    expect(readHandBasin(circle(5000, 6600, 125), [], room)).toBeNull();
    expect(readHandBasin(circle(2050, 6600, 125).slice(0, 14), [], room)).toBeNull();
  });
});

const ring = (x0: number, y0: number, x1: number, y1: number, c = 40): WSeg[] => {
  const p = [[x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]];
  return p.map(([a, b], i) => { const [d, e] = p[(i + 1) % p.length]; return { x1: a, y1: b, x2: d, y2: e, w: 0.2 }; });
};
describe('造作洗面の洗面器（2026-12-23 大底邸 2 階: 「造作洗面」の文字の横に、角の丸い四角と排水口の丸）', () => {
  const note = { x: 4900, y: 6300 };
  it('文字の近くの、中に排水口の丸がある角丸の四角の真ん中を返す', () => {
    expect(readSink([...ring(5300, 6230, 6060, 6700), ...circle(5900, 6550, 50, 50, 16)], note)).toEqual({ x: 5680, y: 6465 });
  });
  it('正方形に近い四角（洗濯機の防水パン）は洗面器とみなさない', () => {
    expect(readSink([...ring(5300, 6000, 5940, 6640), ...circle(5600, 6300, 50, 50, 16)], note)).toBeNull();
  });
  it('丸の無い四角（棚・枠）・遠い洗面器・大きすぎる四角は使わない', () => {
    expect(readSink(ring(5300, 6230, 6060, 6700), note)).toBeNull();
    expect(readSink([...ring(8300, 6230, 9060, 6700), ...circle(8900, 6550, 50, 50, 16)], note)).toBeNull();
    expect(readSink([...ring(4000, 5000, 6060, 6700), ...circle(5900, 6550, 50, 50, 16)], note)).toBeNull();
  });
});
