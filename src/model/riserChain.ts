/**
 * 器具の口から下ろした立て管の形を見分ける（純粋関数）。
 * 「まっすぐ下」（1 本）と、上の階の器具の「下・横・下」（その階の床下で横に引いて壁ぎわで下ろす。横は排水なら勾配付き。upperRiser.ts）の 2 つだけ。
 * 使う人が途中まで描いた管は、この形でなければ立て管とみなさない（床下の本管・ヘッダーが勝手につながない）。
 */
import { segmentsAt, type Network, type PipeNode, type Segment } from './network';

const vertical = (p: PipeNode, q: PipeNode) => Math.hypot(p.pos.x - q.pos.x, p.pos.y - q.pos.y) < 1;
/** 横の管（排水は勾配付き。1/10 より緩い） */
const gentle = (p: PipeNode, q: PipeNode) => { const h = Math.hypot(p.pos.x - q.pos.x, p.pos.y - q.pos.y); return h >= 1 && Math.abs(p.pos.z - q.pos.z) <= h * 0.1; };
const other = (s: Segment, id: string) => (s.a === id ? s.b : s.a);
/** 器具でない、2 本の管がつながる中継の点 */
const relay = (net: Network, n: PipeNode) => !n.fixtureId && segmentsAt(net, n.id).length === 2;

/**
 * 端 endId（器具でない・管が 1 本）から上へたどり、器具の口から下ろした立て管なら、その口の点と、端につながる管。
 * 立て管でなければ null
 */
export function riserTop(net: Network, endId: string): { port: PipeNode; last: Segment } | null {
  const end = net.nodes[endId];
  const segs = end ? segmentsAt(net, endId) : [];
  if (!end || end.fixtureId || segs.length !== 1) return null;
  const last = segs[0];
  const o = net.nodes[other(last, endId)];
  if (!vertical(o, end) || o.pos.z <= end.pos.z) return null;
  if (o.fixtureId) return { port: o, last };
  // 下・横・下: 壁ぎわの角 o → 横の管 → 器具の真下の角 q → 器具の口
  if (!relay(net, o)) return null;
  const h = segmentsAt(net, o.id).find((s) => s.id !== last.id)!;
  const q = net.nodes[other(h, o.id)];
  if (h.system !== last.system || !gentle(o, q) || !relay(net, q)) return null;
  const v = segmentsAt(net, q.id).find((s) => s.id !== h.id)!;
  const port = net.nodes[other(v, q.id)];
  if (v.system !== last.system || !port.fixtureId || !vertical(port, q) || port.pos.z <= q.pos.z) return null;
  return { port, last };
}

/** 器具の口 portId から下ろした立て管の下の端（まだ何ともつながっていない端）。立て管でなければ null */
export function droppedEnd(net: Network, portId: string): { end: PipeNode; last: Segment } | null {
  const segs = segmentsAt(net, portId);
  if (segs.length !== 1) return null;
  let prev = segs[0];
  let cur = net.nodes[other(prev, portId)];
  // 下へ最大 3 本（下・横・下）たどり、端から上へたどって同じ口に戻るか確かめる
  for (let i = 0; i < 3 && cur; i++) {
    if (segmentsAt(net, cur.id).length === 1) {
      const r = riserTop(net, cur.id);
      return r && r.port.id === portId ? { end: cur, last: r.last } : null;
    }
    if (!relay(net, cur)) return null;
    prev = segmentsAt(net, cur.id).find((s) => s.id !== prev.id)!;
    cur = net.nodes[other(prev, cur.id)];
  }
  return null;
}
