/**
 * 器具の真下に配管を落とす: 給水・給湯・排水・汚水の接続口から、床下（屋外の器具は地中）まで立て管を作る。
 * すでに配管のつながっている接続口には何もしない。純粋関数。
 */
import { floorById, type Vec2 } from './building';
import type { Doc } from './doc';
import { FIXTURE_CATALOG, groundZ, portNodes, type FixtureType } from './fixtures';
import { addPolyline, addRiser, deleteSegment, segmentsAt, type SegmentAttrs, type SystemType } from './network';
import { upperRiserPath } from './upperRiser';

/** 床下へ落とす深さの初期値（床からの mm） */
export const DEFAULT_DROP_DEPTH = 300;
/** 屋外の器具を地中へ落とす深さ（GL からの mm） */
export const OUTDOOR_DROP_DEPTH = 300;
/** 上の階の器具の排水の、その階の床下の横の管の勾配（2%。φ100 の 1/100・小口径の 1/50 を満たす） */
export const UPPER_SLOPE = 0.02;
/** 上限は 1000: それより下は「その階の配管」として扱われない（下の階の配管になる） */
export const DROP_MIN = 50, DROP_MAX = 1000;

/** 真下に落とす器具（機器どうしを横につなぐ給湯器・メーター・ヘッダー・マスなどは対象外） */
const DROP_TYPES = new Set<FixtureType>(['toilet', 'washbasin', 'kitchen', 'bathtub', 'shower', 'washer', 'faucet', 'mixFaucet', 'outdoorFaucet']);
const OUTDOOR = new Set<FixtureType>(['outdoorFaucet']);
const DROP_SYSTEMS = new Set<SystemType>(['water', 'hotWater', 'drain', 'sewage']);

/** upper: 上の階からいちばん下の階の床下まで下ろした器具の、階の名前ごとの数。base: いちばん下の階の名前 */
export type DropResult = { doc: Doc; pipes: number; fixtures: number; upper?: Map<string, number>; base?: string };

/**
 * depth: 床から下へ何 mm。fixtureIds: 省略時はすべての器具。
 * opts.toLowest: 上の階の器具（バルコニーの水栓も）は、その階の床下で横に引き、いちばん下の階の近くの壁ぎわで床下まで下ろす（upperRiser.ts。
 * 「まとめてつなぐ」用。床下の本管・ヘッダーにつなぐため。2026-11-29 実物: 2 階のトイレがその階の床下＝1 階の天井裏で止まり、つながらなかった）。
 * 前にその階の床下まで落とした短い立て管（先が空いている）は引き直す
 */
export function dropFixturePipes(doc: Doc, depthIn = DEFAULT_DROP_DEPTH, fixtureIds?: string[], opts: { toLowest?: boolean } = {}): DropResult {
  const depth = Math.max(DROP_MIN, Math.min(DROP_MAX, Number.isFinite(depthIn) ? depthIn : DEFAULT_DROP_DEPTH));
  let net = doc.network;
  let pipes = 0;
  const done = new Set<string>();
  const floors = [...doc.building.floors].sort((a, b) => a.elevation - b.elevation);
  const lowest = floors[0];
  const upper = new Map<string, number>();
  // いちばん下の階を通る立て管の位置（重ならないように、新しい立て管をずらす）
  const taken: Vec2[] = [];
  if (lowest) for (const s of Object.values(net.segments)) {
    const p = net.nodes[s.a].pos, q = net.nodes[s.b].pos;
    if (Math.hypot(p.x - q.x, p.y - q.y) < 1 && Math.min(p.z, q.z) < lowest.elevation + 1 && Math.max(p.z, q.z) > lowest.elevation + 1) taken.push({ x: p.x, y: p.y });
  }
  for (const f of Object.values(doc.fixtures)) {
    if (fixtureIds && !fixtureIds.includes(f.id)) continue;
    if (!DROP_TYPES.has(f.type)) continue;
    const floor = floorById(doc.building, f.floorId);
    if (!floor) continue;
    const up = !!opts.toLowest && floor.elevation > lowest.elevation;
    const z = OUTDOOR.has(f.type) && !up ? groundZ(doc.building, doc.site) - OUTDOOR_DROP_DEPTH : floor.elevation - depth;
    const before = pipes;
    for (const n of portNodes(net, f.id)) {
      const port = FIXTURE_CATALOG[f.type].ports.find((p) => p.id === n.portId);
      if (!port || !DROP_SYSTEMS.has(port.system)) continue;
      if (up) {
        const segs = segmentsAt(net, n.id);
        if (segs.length > 1) continue;
        // 排水は横の管を下りに（その階の床下で勾配 UPPER_SLOPE）
        const drain = port.system === 'drain' || port.system === 'sewage';
        const path = upperRiserPath({ ...doc, network: net }, f.floorId, net.nodes[n.id].pos, depth, taken, drain ? { slope: UPPER_SLOPE } : {});
        let attrs: SegmentAttrs = { system: port.system, diameter: port.diameter };
        if (segs.length === 1) {
          // 前にその階の床下まで落とした短い立て管（先が空いている）だけ引き直す。ほかの管がつながっていれば触らない。管種などの指定は引き継ぐ
          const o = net.nodes[segs[0].a === n.id ? segs[0].b : segs[0].a];
          const stub = !o.fixtureId && segmentsAt(net, o.id).length === 1 && Math.hypot(o.pos.x - n.pos.x, o.pos.y - n.pos.y) < 1 && o.pos.z < n.pos.z && o.pos.z > lowest.elevation;
          if (!stub) continue;
          const { id: _id, a: _a, b: _b, ...keep } = segs[0];
          attrs = { ...keep, system: port.system };
          net = deleteSegment(net, segs[0].id);
        }
        const r = addPolyline(net, path, attrs, { startNodeId: n.id });
        if (!r.segmentIds.length) continue;
        net = r.net;
        const bottom = path.at(-1)!;
        taken.push({ x: bottom.x, y: bottom.y });
        pipes++;
        done.add(f.id);
        continue;
      }
      if (segmentsAt(net, n.id).length > 0 || n.pos.z - z < 10) continue;
      const r = addRiser(net, n.id, z, { system: port.system, diameter: port.diameter });
      if (!r) continue;
      net = r.net;
      pipes++;
      done.add(f.id);
    }
    if (up && pipes > before) upper.set(floor.name, (upper.get(floor.name) ?? 0) + 1);
  }
  return pipes ? { doc: { ...doc, network: net }, pipes, fixtures: done.size, ...(upper.size ? { upper, base: lowest.name } : {}) } : { doc, pipes: 0, fixtures: 0 };
}
