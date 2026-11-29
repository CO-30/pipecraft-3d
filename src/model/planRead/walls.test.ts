import { describe, expect, it } from 'vitest';
import { dropStrayWalls, type WallSpec } from './walls';

describe('dropStrayWalls（家の外の小さな帯の塊）', () => {
  const w = (ax: number, ay: number, bx: number, by: number): WallSpec => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 120, kind: 'interior', openings: [] });
  const house = [w(0, 0, 7280, 0), w(7280, 0, 7280, 5460), w(7280, 5460, 0, 5460), w(0, 5460, 0, 0)];
  it('家の中の短い独立の壁（腰壁など）は残し、家の外 900mm の小さな塊は除く', () => {
    const koshi = w(3000, 2500, 3900, 2500);
    const tag = [w(2000, -900, 2700, -900), w(2000, -1060, 2700, -1060), w(2700, -1060, 2700, -900)];
    const out = dropStrayWalls([...house, koshi, ...tag]);
    expect(out).toContain(koshi);
    expect(out.filter((x) => x.a.y < -500)).toHaveLength(0);
  });
});
