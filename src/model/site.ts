/**
 * 敷地境界と道路（純関数）。境界は いちばん下の階の図面座標(mm) の多角形で、辺 i は boundary[i] → boundary[i+1]。
 * 道路は「どの辺が道路に面するか」と幅員・道路名で持つ（点を動かしても道路は辺についてくる）。
 * 点を足す・消すときは道路の辺の番号を付け直す（道路が別の辺に移らないように）。
 */
import { isSimplePolygon, type Building, type Vec2 } from './building';
import type { SiteRoad, SiteSettings } from './doc';

/** 多角形の面積（mm²、向きによらず正） */
export function siteArea(pts: Vec2[]): number {
  return Math.abs(signedArea(pts));
}
function signedArea(pts: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a.x * b.y - b.x * a.y; }
  return s / 2;
}

const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x), y: Math.round(p.y) });
/** 境界として使えない理由（使えれば null） */
function invalid(pts: Vec2[]): string | null {
  if (pts.length < 3) return '敷地境界は 3 つ以上の点が要ります';
  if (siteArea(pts) < 1_000_000) return '敷地が小さすぎます（1㎡ 未満）';
  if (!isSimplePolygon(pts)) return '敷地境界の線が交わってしまうので、その位置にはできません';
  return null;
}

/** 道路の辺を並べ直す（同じ辺は 1 本に。番号の順） */
const tidy = (roads: SiteRoad[], n: number): SiteRoad[] => {
  const seen = new Set<number>();
  return roads.filter((r) => r.edge >= 0 && r.edge < n && !seen.has(r.edge) && (seen.add(r.edge), true));
};

/** 境界を入れる（null で消す。道路も消える）。入れられなければ理由の文字 */
export function setBoundary(site: SiteSettings, pts: Vec2[] | null, from: 'drawing' | 'hand' = 'hand'): SiteSettings | string {
  if (!pts) {
    const { boundary: _b, roads: _r, boundaryFrom: _f, ...rest } = site;
    return rest;
  }
  const p = pts.map(round);
  const err = invalid(p);
  if (err) return err;
  return { ...site, boundary: p, roads: tidy(site.roads ?? [], p.length), boundaryFrom: from };
}

export function moveVertex(site: SiteSettings, i: number, to: Vec2): SiteSettings | string {
  const pts = site.boundary;
  if (!pts?.[i]) return site;
  const next = pts.map((p, k) => (k === i ? round(to) : p));
  const err = invalid(next);
  return err ?? { ...site, boundary: next, boundaryFrom: 'hand' };
}

/** 辺 edge の途中（at が無ければ真ん中）に点を足す。その辺の道路は 2 本の辺の両方に付ける */
export function insertVertex(site: SiteSettings, edge: number, at?: Vec2): SiteSettings | string {
  const pts = site.boundary;
  if (!pts || edge < 0 || edge >= pts.length) return site;
  const a = pts[edge], b = pts[(edge + 1) % pts.length];
  const p = round(at ?? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const next = [...pts.slice(0, edge + 1), p, ...pts.slice(edge + 1)];
  const err = invalid(next);
  if (err) return err;
  const roads = (site.roads ?? []).flatMap((r) => (r.edge === edge ? [r, { ...r, edge: edge + 1 }] : [{ ...r, edge: r.edge > edge ? r.edge + 1 : r.edge }]));
  return { ...site, boundary: next, roads: tidy(roads, next.length), boundaryFrom: 'hand' };
}

/** 点 i を消す。前後の辺は 1 本になり、どちらかが道路ならその辺が道路 */
export function removeVertex(site: SiteSettings, i: number): SiteSettings | string {
  const pts = site.boundary;
  if (!pts?.[i]) return site;
  if (pts.length <= 3) return '敷地境界は 3 つ以上の点が要ります';
  const n = pts.length;
  const next = pts.filter((_, k) => k !== i);
  const err = invalid(next);
  if (err) return err;
  // 古い辺 k → 新しい辺: k < i は k、k > i は k−1。消した点の前の辺（i−1、i=0 なら n−1）と後ろの辺（i）は 1 本に
  const merged = i === 0 ? n - 2 : i - 1;
  const map = (k: number) => (k === i || k === (i - 1 + n) % n ? merged : k > i ? k - 1 : i === 0 ? k - 1 : k);
  const roads = (site.roads ?? []).map((r) => ({ ...r, edge: map(r.edge) }));
  return { ...site, boundary: next, roads: tidy(roads, next.length), boundaryFrom: 'hand' };
}

/** 辺 edge を道路にする・幅員や名前を直す（patch の undefined はその項目を消す）。null で道路でなくする */
export function setRoad(site: SiteSettings, edge: number, patch: Partial<Omit<SiteRoad, 'edge'>> | null): SiteSettings {
  const roads = site.roads ?? [];
  // 道路を手で直したら hand（図面を読み込み直しても上書きしない）
  if (patch === null) return { ...site, roads: roads.filter((r) => r.edge !== edge), boundaryFrom: 'hand' };
  const cur = roads.find((r) => r.edge === edge) ?? { edge };
  const merged: SiteRoad = { ...cur, ...patch, edge };
  for (const k of Object.keys(merged) as (keyof SiteRoad)[]) if (merged[k] === undefined) delete merged[k];
  return { ...site, roads: roads.some((r) => r.edge === edge) ? roads.map((r) => (r.edge === edge ? merged : r)) : [...roads, merged].sort((p, q) => p.edge - q.edge), boundaryFrom: 'hand' };
}

/** 道路の線: 境界の辺・外向きの向き・中心線（幅員の半分）・向こう側の線（幅員）。幅員が無ければ中心線・向こう側は無い */
export function roadLines(pts: Vec2[], road: SiteRoad): { edge: [Vec2, Vec2]; out: Vec2; center?: [Vec2, Vec2]; far?: [Vec2, Vec2] } | null {
  if (road.edge < 0 || road.edge >= pts.length) return null;
  const a = pts[road.edge], b = pts[(road.edge + 1) % pts.length];
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  if (L < 1) return null;
  // 反時計回り（面積が正）なら右手側が外
  const s = signedArea(pts) > 0 ? 1 : -1;
  const out = { x: (s * (b.y - a.y)) / L, y: (-s * (b.x - a.x)) / L };
  const off = (d: number): [Vec2, Vec2] => [{ x: a.x + out.x * d, y: a.y + out.y * d }, { x: b.x + out.x * d, y: b.y + out.y * d }];
  return { edge: [a, b], out, ...(road.width ? { center: off(road.width / 2), far: off(road.width) } : {}) };
}

/** いちばん下の階の壁のまわりに離れ margin(mm) をとった四角（手で描くときの始め）。壁が無ければ null */
export function rectAroundBuilding(b: Building, margin = 1000): Vec2[] | null {
  const f = b.floors[0];
  const cs = f ? Object.values(b.walls).filter((w) => w.floorId === f.id).flatMap((w) => [b.corners[w.a], b.corners[w.b]]) : [];
  if (!cs.length) return null;
  const x0 = Math.min(...cs.map((c) => c.x)) - margin, x1 = Math.max(...cs.map((c) => c.x)) + margin;
  const y0 = Math.min(...cs.map((c) => c.y)) - margin, y1 = Math.max(...cs.map((c) => c.y)) + margin;
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

/** 辺の長さ(mm) */
export const edgeLength = (pts: Vec2[], i: number) => { const a = pts[i], b = pts[(i + 1) % pts.length]; return Math.hypot(b.x - a.x, b.y - a.y); };

/** 図面の点 p の近く（tol mm 以内）の境界の点・辺（点を優先）。無ければ null */
export function hitSite(pts: Vec2[] | undefined, p: Vec2, tol: number): { kind: 'vertex' | 'edge'; i: number } | null {
  if (!pts?.length) return null;
  let bi = -1, bd = tol;
  pts.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; bi = i; } });
  if (bi >= 0) return { kind: 'vertex', i: bi };
  bd = tol;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
    const d = Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
    if (d <= bd) { bd = d; bi = i; }
  }
  return bi >= 0 ? { kind: 'edge', i: bi } : null;
}
