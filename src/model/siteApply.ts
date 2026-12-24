/**
 * 配置図から読んだもの（ます・メーター・立水栓・敷地の高さ・敷地境界と道路）を工事に入れる（純関数）。
 * 敷地の高さを先に入れるので、ますの深さ（標準の管底）はその場所の地面から決まる
 */
import type { Doc } from './doc';
import { placeFixture, type Rotation } from './fixtures';
import type { Vec2 } from './building';
import { roadLines } from './site';
import type { SiteResult } from './planRead/assemble';
import { markDownstream, pickOutletManhole, SEWER_OUT_REACH } from './drainOutlet';

/** メーターの向き: 入口を、いちばん近い道路の側へ向ける（引込 → メーター → 建物がまっすぐ並ぶ）。道路が読めていなければ 0 */
export function meterRotation(doc: Doc, p: Vec2): Rotation {
  const pts = doc.site?.boundary;
  if (!pts?.length) return 0;
  let best: { d: number; out: Vec2 } | null = null;
  for (const r of doc.site?.roads ?? []) {
    const l = roadLines(pts, r);
    if (!l) continue;
    const [a, b] = l.edge, L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2));
    const d = Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.y - (a.y + (b.y - a.y) * t));
    if (!best || d < best.d) best = { d, out: l.out };
  }
  if (!best) return 0;
  // 回さないとき入口は −x の側。出口（反対側）が敷地の中を向くように、90° ごとに丸める
  const inward = (Math.round(Math.atan2(-best.out.y, -best.out.x) / (Math.PI / 2)) * 90 + 360) % 360;
  return inward as Rotation;
}

export function applySite(doc: Doc, floorId: string, site: SiteResult): { doc: Doc; placed: number } {
  let cur: Doc = { ...doc, site: { ...(doc.site ?? {}), ...(site.levels.length ? { groundPoints: site.levels.map((l) => ({ x: l.x, y: l.y, gl: l.gl })) } : {}) } };
  // 敷地境界・道路（手で描いた・直した境界は上書きしない）
  const bd = site.boundary;
  if (bd && cur.site?.boundaryFrom !== 'hand') {
    const { siteAreaRead: _old, ...rest } = cur.site ?? {};
    cur = { ...cur, site: { ...rest, boundary: bd.pts.map((p) => ({ x: p.x, y: p.y })), roads: bd.roads.map((r) => ({ ...r })), boundaryFrom: 'drawing', ...(bd.areaRead ? { siteAreaRead: bd.areaRead } : {}) } };
  }
  // 真北の向き（手で入れた方位は上書きしない）
  if (site.north !== undefined && cur.site?.north === undefined) cur = { ...cur, site: { ...(cur.site ?? {}), north: site.north } };
  let placed = 0;
  const ids: string[] = [];
  for (const it of site.items) {
    const r = placeFixture(cur, floorId, it.type, { x: it.x, y: it.y }, it.type === 'waterMeter' ? meterRotation(cur, it) : 0);
    if (r.fixtureId) { cur = r.doc; placed++; ids.push(r.fixtureId); }
  }
  // 公共ますの記号が無く「下水引込へ」と書いてあれば、その近くの汚水マスを下流端にする（自動でつなぐ・申請図面の下流端）
  // 公共ます（読んだもの・前から置いてあるもの）や、もう印の付いたマスがあれば付けない
  const hasPublic = site.items.some((i) => i.type === 'publicSewage') || Object.values(cur.fixtures).some((f) => f.type === 'publicSewage');
  const marked = Object.values(cur.fixtures).some((f) => f.params?.downstream);
  if (site.sewerOut && !hasPublic && !marked) {
    const holes = ids.map((id) => cur.fixtures[id]).filter((f) => f.type === 'manholeSewage');
    const near = pickOutletManhole(cur, holes, site.sewerOut);
    if (near && Math.hypot(near.x - site.sewerOut.x, near.y - site.sewerOut.y) <= SEWER_OUT_REACH) cur = markDownstream(cur, near.id);
  }
  return { doc: cur, placed };
}
