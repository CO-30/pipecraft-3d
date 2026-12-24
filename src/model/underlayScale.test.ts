import { describe, expect, it } from 'vitest';
import { paperScaleLabel } from './underlay';

const u = (ratio: number) => ({ paperMmPerPx: 0.1, mmPerPx: 0.1 * ratio });

describe('下敷きの縮尺の表示（paperScaleLabel）', () => {
  it('ふつうの縮尺は 1/100 のように', () => {
    expect(paperScaleLabel(u(100))).toBe('1/100');
    expect(paperScaleLabel(u(50))).toBe('1/50');
  });
  it('縮小・拡大して印刷した図面を直した縮尺は、元の縮尺と印刷の倍率で', () => {
    // 1/50 の図面を 97% で印刷 → 紙の 1mm が 50/0.97 = 51.55mm
    expect(paperScaleLabel(u(50 / 0.97))).toBe('1/50（97% で印刷された図面に合わせて直した縮尺）');
    expect(paperScaleLabel(u(100 / 1.05))).toBe('1/100（105% で印刷された図面に合わせて直した縮尺）');
  });
  it('どの縮尺にも近くなければ、2 点で合わせた縮尺として値を出す', () => {
    expect(paperScaleLabel(u(123.4))).toBe('1/123.4（2点で合わせた縮尺）');
  });
  it('紙の大きさが分からない下敷きは出さない', () => {
    expect(paperScaleLabel({ mmPerPx: 5 })).toBeUndefined();
  });
});
