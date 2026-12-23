import { describe, expect, it } from 'vitest';
import { readFaucetSymbols } from './faucetSymbol';
import type { PSeg, VectorPage } from './sheet';

const seg = (x1: number, y1: number, x2: number, y2: number): PSeg => ({ x1, y1, x2, y2, w: 0.2 });
const square = (cx: number, cy: number, s: number): PSeg[] => {
  const [a, b, c, d] = [cx - s / 2, cy - s / 2, cx + s / 2, cy + s / 2];
  return [seg(a, b, c, b), seg(c, b, c, d), seg(c, d, a, d), seg(a, d, a, b)];
};
const circle = (cx: number, cy: number, r: number): PSeg[] => Array.from({ length: 48 }, (_, i) => {
  const p = (k: number) => ({ x: cx + r * Math.cos((k * Math.PI) / 24), y: cy + r * Math.sin((k * Math.PI) / 24) });
  return seg(p(i).x, p(i).y, p(i + 1).x, p(i + 1).y);
});
/** 凡例の「立水栓」（□○、四角 4pt） */
const legend = [...square(57, 220, 4), ...circle(61, 220, 2)];
const page = (segs: PSeg[], texts = [{ s: '立水栓', x: 78, y: 220, h: 6 }]): VectorPage => ({ widthPt: 1191, heightPt: 842, segs, texts });

describe('平面図の立水栓の記号（凡例の □○ と同じ形。2026-12-23 大底邸）', () => {
  it('凡例の 2 倍の大きさ・回した向きの記号も読む。位置は四角の中心。凡例そのものは数えない', () => {
    const r = readFaucetSymbols(page([...legend, ...square(500, 400, 8), ...circle(492, 400, 4), ...square(520, 560, 8), ...circle(520, 552, 4)]));
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ x: expect.closeTo(500, 1), y: expect.closeTo(400, 1) });
    expect(r[1]).toEqual({ x: expect.closeTo(520, 1), y: expect.closeTo(560, 1) });
  });
  it('円の無い四角（柱）・大きさの割合がちがう円・四角の無い円は読まない', () => {
    expect(readFaucetSymbols(page([...legend, ...square(500, 400, 8), ...square(600, 400, 8), ...circle(590, 400, 1.5), ...circle(700, 400, 4)]))).toEqual([]);
  });
  it('凡例に立水栓が無ければ何も読まない', () => {
    expect(readFaucetSymbols(page([...square(500, 400, 8), ...circle(492, 400, 4)], []))).toEqual([]);
  });
});
