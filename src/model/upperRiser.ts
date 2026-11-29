/**
 * 上の階の器具の立て管の道（2026-11-29 ユーザー指示「全て対応させて」）。純粋関数。
 * 器具の口 → その階の床下（下の階の天井裏）→ いちばん下の階の近くの壁の面のすぐ横 → いちばん下の階の床下（下・横・下）。
 * 器具の真下にまっすぐ下ろすと 1 階の部屋の中を通ってしまうので、実際のパイプスペース（壁ぎわ）に寄せる。
 * 外壁なら家の内側の面、間仕切りなら器具の側の面。1 階の外側の器具（バルコニーなど）もいちばん近い外壁の内側へ。
 * ほかの立て管（taken）と重なるときは壁に沿ってずらす（3 階建てで真上に重なる器具・同じ器具の給水と排水）。
 */
import { floorById, wallsOnFloor, type Vec2 } from './building';
import type { Doc } from './doc';
import type { Vec3 } from './network';

/** 壁の面からの離れ(mm)・寄せる壁を探す範囲(mm)・もう壁ぎわとみなす距離(mm) */
export const RISER_GAP = 60, RISER_REACH = 3000, RISER_AT_WALL = 150;
/** ほかの立て管と重なるとみなす距離(mm)・ずらす刻み(mm)・壁の端から離す長さ(mm) */
export const RISER_CLEAR = 100, RISER_STEP = 120, WALL_END = 150;

type W = { a: Vec2; b: Vec2; t: number; exterior: boolean };

/** 外壁の内側か（右へ伸ばした線が外壁と交わる数が奇数）。外壁が 1 周つながっていないときは、外壁の範囲の中心に近い方 */
function insideBy(ext: W[], p: Vec2): boolean {
  let n = 0;
  for (const w of ext) {
    const { a, b } = w;
    if ((a.y > p.y) === (b.y > p.y)) continue;
    const x = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y);
    if (x > p.x) n++;
  }
  return n % 2 === 1;
}

/** 外壁が 1 周つながっているか（どの角も外壁がちょうど偶数本集まる） */
function closed(ext: W[]): boolean {
  if (ext.length < 3) return false;
  const deg = new Map<string, number>();
  for (const w of ext) for (const p of [w.a, w.b]) { const k = `${Math.round(p.x)},${Math.round(p.y)}`; deg.set(k, (deg.get(k) ?? 0) + 1); }
  return [...deg.values()].every((n) => n >= 2 && n % 2 === 0);
}

/** 壁を探す数（いちばん近い壁の場所が埋まっていれば、次に近い壁へ） */
const WALL_TRIES = 4;

/**
 * floorId の階の器具の口 port から、いちばん下の階の床下（床 − depth）までの道（port から始まる点の列）。
 * taken: もうある立て管の位置（平面）。opts.slope: 横の管の勾配（排水は下りにする。例 0.02）。
 * いちばん下の階に壁が無い・3000mm 以内の壁に空いた場所が無いときは、まっすぐ下ろす
 */
export function upperRiserPath(doc: Doc, floorId: string, port: Vec3, depth: number, taken: Vec2[], opts: { slope?: number } = {}): Vec3[] {
  const b = doc.building;
  const floors = [...b.floors].sort((p, q) => p.elevation - q.elevation);
  const base = floors[0], floor = floorById(b, floorId);
  const bottom = base.elevation - depth;
  const straight = [port, { ...port, z: bottom }];
  const zc = floor ? floor.elevation - depth : 0;
  if (!floor || port.z - zc < 10) return straight;
  const walls: W[] = wallsOnFloor(b, base.id).map((w) => ({ a: b.corners[w.a], b: b.corners[w.b], t: w.thickness, exterior: w.kind === 'exterior' }));
  if (!walls.length) return straight;
  const ext = walls.filter((w) => w.exterior);
  const isClosed = closed(ext);
  const cx = (Math.min(...walls.flatMap((w) => [w.a.x, w.b.x])) + Math.max(...walls.flatMap((w) => [w.a.x, w.b.x]))) / 2;
  const cy = (Math.min(...walls.flatMap((w) => [w.a.y, w.b.y])) + Math.max(...walls.flatMap((w) => [w.a.y, w.b.y]))) / 2;
  const clear = (p: Vec2) => taken.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= RISER_CLEAR);

  // 近い壁から（壁の端から WALL_END は使わない）
  const near: { w: W; t: number; d: number }[] = [];
  for (const w of walls) {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (L < 2 * WALL_END) continue;
    const ux = (w.b.x - w.a.x) / L, uy = (w.b.y - w.a.y) / L;
    const t = Math.max(WALL_END, Math.min(L - WALL_END, (port.x - w.a.x) * ux + (port.y - w.a.y) * uy));
    const d = Math.hypot(port.x - (w.a.x + ux * t), port.y - (w.a.y + uy * t));
    if (d <= RISER_REACH) near.push({ w, t, d });
  }
  near.sort((p, q) => p.d - q.d);
  for (const { w, t: t0 } of near.slice(0, WALL_TRIES)) {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    const ux = (w.b.x - w.a.x) / L, uy = (w.b.y - w.a.y) / L, nx = -uy, ny = ux;
    const off = w.t / 2 + RISER_GAP;
    const at = (t: number, s: number) => ({ x: w.a.x + ux * t + nx * off * s, y: w.a.y + uy * t + ny * off * s });
    // 面の向き: 外壁は家の内側（外壁が 1 周つながっていなければ建物の中心の側）、間仕切りは器具の側
    const w0 = at(t0, 0);
    let side: 1 | -1;
    if (w.exterior && isClosed) side = insideBy(ext, at(t0, 1)) ? 1 : -1;
    else if (w.exterior) side = (cx - w0.x) * nx + (cy - w0.y) * ny >= 0 ? 1 : -1;
    else side = (port.x - w0.x) * nx + (port.y - w0.y) * ny >= 0 ? 1 : -1;
    // もう壁ぎわ（その面の点から RISER_AT_WALL 以内）で、ほかの立て管と重ならなければまっすぐ
    const face = at(t0, side);
    if (Math.hypot(port.x - face.x, port.y - face.y) <= RISER_AT_WALL && clear(port)) return straight;
    // ほかの立て管と重ならない所まで、壁に沿って RISER_STEP ずつずらす（+、−、+2、−2…）
    for (let k = 0; k <= 12; k++) {
      const t = t0 + RISER_STEP * Math.ceil(k / 2) * (k % 2 ? 1 : -1);
      if (t < WALL_END || t > L - WALL_END) continue;
      const p = at(t, side);
      if (!clear(p) || Math.hypot(p.x - port.x, p.y - port.y) < 5) continue;
      const z2 = zc - Math.hypot(p.x - port.x, p.y - port.y) * (opts.slope ?? 0);
      return [port, { x: port.x, y: port.y, z: zc }, { x: p.x, y: p.y, z: z2 }, { x: p.x, y: p.y, z: bottom }];
    }
  }
  return straight;
}
