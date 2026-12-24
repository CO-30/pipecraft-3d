/**
 * 器具の真下に配管を落とす: 給水・給湯・排水・汚水の接続口から、床下（屋外の器具は地中）まで立て管を作る。
 * すでに配管のつながっている接続口には何もしない。純粋関数。
 */
import { floorById, type Vec2 } from './building';
import { bathMixer } from './bathMixer';
import { enclosed } from './enclosed';
import type { Doc } from './doc';
import { FIXTURE_CATALOG, groundZ, portNodes, type FixtureType } from './fixtures';
import { addPolyline, addRiser, deleteSegment, segmentsAt, splitSegment, type Network, type PipeNode, type SegmentAttrs, type SystemType, type Vec3 } from './network';
import { zOnFloor } from './pipeFloors';
import { droppedEnd } from './riserChain';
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
const DROP_TYPES = new Set<FixtureType>(['toilet', 'washbasin', 'handWash', 'kitchen', 'bathtub', 'shower', 'washer', 'faucet', 'mixFaucet', 'outdoorFaucet']);
const OUTDOOR = new Set<FixtureType>(['outdoorFaucet']);
const DROP_SYSTEMS = new Set<SystemType>(['water', 'hotWater', 'drain', 'sewage']);

/**
 * シャワーのお湯の口から真下にたどった、浴槽のお湯を分ける所: 床下で横へ曲がる点。まっすぐ下りていれば高さ z で管を分けて作る。
 * 先がまだ何にもつながっていない（下ろしただけの）管なら null（分けると、あとで床下のヘッダーからつなげなくなる）
 */
function showerHotAt(net: Network, mixerId: string, z: number): { net: Network; id: string; pos: Vec3 } | null {
  let cur = portNodes(net, mixerId).find((n) => n.portId === 'hot');
  if (!cur || droppedEnd(net, cur.id)) return null;
  for (;;) {
    const here: PipeNode = cur;
    const seg = segmentsAt(net, here.id).find((s) => {
      const o = net.nodes[s.a === here.id ? s.b : s.a].pos;
      return s.system === 'hotWater' && Math.hypot(o.x - here.pos.x, o.y - here.pos.y) < 1 && o.z < here.pos.z - 1;
    });
    if (!seg) return here.fixtureId ? null : { net, id: here.id, pos: here.pos };
    const low = net.nodes[seg.a === here.id ? seg.b : seg.a];
    if (here.pos.z > z + 1 && low.pos.z < z - 1) {
      const r = splitSegment(net, seg.id, { ...here.pos, z });
      return { net: r.net, id: r.nodeId, pos: r.net.nodes[r.nodeId].pos };
    }
    cur = low;
  }
}

/**
 * 上の階の浴槽のお湯を、同じ浴室のシャワーの管（その階の床下）から分ける（受理図の書き方: PS からシャワーまで 1 本、そこから浴槽へ）。
 * シャワーの管を床下のヘッダーなどへつないだあとに呼ぶ。もうつながっている浴槽には何もしない
 */
export function joinUpperTubs(doc: Doc): Doc {
  const lowest = [...doc.building.floors].sort((a, b) => a.elevation - b.elevation)[0];
  let net = doc.network;
  for (const f of Object.values(doc.fixtures)) {
    const mixer = bathMixer(doc, f), floor = floorById(doc.building, f.floorId);
    if (!mixer || !floor || !lowest || floor.elevation <= lowest.elevation) continue;
    const hot = portNodes(net, f.id).find((n) => n.portId === 'hot');
    if (!hot || segmentsAt(net, hot.id).length) continue;
    const tee = showerHotAt(net, mixer.id, floor.elevation - DEFAULT_DROP_DEPTH);
    if (!tee || tee.pos.z >= hot.pos.z) continue;
    const r = addPolyline(tee.net, [hot.pos, { ...hot.pos, z: tee.pos.z }, tee.pos], { system: 'hotWater', diameter: 13 }, { startNodeId: hot.id, endNodeId: tee.id });
    net = r.net;
    for (const id of r.nodeIds) { const n0 = net.nodes[id]; if (!n0.fixtureId && zOnFloor(floor, n0.pos.z)) net = { ...net, nodes: { ...net.nodes, [id]: { ...n0, floorId: floor.id } } }; }
  }
  return net === doc.network ? doc : { ...doc, network: net };
}

/** upper: 上の階からいちばん下の階の床下まで下ろした器具の、階の名前ごとの数。base: いちばん下の階の名前 */
export type DropResult = { doc: Doc; pipes: number; fixtures: number; upper?: Map<string, number>; base?: string };

/**
 * depth: 床から下へ何 mm。fixtureIds: 省略時はすべての器具。
 * opts.toLowest: 上の階の器具（バルコニーの水栓も）は、その階の床下で横に引き、いちばん下の階の近くの壁ぎわで床下まで下ろす（upperRiser.ts。
 * 「まとめてつなぐ」用。床下の本管・ヘッダーにつなぐため。2026-11-29 実物: 2 階のトイレがその階の床下＝1 階の天井裏で止まり、つながらなかった）。
 * 前にその階の床下まで落とした短い立て管（先が空いている）は引き直す
 */
export function dropFixturePipes(doc: Doc, depthIn = DEFAULT_DROP_DEPTH, fixtureIds?: string[], opts: { toLowest?: boolean; /** 排水の管の最小口径（器具の口より小さければこの口径で落とす） */ minDrain?: number } = {}): DropResult {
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
  const sizeOf = (port: { system: string; diameter: number }) => (opts.minDrain && (port.system === 'drain' || port.system === 'sewage') ? Math.max(port.diameter, opts.minDrain) : port.diameter);
  for (const f of Object.values(doc.fixtures)) {
    if (fixtureIds && !fixtureIds.includes(f.id)) continue;
    if (!DROP_TYPES.has(f.type)) continue;
    const floor = floorById(doc.building, f.floorId);
    if (!floor) continue;
    const up = !!opts.toLowest && floor.elevation > lowest.elevation;
    // 壁で囲まれた所の立水栓（屋根付きのデッキなど）は、地中ではなく床下へ（床下のヘッダーからつなぐ）
    const z = OUTDOOR.has(f.type) && !up && !enclosed(doc.building, f.floorId, f) ? groundZ(doc.building, doc.site) - OUTDOOR_DROP_DEPTH : floor.elevation - depth;
    const before = pipes;
    for (const n of portNodes(net, f.id)) {
      const port = FIXTURE_CATALOG[f.type].ports.find((p) => p.id === n.portId);
      if (!port || !DROP_SYSTEMS.has(port.system)) continue;
      if (up) {
        const segs = segmentsAt(net, n.id);
        if (segs.length > 1) continue;
        // 上の階の浴槽のお湯は、つないだあとでシャワーの管から分ける（joinUpperTubs）
        if (port.system === 'hotWater' && !segs.length && bathMixer(doc, f)) continue;
        // 排水は横の管を下りに（その階の床下で勾配 UPPER_SLOPE）
        const drain = port.system === 'drain' || port.system === 'sewage';
        const path = upperRiserPath({ ...doc, network: net }, f.floorId, net.nodes[n.id].pos, depth, taken, drain ? { slope: UPPER_SLOPE } : {});
        let attrs: SegmentAttrs = { system: port.system, diameter: sizeOf(port) };
        if (segs.length === 1) {
          // 前にその階の床下まで落とした短い立て管（先が空いている）だけ引き直す。ほかの管がつながっていれば触らない。管種などの指定は引き継ぐ
          const o = net.nodes[segs[0].a === n.id ? segs[0].b : segs[0].a];
          const stub = !o.fixtureId && segmentsAt(net, o.id).length === 1 && Math.hypot(o.pos.x - n.pos.x, o.pos.y - n.pos.y) < 1 && o.pos.z < n.pos.z && o.pos.z > lowest.elevation;
          if (!stub) continue;
          const { id: _id, a: _a, b: _b, ...keep } = segs[0];
          // 引き継ぐのは管種などの指定。口径は自治体の最小口径より小さければ上げる
          attrs = { ...keep, system: port.system, diameter: Math.max(keep.diameter, sizeOf(port)) };
          net = deleteSegment(net, segs[0].id);
        }
        const r = addPolyline(net, path, attrs, { startNodeId: n.id });
        if (!r.segmentIds.length) continue;
        net = r.net;
        // その階の床下（下の階の天井裏）を横に引く所は、その階の配管（平面図・画面でその階に出す）
        for (const id of r.nodeIds) { const n0 = net.nodes[id]; if (!n0.fixtureId && zOnFloor(floor, n0.pos.z)) net = { ...net, nodes: { ...net.nodes, [id]: { ...n0, floorId: floor.id } } }; }
        const bottom = path.at(-1)!;
        taken.push({ x: bottom.x, y: bottom.y });
        pipes++;
        done.add(f.id);
        continue;
      }
      if (segmentsAt(net, n.id).length > 0 || n.pos.z - z < 10) continue;
      const r = addRiser(net, n.id, z, { system: port.system, diameter: sizeOf(port) });
      if (!r) continue;
      net = r.net;
      pipes++;
      done.add(f.id);
    }
    if (up && pipes > before) upper.set(floor.name, (upper.get(floor.name) ?? 0) + 1);
  }
  return pipes ? { doc: { ...doc, network: net }, pipes, fixtures: done.size, ...(upper.size ? { upper, base: lowest.name } : {}) } : { doc, pipes: 0, fixtures: 0 };
}
