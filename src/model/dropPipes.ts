/**
 * 器具の真下に配管を落とす: 給水・給湯・排水・汚水の接続口から、床下（屋外の器具は地中）まで立て管を作る。
 * すでに配管のつながっている接続口には何もしない。純粋関数。
 */
import { floorById } from './building';
import type { Doc } from './doc';
import { FIXTURE_CATALOG, groundZ, portNodes, type FixtureType } from './fixtures';
import { addRiser, segmentsAt, type SystemType } from './network';

/** 床下へ落とす深さの初期値（床からの mm） */
export const DEFAULT_DROP_DEPTH = 300;
/** 屋外の器具を地中へ落とす深さ（GL からの mm） */
export const OUTDOOR_DROP_DEPTH = 300;
/** 上限は 1000: それより下は「その階の配管」として扱われない（下の階の配管になる） */
export const DROP_MIN = 50, DROP_MAX = 1000;

/** 真下に落とす器具（機器どうしを横につなぐ給湯器・メーター・ヘッダー・マスなどは対象外） */
const DROP_TYPES = new Set<FixtureType>(['toilet', 'washbasin', 'kitchen', 'bathtub', 'shower', 'washer', 'faucet', 'mixFaucet', 'outdoorFaucet']);
const OUTDOOR = new Set<FixtureType>(['outdoorFaucet']);
const DROP_SYSTEMS = new Set<SystemType>(['water', 'hotWater', 'drain', 'sewage']);

/** upper: 上の階から 1 階の床下まで下ろした器具の、階の番号（1 始まり）ごとの数 */
export type DropResult = { doc: Doc; pipes: number; fixtures: number; upper?: Map<number, number> };

/**
 * depth: 床から下へ何 mm。fixtureIds: 省略時はすべての器具。
 * opts.toLowest: 上の階の器具も、いちばん下の階の床下まで 1 本の立て管で下ろす（「まとめてつなぐ」用。床下の本管・ヘッダーにつなぐため。
 * 2026-11-29 実物: 2 階のトイレがその階の床下＝1 階の天井裏で止まり、つながらなかった）
 */
export function dropFixturePipes(doc: Doc, depthIn = DEFAULT_DROP_DEPTH, fixtureIds?: string[], opts: { toLowest?: boolean } = {}): DropResult {
  const depth = Math.max(DROP_MIN, Math.min(DROP_MAX, Number.isFinite(depthIn) ? depthIn : DEFAULT_DROP_DEPTH));
  let net = doc.network;
  let pipes = 0;
  const done = new Set<string>();
  const floors = [...doc.building.floors].sort((a, b) => a.elevation - b.elevation);
  const lowest = floors[0];
  const upper = new Map<number, number>();
  for (const f of Object.values(doc.fixtures)) {
    if (fixtureIds && !fixtureIds.includes(f.id)) continue;
    if (!DROP_TYPES.has(f.type)) continue;
    const floor = floorById(doc.building, f.floorId);
    if (!floor) continue;
    const up = !!opts.toLowest && !OUTDOOR.has(f.type) && floor.elevation > lowest.elevation;
    const z = OUTDOOR.has(f.type) ? groundZ(doc.building, doc.site) - OUTDOOR_DROP_DEPTH : (up ? lowest.elevation : floor.elevation) - depth;
    const before = pipes;
    for (const n of portNodes(net, f.id)) {
      const port = FIXTURE_CATALOG[f.type].ports.find((p) => p.id === n.portId);
      if (!port || !DROP_SYSTEMS.has(port.system)) continue;
      const segs = segmentsAt(net, n.id);
      // 上の階の器具: 前にその階の床下まで落とした短い立て管（先が空いている）は、下の端をいちばん下の階の床下まで延ばす
      if (up && segs.length === 1) {
        const o = net.nodes[segs[0].a === n.id ? segs[0].b : segs[0].a];
        if (!o.fixtureId && segmentsAt(net, o.id).length === 1 && Math.hypot(o.pos.x - n.pos.x, o.pos.y - n.pos.y) < 1 && o.pos.z < n.pos.z && o.pos.z - z > 10) {
          net = { ...net, nodes: { ...net.nodes, [o.id]: { ...o, pos: { ...o.pos, z } } } };
          pipes++;
          done.add(f.id);
        }
        continue;
      }
      if (segs.length > 0 || n.pos.z - z < 10) continue;
      const r = addRiser(net, n.id, z, { system: port.system, diameter: port.diameter });
      if (!r) continue;
      net = r.net;
      pipes++;
      done.add(f.id);
    }
    if (up && pipes > before) { const n = floors.indexOf(floor) + 1; upper.set(n, (upper.get(n) ?? 0) + 1); }
  }
  return pipes ? { doc: { ...doc, network: net }, pipes, fixtures: done.size, ...(upper.size ? { upper } : {}) } : { doc, pipes: 0, fixtures: 0 };
}
