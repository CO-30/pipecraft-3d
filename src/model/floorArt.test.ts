import { describe, expect, it } from 'vitest';
import { artPath, decodeLine, encodeLine, floorArtOf } from './floorArt';
import { underlaySchema } from './schema';
import { pxToWorld, type Underlay } from './underlay';

const u = (over: Partial<Underlay> = {}): Underlay => ({ id: 'u1', floorId: 'f1', kind: 'pdf', label: '1階', src: 'data:image/png;base64,AA==', widthPx: 1000, heightPx: 500, center: { x: 0, y: 0 }, mmPerPx: 10, rotation: 0, opacity: 0.5, scaled: true,
  art: { thin: [encodeLine([[500, 250], [600, 250]])], bold: [], marks: [{ x: 5000, y: 2500, h: 50, s: 'UP' }] }, ...over });

describe('下敷きが持つ、建物の中の線', () => {
  it('前の点との差で保存し、0.1 画素の精度で元に戻る（長い線でもずれがたまらない）', () => {
    const pts = Array.from({ length: 200 }, (_, i) => [i * 1.2345, 300 - i * 0.777]);
    const back = decodeLine(encodeLine(pts));
    expect(back).toHaveLength(200);
    back.forEach((p, i) => { expect(Math.abs(p.x - pts[i][0])).toBeLessThanOrEqual(0.0501); expect(Math.abs(p.y - pts[i][1])).toBeLessThanOrEqual(0.0501); });
  });
  it('下敷きを動かす・回す・縮尺を直すと、線も同じ所へ動く', () => {
    for (const v of [u(), u({ center: { x: 3000, y: -2000 } }), u({ rotation: 30 }), u({ mmPerPx: 12 })]) {
      const w = floorArtOf({ u1: v }, 'f1')!;
      const [p, q] = [pxToWorld(v, { x: 500, y: 250 }), pxToWorld(v, { x: 600, y: 250 })];
      expect(w.thin[0][0].x).toBeCloseTo(p.x); expect(w.thin[0][0].y).toBeCloseTo(p.y);
      expect(w.thin[0][1].x).toBeCloseTo(q.x); expect(w.thin[0][1].y).toBeCloseTo(q.y);
      expect(w.marks[0]).toMatchObject({ s: 'UP', h: 5 * v.mmPerPx });
    }
  });
  it('別の階・線の無い下敷きは undefined', () => {
    expect(floorArtOf({ u1: u() }, 'f2')).toBeUndefined();
    expect(floorArtOf({ u1: u({ art: undefined }) }, 'f1')).toBeUndefined();
    expect(floorArtOf(undefined, 'f1')).toBeUndefined();
  });
  it('画面用の道は、始点と差で書く', () => {
    expect(artPath([encodeLine([[1, 2], [3, 2], [3, 5]])])).toBe('M1 2l2 0 0 3');
  });
  it('保存した工事を開いても残る。壊れた線は線だけ捨て、下敷きは残す。線の無い古い工事も開ける', () => {
    expect(underlaySchema.parse(u()).art).toEqual(u().art);
    const bad = underlaySchema.parse({ ...u(), art: { thin: 'x' } });
    expect(bad.art).toBeUndefined();
    expect(bad.label).toBe('1階');
    expect(underlaySchema.parse({ ...u(), art: undefined }).art).toBeUndefined();
  });
});
