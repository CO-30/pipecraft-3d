/** 建物に囲まれた所か。純粋関数 */
import { wallsOnFloor, type Building, type Vec2 } from './building';

/** 点から上下左右へ伸ばした線が、どの向きでも必ずその階の壁に当たる（屋根付きのデッキなど、開口があっても壁で囲まれた所を含む） */
export function enclosed(b: Building, floorId: string, p: Vec2): boolean {
  const walls = wallsOnFloor(b, floorId).map((w) => [b.corners[w.a], b.corners[w.b]] as const);
  const hits = (vertical: boolean, sign: 1 | -1) => walls.some(([a, c]) => {
    const [u0, v0, u1, v1, u, v] = vertical ? [a.x, a.y, c.x, c.y, p.x, p.y] : [a.y, a.x, c.y, c.x, p.y, p.x];
    if (Math.min(u0, u1) > u || Math.max(u0, u1) <= u) return false;
    return (v0 + ((v1 - v0) * (u - u0)) / (u1 - u0) - v) * sign > 0;
  });
  return ([true, false] as const).every((d) => hits(d, 1) && hits(d, -1));
}
