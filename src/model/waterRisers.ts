/**
 * 上下の階へ通る給水・給湯の立て管（純関数）。給水平面図の旗記号（実物: 立上り点に赤い三角＋「2階／PB13」）に使う。
 * 縦の管（平面の長さ 1mm 未満）を、点でつながるものどうし 1 本にまとめ、下の端と上の端がある階が違うものだけ返す。
 * 階は floor.elevation で決める（床下はいちばん下の階）。
 */
import type { Doc } from './doc';
import type { Floor } from './building';
import type { SystemType } from './network';
import { drawingMaterial } from './materials';

export type WaterRiser = { x: number; y: number; bottom: Floor; top: Floor; /** 下から上へ、通る階 */ floors: Floor[]; spec: string; system: SystemType; /** 既設（申請図面では既設の色） */ existing?: boolean };

const isSupply = (s: string) => s === 'water' || s === 'hotWater';

export function waterRisers(doc: Doc): WaterRiser[] {
  const floors = [...doc.building.floors].sort((a, b) => a.elevation - b.elevation);
  if (floors.length < 2) return [];
  const net = doc.network;
  const floorAt = (z: number) => floors.reduce((f, g) => (g.elevation <= z + 1 ? g : f), floors[0]);
  const vert = Object.values(net.segments).filter((s) => {
    if (!isSupply(s.system)) return false;
    const A = net.nodes[s.a]?.pos, B = net.nodes[s.b]?.pos;
    return !!A && !!B && Math.hypot(A.x - B.x, A.y - B.y) < 1 && Math.abs(A.z - B.z) >= 1;
  });
  // 点でつながる縦の管を 1 本に（union-find）
  const parent = new Map<string, string>();
  const find = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = find(p); parent.set(k, r); return r; };
  const byNode = new Map<string, string>();
  for (const s of vert) {
    parent.set(s.id, s.id);
    for (const n of [s.a, s.b]) { const o = byNode.get(n); if (o) parent.set(find(s.id), find(o)); else byNode.set(n, s.id); }
  }
  const groups = new Map<string, typeof vert>();
  for (const s of vert) { const r = find(s.id); groups.set(r, [...(groups.get(r) ?? []), s]); }
  const out: WaterRiser[] = [];
  for (const g of groups.values()) {
    const zs = g.flatMap((s) => [net.nodes[s.a].pos.z, net.nodes[s.b].pos.z]);
    const lo = Math.min(...zs), hi = Math.max(...zs);
    const bottom = floorAt(lo), top = floorAt(hi);
    if (bottom.id === top.id) continue;
    // 管種口径は上の端に届く管（上の階へ入る管）。同じ高さに複数あれば太い方（並び順に頼らない）
    const reach = g.filter((s) => Math.max(net.nodes[s.a].pos.z, net.nodes[s.b].pos.z) >= hi - 1);
    const topSeg = reach.reduce((m, s) => (s.diameter > m.diameter ? s : m));
    const p = net.nodes[topSeg.a].pos;
    out.push({
      x: p.x, y: p.y, bottom, top,
      floors: floors.filter((f) => f.elevation >= bottom.elevation && f.elevation <= top.elevation),
      spec: `${drawingMaterial(topSeg.material) || 'HI'}${topSeg.diameter}`,
      system: topSeg.system,
      ...(g.every((s) => s.existing) ? { existing: true } : {}),
    });
  }
  return out;
}
