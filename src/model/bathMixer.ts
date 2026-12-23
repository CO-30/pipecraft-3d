/** 浴槽と同じ浴室のシャワー（壁付の混合水栓・シャワー）。お湯はシャワーへ 1 本引き、そこから浴槽へ分ける（2026-12-23 大底邸の受理図）。純粋関数 */
import type { Doc } from './doc';
import type { Fixture } from './fixtures';

/** 同じ浴室とみなす、浴槽の真ん中からの距離(mm) */
export const BATH_REACH = 2000;

/** 浴槽 tub のお湯を分けるシャワー（いちばん近いもの）。無ければ undefined */
export function bathMixer(doc: Pick<Doc, 'fixtures'>, tub: Fixture): Fixture | undefined {
  if (tub.type !== 'bathtub') return undefined;
  const d = (f: Fixture) => Math.hypot(f.x - tub.x, f.y - tub.y);
  return Object.values(doc.fixtures).filter((f) => (f.type === 'mixFaucet' || f.type === 'shower') && f.floorId === tub.floorId && d(f) <= BATH_REACH).sort((p, q) => d(p) - d(q))[0];
}
