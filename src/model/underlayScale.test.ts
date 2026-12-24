import { describe, expect, it } from 'vitest';
import { paperScaleLabel } from './underlay';

const u = (ratio: number) => ({ paperMmPerPx: 0.1, mmPerPx: 0.1 * ratio });

describe('下敷きの縮尺の表示（paperScaleLabel）', () => {
  it('ふつうの縮尺は 1/100 のように', () => {
    expect(paperScaleLabel(u(100))).toBe('1/100');
    expect(paperScaleLabel(u(50))).toBe('1/50');
  });
  it('半端な縮尺は「約」を付け、近い縮尺を何 % にした大きさかを添える（印刷・2 点のどちらかは決めつけない）', () => {
    // 1/50 の図面を 97% で印刷 → 紙の 1mm が 50/0.97 = 51.55mm
    expect(paperScaleLabel(u(50 / 0.97))).toBe('約1/51.5（1/50 を 97% にした大きさ）');
    expect(paperScaleLabel(u(100 / 1.05))).toBe('約1/95.2（1/100 を 105% にした大きさ）');
    expect(paperScaleLabel(u(55))).toBe('約1/55（1/60 を 109% にした大きさ）');
    expect(paperScaleLabel(u(66.7))).toBe('約1/66.7（1/60 を 90% にした大きさ）');
  });
  it('ほぼちょうど（倍率 100%）・どの縮尺にも近くないときは値だけ', () => {
    expect(paperScaleLabel(u(100.4))).toBe('約1/100.4');
    expect(paperScaleLabel(u(123.4))).toBe('約1/123.4');
    expect(paperScaleLabel(u(800))).toBe('約1/800');
  });
  it('紙の大きさが分からない下敷きは出さない', () => {
    expect(paperScaleLabel({ mmPerPx: 5 })).toBeUndefined();
  });
});
