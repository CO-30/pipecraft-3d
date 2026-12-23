/** 浴槽と同じ浴室のシャワー（壁付の混合水栓・シャワー）。お湯はシャワーへ 1 本引き、そこから浴槽へ分ける（2026-12-23 受理された実物）。純粋関数 */
import { wallsOnFloor, type Vec2 } from './building';
import type { Doc } from './doc';
import type { Fixture } from './fixtures';

/** 同じ浴室とみなす、浴槽の真ん中からの距離(mm) */
export const BATH_REACH = 2000;

const side = (p: Vec2, q: Vec2, r: Vec2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
const cross = (p: Vec2, q: Vec2, a: Vec2, b: Vec2) => side(p, q, a) * side(p, q, b) < 0 && side(a, b, p) * side(a, b, q) < 0;

/** 浴槽 tub のお湯を分けるシャワー（間に壁の無い、いちばん近いもの）。無ければ undefined */
export function bathMixer(doc: Pick<Doc, 'fixtures' | 'building'>, tub: Fixture): Fixture | undefined {
  if (tub.type !== 'bathtub') return undefined;
  const d = (f: Fixture) => Math.hypot(f.x - tub.x, f.y - tub.y);
  const near = Object.values(doc.fixtures).filter((f) => (f.type === 'mixFaucet' || f.type === 'shower') && f.floorId === tub.floorId && d(f) <= BATH_REACH);
  if (!near.length) return undefined;
  const walls = wallsOnFloor(doc.building, tub.floorId).map((w) => [doc.building.corners[w.a], doc.building.corners[w.b]] as const);
  return near.filter((f) => !walls.some(([a, b]) => cross(tub, f, a, b))).sort((p, q) => d(p) - d(q))[0];
}
