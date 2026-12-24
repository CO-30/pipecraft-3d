/**
 * 給水・給湯を床下でつなぐ（案）。純粋関数。ヘッダー工法:
 *   メーター → 地中 → いちばん近い外壁の外で床下の高さへ → 外周の基礎を直角に貫通 → 床下の給水ヘッダー → 各器具の給水口
 *   給水ヘッダー → 給湯器の入口、給湯器の出口 → 床下の給湯ヘッダー → 各器具の給湯口
 * 床下の配管は 1 階の床から UNDERFLOOR_Z。器具の給水・給湯口から真下へ立て管を下ろし（すでに下ろしてあればそれを使う）、
 * `findFloorRoute`（内部の立上りは人通口を通る）でヘッダーの出口へ。ヘッダーへはヘッダーの向きに直角に入る。
 * 先に引いた給水・給湯の床下の管とは平行に重ねない（直角に横切るのはよい）。
 * つながっていない口だけをつなぐので、何度押しても増えない。床下の形の判定は drainRoute と同じ考え方の写し（排水の作業と衝突させないため）。
 */
import { droppedEnd } from './riserChain';
import type { Vec2 } from './building';
import { wallsOnFloor } from './building';
import type { Doc } from './doc';
import { bathMixer } from './bathMixer';
import { joinUpperTubs } from './dropPipes';
import { enclosed } from './enclosed';
import { FIXTURE_CATALOG, deleteFixture, fixtureCorners, groundZ, isHeader, moveFixture, placeFixture, portNodes, type Fixture, type FixtureType } from './fixtures';
import { CROSS_COST, findFloorRoute, ROUTE_STEP, type RouteGoal, type RouteResult } from './floorRoute';
import { assignAutoMaterials } from './materials';
import { KSS_HEIGHTS } from './kisoSleeve';
import { BENRIKAN } from './materials';
import { makeYardRouter } from './yardRoute';
import { closestPoints } from './clash';
import { outerDiameter } from './slope';
import { membersOf } from './members';
import { hatchesOn } from './hatch';
import { addPolyline, addRiser, insertValve, segmentsAt, splitSegment, type PipeNode, type SegmentAttrs, type SystemType, type Vec3 } from './network';

/** 床下の配管の高さ（1 階の床から mm） */
export const UNDERFLOOR_Z = -300;
/** 床下のヘッダーの設置面（出口が UNDERFLOOR_Z に来る） */
const HEADER_MOUNT = -400;
/** 立水栓などを外の給水管へ分けるとき、道を探す分け口の数・建物の中に入る管をずらす刻みと、建物から離す長さ(mm) */
const TEE_TRIES = 6, TEE_STEP = 50, TEE_OUT = 300;
/** 分け口（チーズ）を、外の給水管の曲がり・分岐の点からこれだけ離す(mm)。継手どうしを重ねない・斜めにつながない */
const TEE_END = 150;
/** 屋外の分岐の道を選ぶとき、曲がり 1 つを直線何 mm の遠回りとみなすか */
const TEE_BEND = 500;
/** 床下の給水・給湯で排水の管をよけるとき、口のすぐそば（RISER_FREE 以内）は除く */
const RISER_FREE = 150;
/** 給水・給湯と排水の管の外径どうしの離れ(mm) */
const DRAIN_CLEAR = 30;
/** 横の排水管と平行に走らない離れ（外径どうしの間 mm）と、それを調べる高さの幅（mm） */
const PARALLEL_GAP = 70, PARALLEL_Z = 400;
/** 給水・給湯口を床下へ下ろす器具（屋外の水栓・機器どうしをつなぐものは除く） */
const SUPPLY_TYPES = new Set<FixtureType>(['toilet', 'washbasin', 'handWash', 'kitchen', 'bathtub', 'shower', 'washer', 'faucet', 'mixFaucet']);
/** 基礎の内側の面から、スリーブ（KSS）から床下へ立ち上げる点までの離れ(mm) */
const KSS_IN = 10;
const WALL_GAP = 80, INSET = 150, OUT_GAP = 100, PIPE_GAP = 60, BUSY_GAP = 40, CORNER = 300, HEADER_IN = 600, FAR = 100_000;
/** ヘッダーの周りに空けておく幅(mm)。長さの方向は少しだけ（入口へは長さの方向から入る） */
const HEADER_CLEAR_LONG = 20, HEADER_CLEAR_WIDE = 60;
/** 入口へつなげる所を探して、ヘッダーを置き直す回数 */
const HEADER_TRIES = 8;
/** 手洗器の給水を分けるトイレまでの距離(mm)（同じトイレの中） */
const HANDWASH_REACH = 2000;
/** ヘッダーの出口の側に空けておきたい幅(mm) */
const HEADER_ROOM = 700;
/** ヘッダーの出口を、器具の側の端から順に使うための重み(mm)。端から 1 つ離れるごとに、これだけ遠回りとみなす */
const OUTLET_RANK = 80;
/** ヘッダーを横に並べるときの間(mm) */
const HEADER_ROW_GAP = 500;
/** 引込とまっすぐ一直線に置くヘッダーを、点検口（近くに置く点）の真横からずらす長さと、点検口から離れてよい距離(mm) */
const STRAIGHT_OFFS = [0, 300, -300, 600, -600, 900, -900, 1200, -1200], HEADER_REACH = 1500;
/** 入口をその向き（0:+x 1:+y 2:−x 3:−y）へ向けるヘッダーの回転 */
const INLET_ROTATION = { 0: 180, 1: 270, 2: 0, 3: 90 } as const;
/** ヘッダーへの引込が来る所: p 床下の入口の点、n そこから外への向き、turn 入口を n へ向けて一直線に置けないときの入口の向き（1 回だけ曲がって入れる向き） */
/** ヘッダーを置く所: p 中心、u 入口の向き */
type Spot = { p: Vec2; u: Vec2 };
type FeedFrom = { p: Vec2; n: Vec2; turn?: Vec2 };
/** 同じ外壁で、貫通どうしを離す距離(mm) */
const SLEEVE_APART = 150;
/** 方眼の都合で最後の 1 本が少し斜めになっても、縦・横とみなす幅(mm) */
const AXIS_TOL = 60;

export type SupplyRouteResult = {
  doc: Doc;
  /** 足した配管の本数（つないだ道の数） */
  pipes: number;
  /** 新しく置いたヘッダーの数 */
  headers: number;
  /** 外周の基礎の貫通（スリーブ）の数 */
  sleeves: number;
  /** 内部の立上りの貫通の数 */
  crossings: number;
  /** 入れた止水栓の数（各器具の給水・給湯と給湯器の入口） */
  valves: number;
  connected: { water: number; hot: number };
  notes: string[];
  error?: string;
  /** ヘッダーを使わない（分岐でつなぐ）ときに、つなげなかった器具の数。ヘッダーを置くか聞くのに使う */
  needHeader?: { water: number; hot: number };
  /** ヘッダーから道が見つからず、つなげなかった口の数 */
  missed?: number;
  /** つなげなかった器具の口（ノード id）。次に引き直すとき、この器具から先に引く */
  missedPorts?: string[];
  /** 引込の入口を床下点検口に合わせた（入口をずらしてやり直す意味がある） */
  hatchFeed?: boolean;
};

/**
 * ヘッダーの使い方。use: 床下のヘッダーでつなぐ（足りなければ置く）。
 * avoid: ヘッダーを置かず、引込（給湯は給湯器の出口）から床下の管を分岐（チーズ）でつなぐ。置いてあるヘッダーは使う
 */
export type HeaderMode = 'use' | 'avoid';

type Line = { a: Vec2; b: Vec2; t: number; exterior?: boolean };
function crosses(p: Vec2, q: Vec2, a: Vec2, b: Vec2): boolean {
  const d = (q.x - p.x) * (b.y - a.y) - (q.y - p.y) * (b.x - a.x);
  if (Math.abs(d) < 1e-9) return false;
  const s = ((a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x)) / d;
  const u = ((a.x - p.x) * (q.y - p.y) - (a.y - p.y) * (q.x - p.x)) / d;
  return s > 1e-6 && s < 1 - 1e-6 && u >= 0 && u < 1;
}
function pointSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const t = L2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2));
  return Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.y - (a.y + (b.y - a.y) * t));
}
const dist2 = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y);
type Axis = 'h' | 'v';
const axisOf = (p: Vec2, q: Vec2): Axis | null => (Math.abs(p.y - q.y) < AXIS_TOL && Math.abs(p.x - q.x) >= Math.abs(p.y - q.y) ? 'h' : Math.abs(p.x - q.x) < AXIS_TOL ? 'v' : null);
/** 平行に重なって走る長さ（離れ gap 未満のとき）。重ならなければ 0 */
function overlapRun(p: Vec2, q: Vec2, a: Vec2, b: Vec2, gap: number): number {
  const ax = axisOf(p, q);
  if (!ax || ax !== axisOf(a, b)) return 0;
  const off = ax === 'h' ? Math.abs((p.y + q.y) / 2 - (a.y + b.y) / 2) : Math.abs((p.x + q.x) / 2 - (a.x + b.x) / 2);
  if (off >= gap) return 0;
  const [p0, p1, a0, a1] = ax === 'h' ? [p.x, q.x, a.x, b.x] : [p.y, q.y, a.y, b.y];
  return Math.max(0, Math.min(Math.max(p0, p1), Math.max(a0, a1)) - Math.max(Math.min(p0, p1), Math.min(a0, a1)));
}
const DIR: Record<0 | 1 | 2 | 3, Vec2> = { 0: { x: 1, y: 0 }, 1: { x: 0, y: 1 }, 2: { x: -1, y: 0 }, 3: { x: 0, y: -1 } };
const dirOf = (v: Vec2): 0 | 1 | 2 | 3 => (Math.abs(v.x) >= Math.abs(v.y) ? (v.x >= 0 ? 0 : 2) : v.y >= 0 ? 1 : 3);

/**
 * eIn: 床下の入口、eOut: 基礎の外（地中で近づく点・地上で立ち上げる点）、rise: 基礎の中で立ち上げる点（基礎貫通スリーブ KSS の形）、
 * inner: 基礎の内側の面の少し先（地上で基礎を抜けるとき、HI を PB に替える所）、n: 外向き
 */
type Entry = { eIn: Vec2; eOut: Vec2; rise: Vec2; inner: Vec2; n: Vec2 };
/** 給湯器の口から止水栓までのベンリカンの長さ(mm) */
export const BENRIKAN_LEN = 300;
/** 給湯器の止水栓は GL からこれ以上（mm） */
const VALVE_ABOVE_GL = 200;
/** 床下の高さが GL よりこれだけ上なら、地上で基礎を水平に抜けて床下へ入れる（コーキング）。でなければ地中の基礎貫通スリーブ */
const CAULK_ABOVE_GL = 50;
/** 線分 a-b が平面で箱 [x0,x1]×[y0,y1] に触れるか（Liang–Barsky） */
function segHitsBox(a: Vec2, b: Vec2, x0: number, x1: number, y0: number, y1: number): boolean {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]] as const) {
    if (Math.abs(p) < 1e-9) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return t0 <= t1;
}

/** 給水の床下への入口を、給湯器の入口から横へずらす長さ(mm)（給湯器の立上りと重ねない） */
const FEED_BESIDE_HEATER = 300;

/** 器具をヘッダーへつなぐ順: comb = くし形（枝を 1 回だけ曲げる）、near = ヘッダーに近い器具から、far = 遠い器具から */
type AttachOrder = 'comb' | 'near' | 'far';
/** くし形: 通れるかを調べる刻み、曲がる高さをずらす刻みとその回数、基礎の中を進んでよい長さ(mm)、先の管を横切る 1 か所を何 mm の遠回りとみなすか */
const COMB_STEP = 50, COMB_GAP = 100, COMB_LANES = 12, COMB_FOOT = 500, COMB_OVER = 300;
/** くし形でつながらない器具 1 つを何 mm の遠回りとみなすか、ヘッダーの置き場所を探す点検口からの幅と刻み(mm) */
const COMB_LEFT = 12_000, SPOT_REACH = 1500, SPOT_STEP = 300;
/** 床下点検口があるときの引込の入口: 点検口の真横からずらす長さ(mm)、heater = 給湯器のそば（点検口が無いときと同じ） */
type FeedShift = number | 'heater';
const FEED_SHIFTS: FeedShift[] = [0, -700, 700, 'heater'];

/** 給水・給湯の横の管の曲がりの数（斜めの横の管は、床下・屋外に限り 1 本を曲がり 1 つと数える） */
export function supplyBends(doc: Doc, only?: (segId: string) => boolean): number {
  const at = new Map<string, { x: number; y: number }[]>();
  for (const s of Object.values(doc.network.segments)) {
    if ((s.system !== 'water' && s.system !== 'hotWater') || (only && !only(s.id))) continue;
    const a = doc.network.nodes[s.a].pos, b = doc.network.nodes[s.b].pos, L = dist2(a, b);
    if (L < 1 || Math.abs(a.z - b.z) > 1) continue;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    for (const [id, k] of [[s.a, 1], [s.b, -1]] as const) at.set(id, [...(at.get(id) ?? []), { x: u.x * k, y: u.y * k }]);
  }
  let n = 0;
  for (const [id, us] of at) if (us.length === 2 && !doc.network.nodes[id].fixtureId && us[0].x * us[1].x + us[0].y * us[1].y > -0.99) n++;
  return n;
}
/** 曲がり 1 つを直線何 mm の遠回りとみなすか（つなぎ方を選ぶとき） */
const BEND_AS = 1000, TIDY_BENDS = 2;
/** つなげなかった器具を先に回して引き直す回数 */
const URGENT_TRIES = 2;

/**
 * つなぐ。つなぐ順・引込の入口を変えて何通りか引き、つなげない所がいちばん少なく、その中で曲がりと長さがいちばん少ないものを採る
 * （2026-12-24 ユーザー「基本的に線をまっすぐに」）
 */
export function routeSupplies(doc: Doc, opts: { burial?: number; headers?: HeaderMode } = {}): SupplyRouteResult {
  const cost = (r: SupplyRouteResult) => {
    let len = 0;
    for (const s of Object.values(r.doc.network.segments)) if (!doc.network.segments[s.id] && (s.system === 'water' || s.system === 'hotWater')) { const a = r.doc.network.nodes[s.a].pos, b = r.doc.network.nodes[s.b].pos; len += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); }
    return (r.missed ?? 0) * 1e7 + supplyBends(r.doc) * BEND_AS + r.crossings * CROSS_COST + len;
  };
  // くし形がすっきり収まれば（つなげない所が無く、曲がりが器具 1 つにつき TIDY_BENDS 回まで）それで決まり
  const first = routeOnce(doc, opts, 'comb', 0);
  if (first.error || (!first.missed && supplyBends(first.doc) <= (first.connected.water + first.connected.hot) * TIDY_BENDS)) return first;
  let best = first, bestCost = cost(first);
  const tryOne = (order: AttachOrder, shift: FeedShift, urgent?: ReadonlySet<string>) => { const r = routeOnce(doc, opts, order, shift, urgent), c = cost(r); if (c < bestCost) { best = r; bestCost = c; } return r; };
  // つなげなかった器具は、ほかの器具の管に道をふさがれていることが多い。その器具から先に引いて、もう一度くし形で
  const urgent = new Set<string>();
  for (let r = first, k = 0; best.missed && r.missedPorts?.some((p) => !urgent.has(p)) && k < URGENT_TRIES; k++) {
    for (const p of r.missedPorts) urgent.add(p);
    r = tryOne('comb', 0, urgent);
  }
  if (best !== first && !best.missed && supplyBends(best.doc) <= (best.connected.water + best.connected.hot) * TIDY_BENDS) return best;
  tryOne('near', 0);
  // まだつなげない口が残るときだけ、順・入口を変えて引き直す
  for (const o of ['far', 'near'] as const) for (const s of best.hatchFeed ? FEED_SHIFTS : [0]) if (best.missed && !(o === 'near' && s === 0)) tryOne(o, s);
  return best;
}

function routeOnce(doc: Doc, opts: { burial?: number; headers?: HeaderMode }, attachOrder: AttachOrder, feedShift: FeedShift, urgent: ReadonlySet<string> = new Set()): SupplyRouteResult {
  const none = (error?: string): SupplyRouteResult => ({ doc, pipes: 0, headers: 0, sleeves: 0, crossings: 0, valves: 0, connected: { water: 0, hot: 0 }, notes: [], ...(error ? { error } : {}) });
  const b = doc.building;
  const base = b.floors.slice().sort((p, q) => p.elevation - q.elevation)[0];
  if (!base) return none('建物がありません');
  const meter = Object.values(doc.fixtures).find((f) => f.type === 'waterMeter');
  if (!meter) return none('水道メーターがありません。器具の「水道メーター」を外に置いてから押してください');
  const walls: Line[] = wallsOnFloor(b, base.id).map((w) => ({ a: b.corners[w.a], b: b.corners[w.b], t: w.thickness, exterior: w.kind === 'exterior' }));
  const extWalls = walls.filter((w) => w.exterior);
  if (!extWalls.length) return none('1 階の外壁がありません。建物の外壁を描いてから押してください');
  const footLines = membersOf(b).filter((m) => m.kind === 'footing' && m.floorId === base.id).map((m) => ({ a: m.a, b: m.b, t: m.width, z0: base.elevation + m.z0, z1: base.elevation + m.z1 }));
  const blockers: Line[] = [...walls, ...footLines];
  const xs = walls.flatMap((w) => [w.a.x, w.b.x]), ys = walls.flatMap((w) => [w.a.y, w.b.y]);
  const bounds = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  // 判定は方眼の点ごとに何度も呼ぶので、RES 角の升目ごとに覚えておく（道ごとに方眼がずれても使い回せる。スマホで固まらないように）
  const RES = 25, PAD = 3000;
  const gx0 = bounds.x0 - PAD, gy0 = bounds.y0 - PAD;
  const GW = Math.ceil((bounds.x1 - bounds.x0 + 2 * PAD) / RES) + 1, GH = Math.ceil((bounds.y1 - bounds.y0 + 2 * PAD) / RES) + 1;
  const memo = (f: (p: Vec2) => boolean) => {
    const cache = GW * GH <= 4_000_000 ? new Int8Array(GW * GH).fill(-1) : null;
    return (p: Vec2): boolean => {
      const i = Math.round((p.x - gx0) / RES), j = Math.round((p.y - gy0) / RES);
      if (!cache || i < 0 || j < 0 || i >= GW || j >= GH) return f(p);
      const k = j * GW + i;
      if (cache[k] < 0) cache[k] = f({ x: gx0 + i * RES, y: gy0 + j * RES }) ? 1 : 0;
      return cache[k] === 1;
    };
  };
  const inside = memo((p) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => blockers.some((k) => crosses(p, { x: p.x + dx * FAR, y: p.y + dy * FAR }, k.a, k.b))));
  const nearExt = (f: Line) => extWalls.some((w) => pointSeg({ x: (f.a.x + f.b.x) / 2, y: (f.a.y + f.b.y) / 2 }, w.a, w.b) < Math.max(w.t, f.t) / 2 + 250);
  const extFoot = footLines.filter(nearExt), inFoot = footLines.filter((f) => !nearExt(f));
  const zU = base.elevation + UNDERFLOOR_Z;
  const roomy = memo((q) => inside(q) && extWalls.every((w) => pointSeg(q, w.a, w.b) >= w.t / 2 + WALL_GAP) && extFoot.every((f) => pointSeg(q, f.a, f.b) >= f.t / 2 + WALL_GAP));
  const footAt = memo((q) => inFoot.some((f) => zU > f.z0 && zU < f.z1 && pointSeg(q, f.a, f.b) < f.t / 2 + PIPE_GAP));
  const gl = groundZ(b, doc.site);
  const burialZ0 = gl - (opts.burial ?? 300);
  // 床下へは、地上で外周の基礎を水平に抜けて入れる（コーキング。ユーザーの施工 2026-11-13）。床下の高さが地面から出ないときだけ地中の KSS
  const caulk = zU > gl + CAULK_ABOVE_GL;
  // 基礎貫通スリーブ（前澤 KSS）: 床下の口は土間。外の口（土間 − H）が埋設の深さより深くなる一番浅い品番に、地中の管の深さを合わせる
  const slabZ = b.foundation?.slabTop !== undefined ? base.elevation + b.foundation.slabTop : undefined;
  const kssH = !caulk && slabZ !== undefined && extFoot.length ? KSS_HEIGHTS.find((H) => slabZ - H <= burialZ0) : undefined;
  const burialZ = kssH !== undefined ? slabZ! - kssH : burialZ0;

  let cur = doc;
  const newSegs: string[] = [];
  let pipes = 0, headers = 0, sleeves = 0, crossings = 0;
  const connected = { water: 0, hot: 0 };
  let missed = 0;
  const missedPorts: string[] = [];
  const notes: string[] = [];
  /** 止水栓を入れる口（つないだ器具の給水・給湯、給湯器の入口） */
  const valvePorts: string[] = [];
  const nodeOf = (fid: string, pid: string): PipeNode | undefined => portNodes(cur.network, fid).find((n) => n.portId === pid);
  const free = (n: PipeNode | undefined) => !!n && segmentsAt(cur.network, n.id).length === 0;
  const attrs = (system: SystemType, diameter: number): SegmentAttrs => ({ system, diameter });
  const at = (p: Vec2, z = zU): Vec3 => ({ x: p.x, y: p.y, z });
  const path = (pts: Vec3[], a: SegmentAttrs, start?: string, end?: string): string[] => {
    const r = addPolyline(cur.network, pts, a, { ...(start ? { startNodeId: start } : {}), ...(end ? { endNodeId: end } : {}) });
    cur = { ...cur, network: r.net };
    newSegs.push(...r.segmentIds);
    return r.nodeIds;
  };

  // --- 手で置いたヘッダー: 1 階の床の上に置いたまま（まだ配管なし）のものは、同じ場所の床下へ下ろして使う ---
  // （置いた場所を優先する。これをしないと床下のヘッダーが無いとみなされ、別の所にヘッダーを置いていた）
  const lowered: Fixture[] = [];
  for (const f of Object.values(cur.fixtures)) {
    if (!isHeader(f.type) || f.floorId !== base.id || (f.params?.mountZ ?? 0) < 0) continue;
    const label = FIXTURE_CATALOG[f.type].label;
    if (portNodes(cur.network, f.id).some((n) => segmentsAt(cur.network, n.id).length > 0)) { notes.push(`1 階の床の上の${label}は配管がつないであるため、そのままにしました（床下で使うときは、選んで「床下」を押してください）`); continue; }
    const next = moveFixture(cur, f.id, f, undefined, { mountZ: HEADER_MOUNT });
    if (next === cur) { notes.push(`1 階の床の上の${label}を床下へ下ろせませんでした（選んで「床下」を押してください）`); continue; }
    cur = next;
    lowered.push(f);
  }

  // --- ヘッダー: 床下のヘッダーの形（回してあっても）と、出口・入口へ入る向き ---
  const headerFixtures = () => Object.values(cur.fixtures).filter((f) => (f.type === 'waterHeader' || f.type === 'hotWaterHeader') && f.floorId === base.id && (f.params?.mountZ ?? 0) < 0);
  /** ヘッダーの形（回した向き・大きさ）。方眼の点ごとに計算し直さないよう、先に作っておく */
  type Rect = { cx: number; cy: number; ux: Vec2; uy: Vec2; hl: number; hd: number };
  const headerRects = (): Rect[] => headerFixtures().map((f) => {
    const [c0, c1, , c3] = fixtureCorners(f);
    const L = dist2(c0, c1), D = dist2(c0, c3);
    return { cx: f.x, cy: f.y, ux: { x: (c1.x - c0.x) / L, y: (c1.y - c0.y) / L }, uy: { x: (c3.x - c0.x) / D, y: (c3.y - c0.y) / D }, hl: L / 2 + HEADER_CLEAR_LONG, hd: D / 2 + HEADER_CLEAR_WIDE };
  });
  /** 点が、ヘッダーとその周りの空けておく幅の中にある */
  const inHeader = (q: Vec2, rs = headerRects()) => rs.some((r) => {
    const dx = q.x - r.cx, dy = q.y - r.cy;
    return Math.abs(dx * r.ux.x + dy * r.ux.y) <= r.hl && Math.abs(dx * r.uy.x + dy * r.uy.y) <= r.hd;
  });
  /** ヘッダーの出口へ入れる向き（ヘッダーの長さの方向に直角） */
  const outletDirs = (f: Fixture): (0 | 1 | 2 | 3)[] => {
    const [c0, c1] = fixtureCorners(f);
    return Math.abs(c1.x - c0.x) >= Math.abs(c1.y - c0.y) ? [1, 3] : [0, 2];
  };
  /** ヘッダーの入口へ入る向き（入口の外からヘッダーの中心へ） */
  const inletDir = (f: Fixture, inNode: PipeNode): 0 | 1 | 2 | 3 => dirOf({ x: f.x - inNode.pos.x, y: f.y - inNode.pos.y });

  // --- 外周の入口 ---
  /** これまでに使った貫通（同じ所で 2 本を通さない） */
  const usedSleeves: Vec2[] = [];
  /** 外の点 p に近い外壁の入口（壁へ直角に下ろした足。壁の端から CORNER 以上、使った貫通から SLEEVE_APART 以上） */
  const entryFor = (p: Vec2): Entry | null => {
    let best: (Entry & { cost: number }) | null = null;
    for (const w of extWalls) {
      const L = dist2(w.a, w.b);
      if (L < 2 * CORNER + 1) continue;
      const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
      if (Math.abs(u.x) > 1e-6 && Math.abs(u.y) > 1e-6) continue; // 床下は縦横に配管する
      const s0 = (p.x - w.a.x) * u.x + (p.y - w.a.y) * u.y;
      for (const shift of [0, 200, -200, 400, -400, 600, -600]) {
        const s = Math.max(CORNER, Math.min(L - CORNER, s0 + shift));
        const foot = { x: w.a.x + u.x * s, y: w.a.y + u.y * s };
        if (usedSleeves.some((f) => dist2(f, foot) < SLEEVE_APART)) continue;
        const nn = [{ x: -u.y, y: u.x }, { x: u.y, y: -u.x }].find((c) => !inside({ x: foot.x + c.x * (w.t / 2 + 200), y: foot.y + c.y * (w.t / 2 + 200) }));
        if (!nn) continue;
        const face = Math.max(w.t, ...extFoot.filter((f) => pointSeg(foot, f.a, f.b) < f.t / 2 + 50).map((f) => f.t)) / 2;
        const eIn = { x: Math.round(foot.x - nn.x * (w.t / 2 + INSET)), y: Math.round(foot.y - nn.y * (w.t / 2 + INSET)) };
        const eOut = { x: Math.round(foot.x + nn.x * (face + OUT_GAP)), y: Math.round(foot.y + nn.y * (face + OUT_GAP)) };
        const rise = { x: Math.round(foot.x - nn.x * (face + KSS_IN)), y: Math.round(foot.y - nn.y * (face + KSS_IN)) };
        const dIn = Math.min(face + 100, w.t / 2 + INSET - 25);
        const inner = { x: Math.round(foot.x - nn.x * dIn), y: Math.round(foot.y - nn.y * dIn) };
        if (!roomy(eIn) || footAt(eIn) || inHeader(eIn)) continue;
        // 外から入口へ: 壁と平行に進んでから直角に（途中で別の外壁を横切る道は採らない）
        const k = (p.x - eOut.x) * nn.x + (p.y - eOut.y) * nn.y;
        const corner = { x: eOut.x + nn.x * k, y: eOut.y + nn.y * k };
        if (extWalls.some((x) => x !== w && (crosses(p, corner, x.a, x.b) || crosses(corner, eOut, x.a, x.b)))) continue;
        const cost = Math.abs(p.x - eOut.x) + Math.abs(p.y - eOut.y);
        if (!best || cost < best.cost) best = { eIn, eOut, rise, inner, n: nn, cost };
        break;
      }
    }
    if (best) usedSleeves.push({ x: (best.eIn.x + best.eOut.x) / 2, y: (best.eIn.y + best.eOut.y) / 2 });
    return best;
  };
  const cornerOf = (p: Vec2, e: Entry): Vec2 => {
    const k = (p.x - e.eOut.x) * e.n.x + (p.y - e.eOut.y) * e.n.y;
    return { x: e.eOut.x + e.n.x * k, y: e.eOut.y + e.n.y * k };
  };

  /**
   * 床下の点 from から to へ。dirs: 終点へ入る向き（ヘッダーの出口は長さの方向に直角）。
   * 先に引いた給水・給湯の床下の管とは平行に重ねない。見つからなければ null
   */
  const routeUnder = (from: Vec2, to: Vec2, dirs: (0 | 1 | 2 | 3)[] = [0, 1, 2, 3]): Vec2[] | null => {
    if (dist2(from, to) < 1) return [from, to];
    return routeGoals(from, dirs.map((dir, tag) => ({ a: to, b: to, dir, tag })))?.points ?? null;
  };
  let obs: { of: Doc['network']['segments']; busyNear: (p: Vec2, q: Vec2) => boolean; drains: ReturnType<typeof drainPipes> } | null = null;
  /** 床下で先に引いた給水・給湯の管と平行に重なるか（busyNear）と、床下の高さの近くを通る排水の管 */
  const obstacles = () => {
    if (obs?.of === cur.network.segments) return obs;
    // 先の管を向き・位置で分けておき、近い所だけ調べる（毎回すべてを見ない）
    const hb = new Map<number, [Vec2, Vec2][]>(), vb = new Map<number, [Vec2, Vec2][]>();
    const B = 50;
    for (const s of Object.values(cur.network.segments)) {
      if (s.system !== 'water' && s.system !== 'hotWater') continue;
      const a = cur.network.nodes[s.a].pos, c = cur.network.nodes[s.b].pos;
      if (Math.abs(a.z - zU) > 1 || Math.abs(c.z - zU) > 1) continue;
      const ax = axisOf(a, c);
      if (!ax) continue;
      const key = Math.round((ax === 'h' ? (a.y + c.y) / 2 : (a.x + c.x) / 2) / B);
      const m = ax === 'h' ? hb : vb;
      (m.get(key) ?? m.set(key, []).get(key)!).push([a, c]);
    }
    const busyNear = (p: Vec2, q: Vec2): boolean => {
      const ax = axisOf(p, q);
      if (!ax) return false;
      const m = ax === 'h' ? hb : vb, c = ax === 'h' ? (p.y + q.y) / 2 : (p.x + q.x) / 2;
      for (let k = Math.floor((c - BUSY_GAP) / B); k <= Math.ceil((c + BUSY_GAP) / B); k++) for (const [a, d] of m.get(k) ?? []) if (overlapRun(p, q, a, d, BUSY_GAP) > 10) return true;
      return false;
    };
    // 器具から床下へ下りてくる排水・通気の立て管や、床下の高さに近い排水の横の管はよける（ぶつけない）
    // 床下の高さ（zU）の近くを通る管だけ（毎回すべてを調べない）
    const drains = drainPipes().filter((d) => Math.max(d.a.z, d.b.z) + PARALLEL_Z >= zU && Math.min(d.a.z, d.b.z) - PARALLEL_Z <= zU);
    return (obs = { of: cur.network.segments, busyNear, drains });
  };
  /** 床下の高さで先に引いた給水・給湯の横の管 */
  const laidFlat = () => Object.values(cur.network.segments).filter((sg) => sg.system === 'water' || sg.system === 'hotWater')
    .map((sg) => [cur.network.nodes[sg.a].pos, cur.network.nodes[sg.b].pos] as const).filter(([a, c]) => Math.abs(a.z - zU) < 1 && Math.abs(c.z - zU) < 1);
  /**
   * 床下を p から q へまっすぐ通れるか調べる関数を作る（通れれば内部の立上りの貫通の数、だめなら null）。
   * ends: 管の端（口・ヘッダーの出口）。そのすぐそばは、壁ぎわ・ヘッダーのそばでもよい。own: つなぐ口のノード id（ほかの口の真上は通らない）。
   * planned: これから引く管（平行に重ねない）
   */
  const straightLeg = (planned: [Vec2, Vec2][] = []) => {
    const { busyNear, drains } = obstacles();
    const hs = headerRects(), ports = supplyPorts();
    return (p: Vec2, q: Vec2, ends: Vec2[], own?: string): number | null => {
      const nearEnd = (c: Vec2) => ends.some((e) => dist2(c, e) < 2 * ROUTE_STEP);
      const L = dist2(p, q);
      if (L < 1) return 0;
      if (busyNear(p, q) || planned.some(([a, c]) => overlapRun(p, q, a, c, BUSY_GAP) > 10) || ports.some((n) => n.id !== own && pointSeg(n.pos, p, q) < BUSY_GAP)) return null;
      const n = Math.ceil(L / COMB_STEP);
      let foot = 0, run = 0, from: Vec2 | null = null, to: Vec2 | null = null;
      for (let i = 0; i <= n; i++) {
        const c = { x: p.x + ((q.x - p.x) * i) / n, y: p.y + ((q.y - p.y) * i) / n };
        if (!nearEnd(c)) {
          if (!roomy(c) || inHeader(c, hs)) return null;
          from ??= c;
          to = c;
        }
        if (footAt(c)) { if (++run === 1) foot++; if (run * COMB_STEP > COMB_FOOT) return null; } else run = 0;
      }
      if (from && to && drains.length && hitsDrain(drains, at(from), at(to), 20)) return null;
      return foot;
    };
  };
  /** 床下の点 from から、いくつかの終点（点・線）の一番近いものへ。先の管とは平行に重ねない */
  const routeGoals = (from: Vec2, goals: RouteGoal[]): RouteResult | null => {
    const { busyNear, drains } = obstacles();
    const nearGoal = (q: Vec2) => goals.some((g) => dist2(q, g.a) < RISER_FREE || dist2(q, g.b) < RISER_FREE);
    const edgeOk = (side: boolean) => (q: Vec2, r: Vec2) => !busyNear(q, r) && (!drains.length || !hitsDrain(drains, at(q), at(r), 20, side) || nearStart(q) || nearGoal(q) || nearGoal(r));
    const hs = headerRects();
    const nearStart = (q: Vec2) => dist2(q, from) < 2 * ROUTE_STEP;
    const find = (side: boolean) => findFloorRoute({ start: from, allowed: (q) => nearStart(q) || (roomy(q) && !inHeader(q, hs)), footing: footAt, edgeOk: edgeOk(side), goals, bounds });
    // 道が無いときだけ、高さの違う排水の管のすぐ横に並ぶ道も使う（つなげないまま残さない。ぶつかる道は使わない）
    const r = find(true) ?? (drains.length ? find(false) : null);
    if (!r) return null;
    // 方眼に合わせた最後の 1 本も含めて、重ならないことを確かめ直す
    for (let i = 0; i + 1 < r.points.length; i++) if (busyNear(r.points[i], r.points[i + 1])) return null;
    crossings += r.crossings;
    return r;
  };

  /** 床下の点 fromId から口 toId へ（終点が床下でなければ、真下まで来てから立ち上げ・立ち下げ） */
  const connect = (fromId: string, toId: string, a: SegmentAttrs, dirs?: (0 | 1 | 2 | 3)[]): boolean => {
    const p = cur.network.nodes[fromId].pos, q = cur.network.nodes[toId].pos;
    const pts = routeUnder(p, q, dirs);
    if (!pts) return false;
    const v = pts.map((x) => at(x));
    if (Math.abs(q.z - zU) > 0.5) v.push(q);
    path(v, a, fromId, toId);
    pipes++;
    return true;
  };

  /** いまの状態から f を試し、値だけもらって元に戻す（f が変えるのは cur と headers だけ） */
  const trial = <T,>(f: () => T): T => {
    const keep = { cur, headers }, r = f();
    ({ cur, headers } = keep);
    return r;
  };
  /** ヘッダー id に list をくし形でつないだときの費用（つながらないものは COMB_LEFT ずつ。limit を超えたら Infinity） */
  const combScore = (id: string, list: Tgt[], limit: number): number => {
    const f = cur.fixtures[id];
    const outs = portNodes(cur.network, id).filter((n) => n.portId?.startsWith('out') && free(n)).map((node) => ({ node, dirs: outletDirs(f), header: id }));
    return comb(list, outs, limit)?.cost ?? Infinity;
  };
  /** 引込の点 p から、向き turn を入口にしたヘッダーの入口 q まで、直角 1 回までで行けるときの費用。行けなければ null */
  const feedCost = (p: Vec2, q: Vec2, u: Vec2): number | null => {
    const straight = straightLeg(), leg = (a: Vec2, b: Vec2) => straight(a, b, [p, q]);
    const across = Math.abs((q.x - p.x) * -u.y + (q.y - p.y) * u.x);
    if (across < 1) { const n = leg(p, q); return n === null ? null : dist2(p, q) + n * CROSS_COST; }
    if ((p.x - q.x) * u.x + (p.y - q.y) * u.y < ROUTE_STEP) return null; // 入口の前へ回り込む
    const c = Math.abs(u.x) > 0.5 ? { x: p.x, y: q.y } : { x: q.x, y: p.y };
    const n = leg(p, c), m = n === null ? null : leg(c, q);
    return n === null || m === null ? null : dist2(p, c) + dist2(c, q) + BEND_AS + (n + m) * CROSS_COST;
  };

  /** ヘッダーを置く: 入口を引込の側（toFeed）へ向ける。まず引込の点とまっすぐ一直線になる所、だめなら near から inward へ HEADER_IN、少しずつ内へ・長さの方向へずらす。置いたヘッダーの id */
  const placeHeader = (type: 'waterHeader' | 'hotWaterHeader', near: Vec2, inwards: Vec2[], feed: FeedFrom | null, skip: Vec2[] = [], spot: Spot | null = null): string | null => {
    const hw = FIXTURE_CATALOG[type].size.w / 2;
    const rs = headerRects();
    // 先に引いた給水・給湯の床下の管（ヘッダーの高さの近く）。その上にヘッダーを置かない
    // （2026-11-18 実物: 給水ヘッダーへ入る給水の管の上に給湯ヘッダーを置き、給湯ヘッダーの入口へ入れなかった）
    const laid = Object.values(cur.network.segments).filter((sg) => sg.system === 'water' || sg.system === 'hotWater')
      .map((sg) => [cur.network.nodes[sg.a].pos, cur.network.nodes[sg.b].pos] as const)
      .filter(([a, b]) => Math.min(a.z, b.z) <= zU + 100 && Math.max(a.z, b.z) >= base.elevation + HEADER_MOUNT - 100); // HEADER_MOUNT は床からの高さ
    /** 箱 [x0,x1]×[y0,y1] を平面で横切る管があるか */
    const pipeIn = (p: Vec2, q: Vec2) => laid.some(([a, b]) => segHitsBox(a, b, Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)));
    /** 中心 p・入口の向き u のヘッダーを置いてみる。l は長さの方向（入口の側が +）、w は直角の方向 */
    const tryAt = (p: Vec2, u: Vec2, wide: boolean): string | null => {
      if (skip.some((q) => dist2(p, q) < 1)) return null;
      const q = (l: number, w: number): Vec2 => ({ x: p.x + u.x * l - u.y * w, y: p.y + u.y * l + u.x * w });
      const pts = [-hw - HEADER_CLEAR_LONG, 0, hw + HEADER_CLEAR_LONG].flatMap((l) => [-HEADER_CLEAR_WIDE, 0, HEADER_CLEAR_WIDE].map((w) => q(l, w)));
      // 入口の前（長さの方向に 2 目）も空いていること
      pts.push(q(hw + 2 * ROUTE_STEP, 0));
      if (!pts.every((v) => roomy(v) && !footAt(v) && !inHeader(v, rs))) return null;
      // 出口の側（長さの方向に直角の両側）が HEADER_ROOM だけ空いているか。壁ぎわに置くと、出口へ入る道が片側しかなく、管が足りなくなる
      if (wide) for (const l of [-hw, 0, hw]) for (const side of [-1, 1]) for (let d = ROUTE_STEP; d <= HEADER_ROOM; d += ROUTE_STEP) if (!roomy(q(l, side * d))) return null;
      // ヘッダーとその周り・入口の前を、先の管が通っていないこと
      if (pipeIn(q(hw + 2 * ROUTE_STEP, HEADER_CLEAR_WIDE), q(-hw - HEADER_CLEAR_LONG, -HEADER_CLEAR_WIDE))) return null;
      const r = placeFixture(cur, base.id, type, p, INLET_ROTATION[dirOf(u)], { mountZ: HEADER_MOUNT });
      if (!r.fixtureId) return null;
      cur = r.doc;
      headers++;
      return r.fixtureId;
    };
    if (spot) { const id = tryAt(spot.p, spot.u, false); if (id) return id; }
    // 引込の点から入口まで曲がらずに入る所（2026-12-24 ユーザー「基本的に線をまっすぐに。曲がるとその分の長さを足さなければいけない」）
    if (feed) {
      const u = feed.n, k = (near.x - feed.p.x) * u.x + (near.y - feed.p.y) * u.y;
      for (const wide of [true, false]) for (const off of STRAIGHT_OFFS) {
        const d = k + off;
        if (d > -(hw + HEADER_IN / 2)) continue; // 引込の点より中へ
        const p = { x: Math.round(feed.p.x + u.x * d), y: Math.round(feed.p.y + u.y * d) };
        if (dist2(p, near) > HEADER_REACH) continue;
        const id = tryAt(p, u, wide);
        if (id) return id;
      }
    }
    const u = feed ? feed.turn ?? feed.n : { x: -1, y: 0 };
    // 点検口の周りに置くときは、まず両側の空いている所を探し、無ければこれまでどおり
    for (const wide of hatch ? [true, false] : [false]) for (const inward of inwards) for (let step = 0; step < (wide ? 4 : 8); step++) for (const sx of [0, 1, -1, 2, -2]) {
      const d = HEADER_IN + step * 300;
      // 並べるときは長さの方向に HEADER_ROW_GAP 空ける（入口へまっすぐ入れるように）
      const row = sx * (2 * hw + HEADER_ROW_GAP);
      const id = tryAt({ x: Math.round(near.x + inward.x * d + Math.abs(u.x) * row), y: Math.round(near.y + inward.y * d + Math.abs(u.y) * row) }, u, wide);
      if (id) return id;
    }
    return null;
  };
  /**
   * ヘッダーを置く所を、枝と引込の曲がり・長さの合計がいちばん少なくなるように選ぶ。near の周り SPOT_REACH を探す。
   * feeds(p): 中心 p のヘッダーへの引込の来かた（床下の入口の点と、入口の向き）。見つからなければ null
   */
  const bestSpot = (type: 'waterHeader' | 'hotWaterHeader', near: Vec2, list: Tgt[], feeds: (p: Vec2) => { p: Vec2; from: Vec2; u: Vec2 }[]): Spot | null => {
    const hw = FIXTURE_CATALOG[type].size.w / 2;
    const ends = list.map((t) => cur.network.nodes[t.end].pos);
    const n = Math.round(SPOT_REACH / SPOT_STEP);
    const cands: (Spot & { from: Vec2; low: number })[] = [], seen = new Set<string>();
    for (let i = -n; i <= n; i++) for (let j = -n * 3; j <= n * 3; j++) for (const flip of [false, true]) {
      // 入口の向きに沿って粗く、横へは細かく
      const o = flip ? { x: (j * SPOT_STEP) / 3, y: i * SPOT_STEP } : { x: i * SPOT_STEP, y: (j * SPOT_STEP) / 3 };
      if (Math.hypot(o.x, o.y) > SPOT_REACH) continue;
      for (const f of feeds({ x: near.x + o.x, y: near.y + o.y })) {
        if (Math.abs(f.u.x) > 0.5 === flip) continue;
        const key = `${Math.round(f.p.x)},${Math.round(f.p.y)},${f.u.x},${f.u.y}`;
        if (seen.has(key) || dist2(f.p, near) > SPOT_REACH || !roomy(f.p)) continue;
        seen.add(key);
        // どうつないでもこれより短くはならない長さ
        const across = (q: Vec2) => Math.max(0, Math.abs(q.x - f.p.x) - (flip ? 0 : hw)) + Math.max(0, Math.abs(q.y - f.p.y) - (flip ? hw : 0));
        cands.push({ p: f.p, u: f.u, from: f.from, low: across(f.from) + dist2(f.p, near) + ends.reduce((x, q) => x + across(q), 0) });
      }
    }
    cands.sort((p, q) => p.low - q.low);
    let best: (Spot & { cost: number }) | null = null;
    for (const f of cands) {
      if (best && f.low >= best.cost) break;
      const feed = feedCost(f.from, { x: f.p.x + f.u.x * hw, y: f.p.y + f.u.y * hw }, f.u);
      if (feed === null) continue;
      const cost = trial(() => {
        const id = placeHeader(type, f.p, [], null, [], { p: f.p, u: f.u });
        const base = feed + dist2(f.p, near);
        return id ? base + combScore(id, list, (best?.cost ?? Infinity) - base) : Infinity;
      });
      if (cost < (best?.cost ?? Infinity)) best = { p: f.p, u: f.u, cost };
    }
    return best;
  };
  type Outlet = { node: PipeNode; dirs: (0 | 1 | 2 | 3)[]; header: string };
  /** 床下のヘッダーの空いている出口（足りなければヘッダーを足し、feed で入口へつなぐ） */
  const headerOutlets = (type: 'waterHeader' | 'hotWaterHeader', need: number, near: Vec2, inwards: Vec2[], feed: (inNode: PipeNode, f: Fixture) => boolean, from: FeedFrom | null, spot: Spot | null = null): Outlet[] => {
    const outs: Outlet[] = [];
    const collect = (f: Fixture) => portNodes(cur.network, f.id).filter((n) => n.portId?.startsWith('out') && free(n)).forEach((n) => outs.push({ node: n, dirs: outletDirs(f), header: f.id }));
    const label = FIXTURE_CATALOG[type].label;
    for (const f of headerFixtures().filter((x) => x.type === type)) {
      const inNode = nodeOf(f.id, 'in');
      if (free(inNode) && !feed(inNode!, f)) notes.push(`${label}の入口へ配管をつなげませんでした（手でつないでください）`);
      collect(f);
    }
    while (outs.length < need) {
      // 入口へつなげない所（排水の管と同じ線の上など）は避け、次の所へ置き直す。どこもだめなら最初の所に置いて知らせる
      const skip: Vec2[] = [];
      let id: string | null = null, fed = false;
      for (let i = 0; i < HEADER_TRIES && !fed; i++) {
        const next = placeHeader(type, near, inwards, from, skip, spot);
        if (!next) break;
        id = next;
        const f = cur.fixtures[id];
        fed = feed(nodeOf(id, 'in')!, f);
        if (fed) break;
        skip.push({ x: f.x, y: f.y });
        cur = deleteFixture(cur, id);
        headers--;
        id = null;
      }
      if (!fed) {
        id = placeHeader(type, near, inwards, from, [], spot);
        if (id) { missed++; notes.push(`${label}の入口へ配管をつなげませんでした（手でつないでください）`); }
      }
      if (!id) { notes.push(`${label}を置ける場所が床下に見つかりませんでした`); break; }
      collect(cur.fixtures[id]);
    }
    return outs;
  };

  // --- 器具の給水・給湯口（1 階の建物の中。上の階の器具は 1 階の床下まで）。空いている口は真下へ下ろし、下ろしてある立て管はその下の端を使う ---
  type PortState = { kind: 'free' } | { kind: 'riser'; end: PipeNode } | { kind: 'used' };
  const portState = (n: PipeNode): PortState => {
    const segs = segmentsAt(cur.network, n.id);
    if (!segs.length) return { kind: 'free' };
    // 下ろしてある立て管（まっすぐ、または上の階の器具の「下・横・下」）の下の端が床下にあれば、その端からつなぐ
    const d = droppedEnd(cur.network, n.id);
    const under = !!d && d.end.pos.z < base.elevation && d.end.pos.z > base.elevation - 1000;
    return d && under ? { kind: 'riser', end: d.end } : { kind: 'used' };
  };
  /** 床下の高さの端（下ろしてある立て管の深さが違えば、床下の高さまで足す） */
  const underEnd = (n: PipeNode, st: PortState, system: SystemType, dia: number): PipeNode | null => {
    if (st.kind === 'used') return null;
    if (st.kind === 'free') {
      const r = addRiser(cur.network, n.id, zU, attrs(system, dia));
      if (!r) return null;
      cur = { ...cur, network: r.net };
      newSegs.push(r.segmentId);
      return cur.network.nodes[r.nodeId];
    }
    if (Math.abs(st.end.pos.z - zU) < 1) return st.end;
    const ids = path([st.end.pos, at(st.end.pos)], attrs(system, dia), st.end.id);
    return cur.network.nodes[ids.at(-1)!];
  };
  type Target = { end: PipeNode; fixtureId: string; port: string };
  const targets: Record<'water' | 'hotWater', Target[]> = { water: [], hotWater: [] };
  function supplyPorts() { return [...targets.water, ...targets.hotWater].map((t) => t.end); }
  let outdoor = 0, indoorSeen = 0;
  /** 立水栓（床下に入れず、地中で外の給水管に分岐する） */
  const faucets: Fixture[] = [];
  for (const f of Object.values(cur.fixtures)) {
    // 立水栓は床下に入れない（下の「外回り」で地中の HI へ）。床下の立て管の深さで「つないである」と決めない
    // （床が地面から高い家では、真下に落とした管の下の端が床から 1m より深くなるため、ここで外すとつながらなかった）
    // 上の階（バルコニー）の水栓は、ほかの上の階の器具と同じく、建物の中へ引き込んだ立て管から床下のヘッダーでつなぐ
    const upperFloor = f.floorId !== base.id;
    // （まだ立て管を下ろしていない上の階の水栓は今まで通り地中の給水管から。「給水・給湯をつなぐ」だけを押したとき）
    // 1 階でも壁で囲まれた所（屋根付きのデッキなど）の水栓は、外の給水管からは建物に囲まれて届かないので、床下のヘッダーから（2026-12-23 受理された実物: デッキの散水栓は PB13 でヘッダーから）
    const deck = f.type === 'outdoorFaucet' && !upperFloor && enclosed(b, base.id, f) && inside(f);
    if (f.type === 'outdoorFaucet' && !deck && (!upperFloor || !portNodes(cur.network, f.id).some((n) => droppedEnd(cur.network, n.id)))) { faucets.push(f); continue; }
    if (!SUPPLY_TYPES.has(f.type) && f.type !== 'outdoorFaucet') continue;
    const ports = portNodes(cur.network, f.id).filter((n) => { const sys = FIXTURE_CATALOG[f.type].ports.find((p) => p.id === n.portId)?.system; return sys === 'water' || sys === 'hotWater'; });
    const states = ports.map((n) => ({ n, st: portState(n) }));
    // 上の階の器具は、1 階の外側に張り出していても、立て管の下の端が建物の中ならつなぐ
    const riserIn = upperFloor && states.some((x) => x.st.kind === 'riser' && inside(x.st.end.pos));
    if (states.every((x) => x.st.kind === 'used')) { if (inside(f) || riserIn) indoorSeen++; continue; }
    if (!inside(f) && !riserIn) { outdoor++; continue; }
    indoorSeen++;
    // 2 階より上の器具も、1 階の床下まで下ろした立て管（無ければここで下ろす）の下の端からつなぐ（2026-11-29 実物: 2 階のトイレがつながっていなかった）
    for (const { n, st } of states) {
      // 上の階の浴槽のお湯は、シャワーの管から分ける（joinUpperTubs）
      if (upperFloor && st.kind === 'free' && n.portId === 'hot' && bathMixer(cur, f)) continue;
      const def = FIXTURE_CATALOG[f.type].ports.find((p) => p.id === n.portId)!;
      const end = underEnd(n, st, def.system, def.diameter);
      if (end) targets[def.system as 'water' | 'hotWater'].push({ end, fixtureId: f.id, port: n.id });
    }
  }
  if (!indoorSeen && (outdoor || faucets.length) && !Object.values(doc.fixtures).some((f) => f.type !== 'outdoorFaucet' && SUPPLY_TYPES.has(f.type) && inside(f))) {
    return none('建物の中に給水・給湯の器具が見つかりません（外壁が 1 周つながっていない、器具が建物の外にある、など）');
  }
  if (outdoor) notes.push(`建物の外の器具 ${outdoor} 個はつないでいません（引込の管から分けてください）`);

  // --- 給湯器 ---
  const heater = Object.values(cur.fixtures).find((f) => f.type === 'waterHeater');
  const heaterIn = heater ? nodeOf(heater.id, 'in') : undefined;
  const heaterOut = heater ? nodeOf(heater.id, 'out') : undefined;
  const heaterInside = !!heater && inside(heater);
  /** 外の給湯器へは、地中の HI から立ち上げてベンリカンでつなぎ、お湯は PB で床下へ戻す（地上で基礎を抜けられるとき） */
  const heaterOutdoor = caulk && !!heater && !heaterInside && !!heaterIn && !!heaterOut;

  /** 1 階の床下点検口（建物の中にあるもの）。あればヘッダーをその周りに置く。2 つ以上あれば、つなぐ口までの距離の合計がいちばん短い所 */
  const supplyEnds = [...targets.water, ...targets.hotWater].map((t) => t.end.pos);
  const reach = (p: Vec2) => supplyEnds.reduce((s, q) => s + dist2(p, q), 0);
  const hatches = hatchesOn(cur, base.id).filter((p) => inside(p)).sort((p, q) => reach(p) - reach(q));
  const hatch: Vec2 | undefined = hatches[0];

  // --- 引込（メーター → 地中の HI → 床下の入口）。外に給湯器があればその近く（床下点検口があれば、そこへ行く途中の点検口の真横）、無ければメーターの近くの外壁から入れる ---
  // 先に入口を決める（給湯器の貫通と同じ所にしない）
  const meterOut = nodeOf(meter.id, 'out')!;
  const feedAt = (h?: Vec2, shift: FeedShift = 0): Vec2 => {
    if (!heaterOutdoor) return meterOut.pos;
    const d = { x: heaterIn!.pos.x - heaterOut!.pos.x, y: heaterIn!.pos.y - heaterOut!.pos.y }, L = Math.hypot(d.x, d.y) || 1;
    const beside = { x: heaterIn!.pos.x + (d.x / L) * FEED_BESIDE_HEATER, y: heaterIn!.pos.y + (d.y / L) * FEED_BESIDE_HEATER };
    if (!h || shift === 'heater') return beside;
    // 外回りの HI は、メーターから給湯器のある外壁に沿って通る。その途中で点検口（ヘッダー）の真横になる所
    // （2026-12-23 受理された実物。給湯器のそばまで行ってから床下を戻るより管が短い）
    const w = extWalls.slice().sort((p, q) => pointSeg(beside, p.a, p.b) - pointSeg(beside, q.a, q.b))[0];
    const vertical = Math.abs(w.a.x - w.b.x) < 1;
    if (!vertical && Math.abs(w.a.y - w.b.y) >= 1) return beside;
    const k = vertical ? 'y' : 'x';
    const v = Math.max(Math.min(meterOut.pos[k], beside[k]), Math.min(Math.max(meterOut.pos[k], beside[k]), h[k] + shift));
    return vertical ? { x: beside.x, y: v } : { x: v, y: beside.y };
  };
  /** 入口 e の床下の点に、前に押したときに引いた引込があればそのノード */
  const feedNodeAt = (e: Entry | null) => (e ? Object.values(cur.network.nodes).find((n) => dist2(n.pos, e.eIn) < 1 && Math.abs(n.pos.z - zU) < 1 && segmentsAt(cur.network, n.id).some((s) => s.system === 'water'))?.id ?? null : null);
  let feedEntry = entryFor(feedAt(hatch, feedShift));
  /** 引込の入口の点（前に押したときに引いた引込があればそれ） */
  let feedNode: string | null = feedNodeAt(feedEntry);
  // もうメーターから引いてあるのに見つからなければ、前に押したときの入口（ほかの点検口・給湯器のそば）を探す
  if (!feedNode && !free(meterOut)) for (const [h, shift] of [...hatches.flatMap((x) => FEED_SHIFTS.map((s) => [x, s] as const)), [undefined, 'heater'] as const]) {
    const kept = usedSleeves.splice(0);
    const e = entryFor(feedAt(h, shift));
    const id = feedNodeAt(e);
    if (id) { feedEntry = e; feedNode = id; break; }
    usedSleeves.splice(0, usedSleeves.length, ...kept);
  }
  /** 屋外の地中の道（建物を避ける。壁ぎわをきれいに這わせない） */
  const yard = makeYardRouter(doc);
  const HI = (dia: number): SegmentAttrs => ({ ...attrs('water', dia), material: 'HIVP' });
  /** 続けて同じ点が並んだら 1 つにする */
  const dedupe = (pts: Vec3[]) => pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z) >= 1);
  /** 引込の床下の入口の点（無ければメーターから引く） */
  const ensureFeed = (): string | null => {
    if (!feedNode) {
      if (!free(meterOut) || !feedEntry) return null;
      if (caulk) {
        // 地中を HI で入口の外まで → 外で床下の高さまで立ち上げ → 基礎を水平に抜けて（コーキング）、そのまま HI でヘッダーの止水栓まで（受理された給水平面図「HI20×6.8」。器具への枝から PB）
        const a = at(meterOut.pos, burialZ), c = at(feedEntry.eOut, burialZ);
        // 地中の汚水の管とは重ねない（よけられなければ今までの道）
        const ds = drainPipes();
        // 入口の真横まで壁と平行に進み、直角に 1 回だけ曲がって入る（斜めに引かない）
        const cn = at(cornerOf(meterOut.pos, feedEntry), burialZ);
        const leg = (p: Vec3, q: Vec3) => { if (dist2(p, q) < 1) return true; const r = yard(p, q, { near: true, axis: true, avoid: (v, w) => hitsDrain(ds, v, w, 20) }); return !!r && r.length === 2; };
        const run = leg(a, cn) && leg(cn, c) ? [a, cn, c] : yard(a, c, { axis: true, avoid: (p, q) => hitsDrain(ds, p, q, 20) }) ?? yard(a, c, { axis: true }) ?? [a, cn, c];
        feedNode = path(dedupe([meterOut.pos, ...run, at(feedEntry.eOut), at(feedEntry.eIn)]), HI(20), meterOut.id).at(-1)!;
      } else {
        const c = cornerOf(meterOut.pos, feedEntry);
        // 地中で基礎を抜け、基礎の中で床下へ立ち上げる（基礎貫通スリーブ KSS の形。外に管を出さない）
        feedNode = path([meterOut.pos, at(meterOut.pos, burialZ), at(c, burialZ), at(feedEntry.rise, burialZ), at(feedEntry.rise), at(feedEntry.eIn)], attrs('water', 20), meterOut.id).at(-1)!;
      }
      sleeves++;
      pipes++;
    }
    return feedNode;
  };
  /**
   * 地中の点 from から、一番近い外の地中の給水管へ分岐（チーズ）でつなぐ（建物を避けた道）。
   * fromId が無ければ from に新しい点を作る。分岐の始まりの点の id（つなげなければ null。何も作らない）
   */
  /** 排水・汚水・通気の管（給水・給湯の道でよける） */
  const drainPipes = () => Object.values(cur.network.segments).filter((s) => s.system === 'drain' || s.system === 'sewage' || s.system === 'vent')
    .map((s) => ({ a: cur.network.nodes[s.a].pos, b: cur.network.nodes[s.b].pos, r: outerDiameter(s.diameter) / 2 }));
  /** 給水の区間 p → q（口径 dia）が、排水の管に近すぎる（外径どうしの離れが DRAIN_CLEAR 未満）。side: 高さが違っても横に並んで走るのも避ける */
  const hitsDrain = (ds: ReturnType<typeof drainPipes>, p: Vec3, q: Vec3, dia: number, side = true) => {
    const rw = outerDiameter(dia) / 2 + DRAIN_CLEAR;
    const lo = Math.min(p.z, q.z) - rw, hi = Math.max(p.z, q.z) + rw;
    const x0 = Math.min(p.x, q.x) - rw - PARALLEL_GAP, x1 = Math.max(p.x, q.x) + rw + PARALLEL_GAP, y0 = Math.min(p.y, q.y) - rw - PARALLEL_GAP, y1 = Math.max(p.y, q.y) + rw + PARALLEL_GAP;
    return ds.some((d) => {
      if (Math.max(d.a.x, d.b.x) + d.r < x0 || Math.min(d.a.x, d.b.x) - d.r > x1 || Math.max(d.a.y, d.b.y) + d.r < y0 || Math.min(d.a.y, d.b.y) - d.r > y1) return false;
      // 横の排水管と平面で平行に並んで走らない（排水の高さは勾配の計算であとから変わるので、高さが違っても近くに並べない）
      const flat = Math.hypot(d.a.x - d.b.x, d.a.y - d.b.y) > Math.abs(d.a.z - d.b.z);
      if (side && flat && Math.max(d.a.z, d.b.z) + PARALLEL_Z >= lo && Math.min(d.a.z, d.b.z) - PARALLEL_Z <= hi && overlapRun(p, q, d.a, d.b, d.r + rw + PARALLEL_GAP) > 10) return true;
      return Math.max(d.a.z, d.b.z) + d.r >= lo && Math.min(d.a.z, d.b.z) - d.r <= hi && closestPoints(p, q, d.a, d.b).dist < d.r + rw;
    });
  };
  /** 高さ z の横の給水管（地中で管を重ねないよう、道を探す前に 1 回だけ集める） */
  const waterAt = (z: number): [Vec3, Vec3][] => Object.values(cur.network.segments).flatMap((sg) => {
    if (sg.system !== 'water') return [];
    const a = cur.network.nodes[sg.a].pos, c = cur.network.nodes[sg.b].pos;
    return Math.abs(a.z - z) <= 1 && Math.abs(c.z - z) <= 1 ? [[a, c] as [Vec3, Vec3]] : [];
  });
  /** 区間 p → q が、先の給水管（ws）と同じ線上で重なる */
  const onWater = (ws: [Vec3, Vec3][], p: Vec3, q: Vec3): boolean => Math.abs(q.z - p.z) <= 1 && ws.some(([a, c]) => overlapRun(p, q, a, c, 1) > 10);
  const teeToMain = (from: Vec3, dia: number, fromId?: string): string | null => {
    const cands: { sid: string; p: Vec3; d: number; /** この向きへ延ばすときだけ使う */ along?: Vec2 }[] = [];
    for (const sg of Object.values(cur.network.segments)) {
      if (sg.system !== 'water' || sg.a === fromId || sg.b === fromId) continue;
      const a = cur.network.nodes[sg.a].pos, c = cur.network.nodes[sg.b].pos;
      if (Math.abs(a.z - c.z) > 1 || a.z > gl - 1 || (inside(a) && inside(c))) continue;
      const L = Math.hypot(c.x - a.x, c.y - a.y);
      const pt = (t: number) => ({ x: Math.round(a.x + (c.x - a.x) * t), y: Math.round(a.y + (c.y - a.y) * t), z: a.z });
      let t = L < 1 ? 0 : Math.max(0, Math.min(1, ((from.x - a.x) * (c.x - a.x) + (from.y - a.y) * (c.y - a.y)) / (L * L)));
      // 基礎の下を抜けて建物の中へ入る管: 分ける所は外の部分（建物から TEE_OUT 離した所。管が短ければ外の端）にずらす
      if (inside(pt(t))) {
        const step = TEE_STEP / Math.max(L, 1), outT = (dir: 1 | -1) => { for (let u = t; u >= 0 && u <= 1; u += dir * step) if (!inside(pt(u))) return u; return null; };
        const ts = ([1, -1] as const).map((dir) => {
          const u = outT(dir);
          if (u === null) return null;
          const u2 = Math.max(0, Math.min(1, u + (dir * TEE_OUT) / Math.max(L, 1)));
          return inside(pt(u2)) ? u : u2;
        }).filter((u): u is number => u !== null);
        if (!ts.length) continue;
        t = ts.sort((x, y) => dist2(pt(x), from) - dist2(pt(y), from))[0];
      }
      // 立ち上がりの真下で終わっている管の端は、その先へまっすぐ延ばせる（立ち上がりがチーズの枝になる）。延ばす向きから来る道だけに使う
      for (const [id, o] of [[sg.a, sg.b], [sg.b, sg.a]] as const) {
        const e = cur.network.nodes[id].pos, far = cur.network.nodes[o].pos, ss = segmentsAt(cur.network, id);
        if (L < 1 || inside(e) || ss.length !== 2 || cur.network.nodes[id].fixtureId || cur.network.nodes[id].kind === 'valve') continue;
        const other = ss.find((x) => x.id !== sg.id)!, q = cur.network.nodes[other.a === id ? other.b : other.a].pos;
        if (dist2(q, e) >= 1) continue; // 縦の管だけ
        cands.push({ sid: sg.id, p: { ...e }, d: dist2(e, from), along: { x: (e.x - far.x) / L, y: (e.y - far.y) / L } });
      }
      // 曲がり・分岐の点のすぐそば（TEE_END 未満）なら、まっすぐな所まで離す（その点へ斜めにつながない）
      if (L >= 2 * TEE_END) {
        const busyEnd = (id: string) => segmentsAt(cur.network, id).length >= 2;
        if (t * L < TEE_END && busyEnd(sg.a)) t = TEE_END / L;
        else if ((1 - t) * L < TEE_END && busyEnd(sg.b)) t = 1 - TEE_END / L;
      }
      const p = pt(t);
      cands.push({ sid: sg.id, p, d: dist2(p, from) });
    }
    const ds = drainPipes();
    // 近い順にいくつか道を探し、いちばん短く行ける所で分ける（一番近い所へ道が無くても、ほかの所から分ける）
    let best: (typeof cands)[number] | null = null, run: Vec3[] | null = null, runLen = Infinity;
    for (const cd of cands.sort((x, y) => x.d - y.d).slice(0, TEE_TRIES)) {
      // 立水栓・給湯器が家のすぐ横なら、同じ近さで分ける（家の角を回る遠回りで本管に重ねない）
      const ws = waterAt(cd.p.z);
      const r = cd.d < 1 ? [at(from, cd.p.z)] : yard(at(from, cd.p.z), cd.p, { near: true, avoid: (p, q) => onWater(ws, p, q) || (ds.length > 0 && hitsDrain(ds, p, q, dia)), axis: true });
      if (!r) continue;
      if (cd.along) {
        const q = r[r.length - 2], k = q ? dist2(q, cd.p) : 0;
        if (!q || k < 1 || ((q.x - cd.p.x) * cd.along.x + (q.y - cd.p.y) * cd.along.y) / k < 0.999) continue;
      }
      // 短い道。曲がりも遠回りとみなす
      const len = r.reduce((sum, q, i) => (i ? sum + Math.hypot(q.x - r[i - 1].x, q.y - r[i - 1].y) : sum), 0) + TEE_BEND * Math.max(0, r.length - 2);
      if (len < runLen) { best = cd; run = r; runLen = len; }
    }
    if (!best || !run) return null;
    const sg = cur.network.segments[best.sid];
    let endId = [sg.a, sg.b].find((n) => dist2(cur.network.nodes[n].pos, best!.p) < 1 && Math.abs(cur.network.nodes[n].pos.z - best!.p.z) < 1);
    if (!endId) {
      const sp = splitSegment(cur.network, best.sid, best.p);
      cur = { ...cur, network: sp.net };
      newSegs.push(...sp.segmentIds);
      endId = sp.nodeId;
    }
    const pts = dedupe([from, ...run]);
    if (pts.length < 2) return fromId ?? endId;
    pipes++;
    return path(pts, HI(dia), fromId, endId)[0];
  };
  let valves = 0;
  const markValve = (id: string) => {
    const n = cur.network.nodes[id];
    cur = { ...cur, network: { ...cur.network, nodes: { ...cur.network.nodes, [id]: { ...n, kind: 'valve', fixedKind: true } } } };
    valves++;
  };
  /** 給湯器の止水栓の高さ: 口から BENRIKAN_LEN 下、ただし GL から VALVE_ABOVE_GL 以上（口より 50 は下） */
  const valveZ = (p: Vec3) => Math.min(p.z - 50, Math.max(gl + VALVE_ABOVE_GL, p.z - BENRIKAN_LEN));
  /** 外の給湯器の入口: 地中の HI から真下で分岐 → HI を立ち上げ → 止水栓 → ベンリカン → 入口 */
  const heaterFeed = (): boolean => {
    const p = heaterIn!.pos, vz = valveZ(p);
    const start = teeToMain(at(p, burialZ), 20);
    if (!start) return false;
    const ids = path([p, { ...p, z: vz }], { ...attrs('water', 20), material: BENRIKAN }, heaterIn!.id);
    markValve(ids.at(-1)!);
    path([{ ...p, z: vz }, at(p, burialZ)], HI(20), ids.at(-1), start);
    pipes++;
    return true;
  };
  /** 口 startId から system の管を枝分かれ無しにたどり、床下（建物の中・床下の高さ）で行き止まりの端があればその id */
  const looseUnderEnd = (startId: string, system: SystemType): string | null => {
    let at0 = startId, prev: string | null = null;
    for (let i = 0; i < 50; i++) {
      const segs = segmentsAt(cur.network, at0).filter((s) => s.id !== prev);
      if (segs.length !== 1 || segs[0].system !== system) break;
      const nx = segs[0].a === at0 ? segs[0].b : segs[0].a;
      prev = segs[0].id; at0 = nx;
      const n = cur.network.nodes[nx];
      if (segmentsAt(cur.network, nx).length === 1) return !n.fixtureId && Math.abs(n.pos.z - zU) < 1 && inside(n.pos) ? nx : null;
    }
    return null;
  };
  /** 給湯器からヘッダーまでのお湯の管: ヘッダーが 3 口までなら 16（受理された給水平面図「PB16×9.4」・給湯ヘッダー3P）、多ければ 20。浴槽はシャワーの管から分けるので数えない */
  const hotMain = targets.hotWater.filter((t) => !bathMixer(cur, cur.fixtures[t.fixtureId])).length <= 3 ? 16 : 20;
  /** 外の給湯器の出口: ベンリカン → 止水栓 → PB で床下の高さまで下ろし → エルボ → 地上で基礎を抜けて床下へ（コーキング） */
  const hotDown = (): { id: string; e: Entry } | null => {
    const e = entryFor(heaterOut!.pos);
    if (!e) return null;
    const p = heaterOut!.pos, vz = valveZ(p);
    const ids = path([p, { ...p, z: vz }], { ...attrs('hotWater', 20), material: BENRIKAN }, heaterOut!.id);
    markValve(ids.at(-1)!);
    const pts = dedupe([{ ...p, z: vz }, at(p), at(cornerOf(p, e)), at(e.eIn)]);
    // 3 点が一直線なら真ん中を除く（継手を作らない）
    const line = pts.filter((q, i) => i === 0 || i === pts.length - 1 || Math.abs((q.x - pts[i - 1].x) * (pts[i + 1].y - q.y) - (q.y - pts[i - 1].y) * (pts[i + 1].x - q.x)) > 1 || Math.abs(q.z - pts[i - 1].z) > 1);
    const ids2 = path(line, { ...attrs('hotWater', hotMain), material: 'PB保温10mm' }, ids.at(-1));
    // 下ろした所（口の真下・床下の高さ）の曲がりは L（エルボ）
    const bend = ids2.find((id) => { const q = cur.network.nodes[id].pos; return dist2(q, p) < 1 && Math.abs(q.z - zU) < 1 && segmentsAt(cur.network, id).length === 2; });
    if (bend) cur = { ...cur, network: { ...cur.network, nodes: { ...cur.network.nodes, [bend]: { ...cur.network.nodes[bend], fitting: { type: 'elbow90', degree: 2 } } } } };
    sleeves++;
    pipes++;
    return { id: ids2.at(-1)!, e };
  };
  const feedWater = (inNode: PipeNode, f: Fixture): boolean => {
    const id = ensureFeed();
    return !!id && connect(id, inNode.id, caulk ? HI(20) : attrs('water', 20), [inletDir(f, inNode)]);
  };

  // --- 分岐でつなぐ（ヘッダーを使わない） ---
  const mode: HeaderMode = opts.headers ?? 'use';
  const needHeader = { water: 0, hot: 0 };
  /** 分岐でつないだ床下の管（系統ごと）。次の器具はここへ合流できる */
  const branchSegs: Record<'water' | 'hotWater', string[]> = { water: [], hotWater: [] };
  type Tgt = { end: string; fixtureId: string; dia: number; port: string };
  /** feedId（床下の入口）から器具へ、近い器具から順に。先に引いた管の途中へチーズで合流する。つなげなかった数 */
  const branch = (system: 'water' | 'hotWater', feedId: string, list: Tgt[]): number => {
    let failed = 0;
    const feedPos = () => cur.network.nodes[feedId].pos;
    const order = list.slice().sort((p, q) => dist2(cur.network.nodes[p.end].pos, feedPos()) - dist2(cur.network.nodes[q.end].pos, feedPos()));
    const ends = new Map<string, number>();
    for (const t of order) {
      const from = cur.network.nodes[t.end].pos;
      const goals: RouteGoal[] = [], segOf: (string | null)[] = [];
      for (const dir of [0, 1, 2, 3] as const) { goals.push({ a: feedPos(), b: feedPos(), dir, tag: goals.length }); segOf.push(null); }
      for (const sid of branchSegs[system]) {
        const sg = cur.network.segments[sid];
        if (!sg) continue;
        const a = cur.network.nodes[sg.a].pos, c = cur.network.nodes[sg.b].pos;
        if (Math.abs(a.z - zU) > 1 || Math.abs(c.z - zU) > 1 || dist2(a, c) < 2 * ROUTE_STEP) continue;
        const ax = axisOf(a, c);
        if (!ax) continue;
        for (const dir of (ax === 'h' ? [1, 3] : [0, 2]) as (0 | 1 | 2 | 3)[]) { goals.push({ a, b: c, dir, tag: goals.length }); segOf.push(sid); }
      }
      const r = routeGoals(from, goals);
      if (!r) { failed++; notes.push(`${FIXTURE_CATALOG[cur.fixtures[t.fixtureId].type].label}${system === 'hotWater' ? 'の給湯' : 'の給水'}へ、分岐でつなぐ道が見つかりませんでした`); continue; }
      const last = r.points[r.points.length - 1];
      const sid = segOf[r.goal.tag];
      let endId = feedId;
      if (sid) {
        const sg = cur.network.segments[sid];
        const hit = [sg.a, sg.b].find((n) => dist2(cur.network.nodes[n].pos, last) < 1);
        if (hit) endId = hit;
        else {
          const sp = splitSegment(cur.network, sid, at(last));
          cur = { ...cur, network: sp.net };
          branchSegs[system] = [...branchSegs[system].filter((x) => x !== sid), ...sp.segmentIds];
          newSegs.push(...sp.segmentIds);
          endId = sp.nodeId;
        }
      }
      const pts = r.points.map((x) => at(x));
      // 分けた点が区間の端に寄せられたときも、最後の点をその点に合わせる（斜めの短い管を作らない）
      if (endId !== feedId || !sid) { const q = cur.network.nodes[endId].pos; pts[pts.length - 1] = at(q); }
      const before = new Set(Object.keys(cur.network.segments));
      path(pts, attrs(system, t.dia), t.end, endId);
      branchSegs[system].push(...Object.keys(cur.network.segments).filter((x) => !before.has(x)));
      pipes++;
      ends.set(t.end, t.dia);
      connected[system === 'water' ? 'water' : 'hot']++;
      valvePorts.push(t.port);
    }
    // 管の太さ: 2 つ以上の器具へ流れる区間は φ20、1 つだけへの区間はその器具の太さ
    const segSet = new Set(branchSegs[system]);
    const visit = (nid: string, fromSeg: string | null, seen: Set<string>): [number, number] => {
      let n = ends.has(nid) ? 1 : 0, dia = ends.get(nid) ?? 0;
      for (const sg of segmentsAt(cur.network, nid)) {
        if (sg.id === fromSeg || !segSet.has(sg.id) || seen.has(sg.id)) continue;
        seen.add(sg.id);
        const [c, d] = visit(sg.a === nid ? sg.b : sg.a, sg.id, seen);
        const want = c >= 2 ? 20 : d || sg.diameter;
        if (want !== sg.diameter) cur = { ...cur, network: { ...cur.network, segments: { ...cur.network.segments, [sg.id]: { ...cur.network.segments[sg.id], diameter: want } } } };
        n += c; dia = Math.max(dia, want);
      }
      return [n, dia];
    };
    visit(feedId, null, new Set());
    return failed;
  };

  /** 手洗器・浴槽を、すぐ近くの器具（トイレ・シャワー）の管から分ける。その器具がつながっていなければ分けない（水の来ない管につないで、つながったことにしない）。つなげなかった数 */
  const branchBeside = (system: 'water' | 'hotWater', parent: Tgt, t: Tgt): number => {
    if (valvePorts.includes(parent.port)) return branch(system, parent.end, [t]);
    const name = (x: Tgt) => FIXTURE_CATALOG[cur.fixtures[x.fixtureId].type].label;
    notes.push(`${name(parent)}がつながらなかったので、そこから分ける${name(t)}もつないでいません`);
    return 1;
  };

  /** 外の口（給湯器）と床下の入口をつなぐ: 口 → 入口の外で床下の高さ → 基礎を貫通 → 入口。入口のノード id */
  const wallLink = (port: PipeNode, a: SegmentAttrs): { id: string; e: Entry } | null => {
    const e = entryFor(port.pos);
    if (!e) return null;
    const c = cornerOf(port.pos, e);
    // 口から地中へ下ろし、地中で基礎を抜けて基礎の中で床下へ立ち上げる（KSS の形）
    const ids = path([port.pos, at(port.pos, burialZ), at(c, burialZ), at(e.rise, burialZ), at(e.rise), at(e.eIn)], a, port.id);
    sleeves++;
    pipes++;
    return { id: ids.at(-1)!, e };
  };
  const dropLink = (port: PipeNode, a: SegmentAttrs): string | null => {
    const r = addRiser(cur.network, port.id, zU, a);
    if (!r) return null;
    cur = { ...cur, network: r.net };
    newSegs.push(r.segmentId);
    return r.nodeId;
  };
  /** 4 方向（first を先に） */
  const around = (first: Vec2): Vec2[] => [first, ...[{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }].filter((v) => v.x !== first.x || v.y !== first.y)];
  const toward = (from: Vec2, pts: Vec2[]): Vec2 => {
    if (!pts.length) return { x: 1, y: 0 };
    const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length - from.x, y: pts.reduce((s, p) => s + p.y, 0) / pts.length - from.y };
    return DIR[dirOf(c)];
  };
  /** 外壁の入口 e から near のそばのヘッダーへ。一直線に置けないほど離れていれば、入口は e のある側へ直角に向ける（曲がりが 1 回で済む） */
  const feedFrom = (e: Entry, near: Vec2): FeedFrom => {
    const v = { x: e.eIn.x - near.x, y: e.eIn.y - near.y }, side = v.x * -e.n.y + v.y * e.n.x;
    return { p: e.eIn, n: e.n, ...(Math.abs(side) > 1 ? { turn: { x: -e.n.y * Math.sign(side) || 0, y: e.n.x * Math.sign(side) || 0 } } : {}) };
  };
  /** 置いてあるヘッダーがあれば、出口が足りないときに足すヘッダーはそのそば（横に並べる。器具の側を先に）。無ければ near・dirs のまま */
  const besideHeader = (type: 'waterHeader' | 'hotWaterHeader', near: Vec2, dirs: Vec2[], ends: Vec2[]): [Vec2, Vec2[]] => {
    const h = headerFixtures().find((f) => f.type === type);
    if (!h) return [near, dirs];
    const at = { x: h.x, y: h.y }, t = toward(at, ends);
    const side = t.y !== 0 ? t : { x: 0, y: 1 };
    return [at, [side, { x: -side.x, y: -side.y }, { x: 1, y: 0 }, { x: -1, y: 0 }]];
  };

  /** 入口 e からヘッダーを置くくらい中へ入った点 */
  const inFrom = (e: Entry): Vec2 => ({ x: e.eIn.x - e.n.x * HEADER_IN, y: e.eIn.y - e.n.y * HEADER_IN });
  /** 給水ヘッダーの置き場所。まだ引込を引いていなければ、引込の入口もヘッダーの真横へ動かす（一直線に入れる） */
  const waterSpot = (near: Vec2): Spot | null => {
    const movable = !feedNode && free(meterOut) && !!hatch;
    const others = usedSleeves.slice(0, -1), first = feedEntry!;
    const memoE = new Map<number, Entry | null>();
    const entryAt = (p: Vec2): Entry | null => {
      if (!movable) return first;
      const k = Math.abs(first.n.x) > 0.5 ? p.y - near.y : p.x - near.x;
      if (!memoE.has(k)) { const keep = usedSleeves.splice(0, usedSleeves.length, ...others); memoE.set(k, entryFor(feedAt(near, k))); usedSleeves.splice(0, usedSleeves.length, ...keep); }
      return memoE.get(k)!;
    };
    const spot = bestSpot('waterHeader', near, waterTargets, (p) => {
      const e = entryAt(p);
      if (!e) return [];
      // 入口と一直線に置く
      const c = Math.abs(e.n.x) > 0.5 ? { x: Math.round(p.x), y: e.eIn.y } : { x: e.eIn.x, y: Math.round(p.y) };
      return [{ p: c, from: e.eIn, u: e.n }, ...Object.values(DIR).map((u) => ({ p: { x: Math.round(p.x), y: Math.round(p.y) }, from: e.eIn, u }))];
    });
    if (spot && movable) {
      const e = [...memoE.values()].find((x) => x && Math.abs((spot.p.x - x.eIn.x) * x.n.y) + Math.abs((spot.p.y - x.eIn.y) * x.n.x) < 1);
      if (e) { feedEntry = e; usedSleeves.splice(0, usedSleeves.length, ...others, { x: (e.eIn.x + e.eOut.x) / 2, y: (e.eIn.y + e.eOut.y) / 2 }); }
    }
    return spot;
  };

  if (hatch && !headerFixtures().length) notes.push('ヘッダーは床下点検口の近くに置きました（メモ「床下点検口」を動かして押し直すと、置く場所が変わります）');
  // --- 給水: メーター → 給水ヘッダー → 器具・給湯器の入口 ---
  const allWater: { end: string; fixtureId: string; dia: number; port: string }[] = targets.water.map((t) => ({ end: t.end.id, fixtureId: t.fixtureId, dia: 13, port: t.port }));
  // 手洗器は、同じトイレ（すぐ近く）の給水の管から分ける（受理図の書き方。ヘッダーの出口を使わない）
  const besideToilet = (t: (typeof allWater)[number]) => {
    const f = cur.fixtures[t.fixtureId];
    if (f.type !== 'handWash' || opts.headers === 'avoid') return undefined;
    return allWater.filter((o) => { const g = cur.fixtures[o.fixtureId]; return g.type === 'toilet' && g.floorId === f.floorId && dist2(f, g) <= HANDWASH_REACH; })
      .sort((p, q) => dist2(f, cur.fixtures[p.fixtureId]) - dist2(f, cur.fixtures[q.fixtureId]))[0];
  };
  const handWashes = allWater.map((t) => ({ t, toilet: besideToilet(t) })).filter((x): x is { t: (typeof allWater)[number]; toilet: (typeof allWater)[number] } => !!x.toilet);
  const waterTargets = allWater.filter((t) => !handWashes.some((x) => x.t === t));
  if (heaterIn && free(heaterIn) && !heaterOutdoor) {
    const end = heaterInside ? dropLink(heaterIn, attrs('water', 20)) : wallLink(heaterIn, attrs('water', 20))?.id ?? null;
    if (end) waterTargets.push({ end, fixtureId: heater!.id, dia: 20, port: heaterIn.id });
    else notes.push('給湯器の入口への道が見つかりませんでした');
  }
  if (waterTargets.length) {
    if (!free(meterOut) && !feedNode) notes.push('メーターの出口にはすでに配管があるため、引込は足していません（給水ヘッダーの入口は手でつないでください）');
    // 床下点検口があれば、その周り（2026-12-22 ユーザー: ヘッダーは大抵 床下点検口の周りに置く）
    const near = hatch ?? (feedEntry ? feedEntry.eIn : { x: (bounds.x0 + bounds.x1) / 2, y: (bounds.y0 + bounds.y1) / 2 });
    const inward = !hatch && feedEntry ? { x: -feedEntry.n.x, y: -feedEntry.n.y } : toward(near, waterTargets.map((t) => cur.network.nodes[t.end].pos));
    // 引込が引けない（メーターの出口にもう管がある など）ときは、これまでどおりヘッダーで（入口は手でつなぐ）
    const feedId = mode === 'avoid' && !headerFixtures().some((f) => f.type === 'waterHeader') ? ensureFeed() : null;
    if (feedId) needHeader.water = branch('water', feedId, waterTargets);
    else {
      const [hNear, hDirs] = besideHeader('waterHeader', near, around(inward), waterTargets.map((t) => cur.network.nodes[t.end].pos));
      const spot = attachOrder === 'comb' && feedEntry && !headerFixtures().some((f) => f.type === 'waterHeader') ? waterSpot(hatch ?? inFrom(feedEntry)) : null;
      const outs = headerOutlets('waterHeader', waterTargets.length, hNear, hDirs, feedWater, feedEntry && feedFrom(feedEntry, hNear), spot);
      attach(waterTargets, outs, hNear, 'water', '給水ヘッダー');
    }
    for (const { t, toilet } of handWashes) missed += branchBeside('water', toilet, t);
  }

  // --- 外回り: 外の給湯器の入口・立水栓を、地中の HI から分岐でつなぐ（床下に入れない） ---
  if ((heaterOutdoor && free(heaterIn)) || faucets.length) ensureFeed();
  if (heaterOutdoor && free(heaterIn)) {
    if (heaterFeed()) { connected.water++; notes.push('給湯器の給水は地中の HI から立ち上げ、止水栓とベンリカンでつなぎました（立上りは φ40 さや管）'); }
    else notes.push('給湯器の入口を地中の給水管へつなぐ道が見つかりませんでした');
  }
  let faucetsDone = 0;
  for (const f of faucets) {
    const n = portNodes(cur.network, f.id).find((x) => x.portId === 'water');
    if (!n) continue;
    const segs = segmentsAt(cur.network, n.id);
    let ok = false;
    if (!segs.length) {
      // 立水栓の真下（地中）から分岐し、立水栓まで立ち上げる
      // 外回りの管は引込と同じ φ20 で、立ち上がりだけ φ13（受理図: 散水栓まで HI20）
      const start = teeToMain(at(n.pos, burialZ), 20);
      if (start) { path([n.pos, at(n.pos, burialZ)], HI(13), n.id, start); ok = true; }
    } else if (segs.length === 1) {
      // 「器具の真下に配管を落とす」で下ろした立て管があれば、その下の端から
      const o = cur.network.nodes[segs[0].a === n.id ? segs[0].b : segs[0].a];
      // （真下でなくても、先が何にもつながっていない管なら、その端から地中の給水管へ）
      if (!o.fixtureId && !inside(o.pos) && segmentsAt(cur.network, o.id).length === 1) ok = !!teeToMain(o.pos, 20, o.id);
      else continue; // もうつながっている
    } else continue;
    if (ok) { connected.water++; faucetsDone++; }
    else notes.push(`${FIXTURE_CATALOG[f.type].label}を地中の給水管へつなぐ道が見つかりませんでした`);
  }
  if (faucetsDone) notes.push(`立水栓 ${faucetsDone} 個は床下に入れず、地中の給水管（HI）から分けました`);

  // --- 給湯: 給湯器の出口 → 給湯ヘッダー → 器具の給湯口 ---
  if (targets.hotWater.length) {
    if (!heater || !heaterOut) notes.push('給湯器が無いため、給湯はつないでいません（給湯器を置いてもう一度押すとつながります）');
    else {
      let hotFeed: string | null = null, hotEntry: Entry | null = null;
      // 前に押したときに給湯器から床下まで引いて、その先がつながらなかった管があれば、その床下の端から続ける
      if (!free(heaterOut)) hotFeed = looseUnderEnd(heaterOut.id, 'hotWater');
      if (free(heaterOut)) {
        if (heaterInside) hotFeed = dropLink(heaterOut, attrs('hotWater', 20));
        else if (heaterOutdoor) {
          const w = hotDown();
          hotFeed = w?.id ?? null; hotEntry = w?.e ?? null;
          if (w) notes.push('お湯は給湯器からベンリカン・止水栓のあと PB で下ろし、L で床下へ戻しました（入口はコーキング、立上りは φ40 さや管）');
        }
        else { const w = wallLink(heaterOut, attrs('hotWater', 20)); hotFeed = w?.id ?? null; hotEntry = w?.e ?? null; }
      }
      const feedHot = (inNode: PipeNode, f: Fixture): boolean => !!hotFeed && connect(hotFeed, inNode.id, attrs('hotWater', heaterOutdoor ? hotMain : 20), [inletDir(f, inNode)]);
      const near = hatch ?? (hotFeed ? cur.network.nodes[hotFeed].pos : heaterOut.pos);
      const inward = !hatch && hotEntry ? { x: -hotEntry.n.x, y: -hotEntry.n.y } : toward(near, targets.hotWater.map((t) => t.end.pos));
      const allHot = targets.hotWater.map((t) => ({ end: t.end.id, fixtureId: t.fixtureId, dia: 13, port: t.port }));
      // 浴槽のお湯は、同じ浴室のシャワーの管から分ける（受理図の書き方。ヘッダーの出口を使わない）
      const showerOf = (t: (typeof allHot)[number]) => { const m = mode === 'avoid' ? undefined : bathMixer(cur, cur.fixtures[t.fixtureId]); return m && allHot.find((o) => o.fixtureId === m.id); };
      const tubs = allHot.map((t) => ({ t, shower: showerOf(t) })).filter((x): x is { t: (typeof allHot)[number]; shower: (typeof allHot)[number] } => !!x.shower);
      const hotList = allHot.filter((t) => !tubs.some((x) => x.t === t));
      if (mode === 'avoid' && hotFeed && !headerFixtures().some((f) => f.type === 'hotWaterHeader')) needHeader.hot = branch('hotWater', hotFeed, hotList);
      else {
        const [hNear, hDirs] = besideHeader('hotWaterHeader', near, around(inward), targets.hotWater.map((t) => t.end.pos));
        const from = hotFeed ? cur.network.nodes[hotFeed].pos : null;
        const spot = attachOrder === 'comb' && from && !headerFixtures().some((f) => f.type === 'hotWaterHeader')
          ? bestSpot('hotWaterHeader', hatch ?? (hotEntry ? inFrom(hotEntry) : from), hotList, (p) => Object.values(DIR).map((u) => ({ p: { x: Math.round(p.x), y: Math.round(p.y) }, from, u }))) : null;
        const outs = headerOutlets('hotWaterHeader', hotList.length, hNear, hDirs, feedHot, hotEntry && feedFrom(hotEntry, hNear), spot);
        attach(hotList, outs, hNear, 'hotWater', '給湯ヘッダー');
        for (const { t, shower } of tubs) missed += branchBeside('hotWater', shower, t);
      }
    }
  }

  /** 器具 t の床下の端から、曲がりが少なく短い道で行ける出口へつなぐ。同じくらいなら器具の側の端の出口から（管を交差させない）。つないだ出口の番号（無ければ -1） */
  function nearestOutlet(t: { end: string; dia: number }, outs: Outlet[], system: 'water' | 'hotWater'): number {
    const from = cur.network.nodes[t.end].pos;
    const rank = new Map(outs.map((o, i) => [i, dist2(o.node.pos, from)] as const).sort((p, q) => p[1] - q[1]).map(([i], k) => [i, k]));
    const goals: RouteGoal[] = outs.flatMap((o, i) => o.dirs.map((dir) => ({ a: o.node.pos, b: o.node.pos, dir, tag: i, extra: rank.get(i)! * OUTLET_RANK })));
    const r = routeGoals(from, goals);
    if (r) {
      path(r.points.map((x) => at(x)), attrs(system, t.dia), t.end, outs[r.goal.tag].node.id);
      pipes++;
      return r.goal.tag;
    }
    return outs.findIndex((o) => connect(t.end, o.node.id, attrs(system, t.dia), o.dirs));
  }

  /**
   * 「くし形」につなぐ: ヘッダーから直角に出て、器具の高さで 1 回だけ曲がって着く（受理図の書き方）。
   * ヘッダーに近い高さの器具から順に、器具の側の端の出口を使うので、枝どうしが交差しない。
   * 器具の高さに先の管があるときだけ、手前の高さで曲がって 2 回曲がりにする。まっすぐ通れない器具は left に残し、ふつうの道探しに任せる。
   * ここでは道を決めるだけ（管は引かない）。cost が limit を超えたらやめて null
   */
  type CombRun = { t: Tgt; o: Outlet; pts: Vec2[]; foot: number };
  function comb(list: Tgt[], all: Outlet[], limit = Infinity): { runs: CombRun[]; left: Tgt[]; cost: number } | null {
    const h = all.length ? cur.fixtures[all[0].header] : null, outs = all.slice();
    if (!h || outs.some((o) => o.header !== h.id)) return { runs: [], left: list, cost: list.length * COMB_LEFT };
    const flat = outs[0].dirs[0] === 1; // ヘッダーが横向き
    const U = (p: Vec2) => (flat ? p.x : p.y), V = (p: Vec2) => (flat ? p.y : p.x), P = (u: number, v: number): Vec2 => (flat ? { x: u, y: v } : { x: v, y: u });
    const hu = U(h), hv = V(h), pos = (t: Tgt) => cur.network.nodes[t.end].pos;
    const left: Tgt[] = [], runs: CombRun[] = [], planned: [Vec2, Vec2][] = [], laid = laidFlat();
    let total = 0;
    const leg = straightLeg(planned);
    const over1 = (p: Vec2, q: Vec2) => { let n = 0; for (const [a, c] of laid) if (crosses(p, q, a, c)) n++; for (const [a, c] of planned) if (crosses(p, q, a, c)) n++; return n; };
    const order = list.slice().sort((p, q) => Math.abs(V(pos(p)) - hv) - Math.abs(V(pos(q)) - hv) || Math.abs(U(pos(q)) - hu) - Math.abs(U(pos(p)) - hu));
    for (const t of order) {
      const e = pos(t), tu = U(e), tv = V(e), side = Math.sign(tv - hv) || 1;
      const o = outs.slice().sort((p, q) => (tu >= hu ? U(q.node.pos) - U(p.node.pos) : U(p.node.pos) - U(q.node.pos)))[0];
      if (!o) { left.push(t); total += COMB_LEFT; continue; }
      const ou = U(o.node.pos);
      let best: { pts: Vec2[]; cost: number; foot: number } | null = null;
      for (let k = 0; k <= COMB_LANES; k++) for (const v of k ? [tv - side * k * COMB_GAP, tv + side * k * COMB_GAP] : [tv]) {
        if (Math.abs(v - hv) < COMB_GAP) continue; // ヘッダーのすぐそばでは曲がれない
        const pts = [P(ou, hv), P(ou, v), P(tu, v), P(tu, tv)].filter((p, i, all) => !i || dist2(p, all[i - 1]) >= 1);
        let low = (pts.length - 2) * BEND_AS;
        for (let i = 1; i < pts.length; i++) low += dist2(pts[i - 1], pts[i]);
        if (low >= (best?.cost ?? COMB_LEFT)) continue;
        for (let i = 1; i < pts.length; i++) low += over1(pts[i - 1], pts[i]) * COMB_OVER;
        if (low >= (best?.cost ?? COMB_LEFT)) continue;
        let foot: number | null = 0;
        for (let i = 1; i < pts.length && foot !== null; i++) { const n = leg(pts[i - 1], pts[i], [e, o.node.pos], t.end); foot = n === null ? null : foot + n; }
        if (foot === null) continue;
        const cost = low + foot * CROSS_COST;
        if (!best || cost < best.cost) best = { pts, cost, foot };
      }
      total += best?.cost ?? COMB_LEFT;
      if (total >= limit) return null;
      if (!best) { left.push(t); continue; }
      runs.push({ t, o, pts: best.pts, foot: best.foot });
      for (let i = 1; i < best.pts.length; i++) planned.push([best.pts[i - 1], best.pts[i]]);
      outs.splice(outs.indexOf(o), 1);
    }
    return { runs, left, cost: total };
  }
  /** くし形の枝を引く。つながらずに残った器具 */
  function layComb(list: Tgt[], outs: Outlet[], system: 'water' | 'hotWater'): Tgt[] {
    // ヘッダーが 2 つ以上のときは、近いヘッダーへ（出口の数まで）分けてから
    const heads = [...new Set(outs.map((o) => o.header))];
    if (heads.length > 1) {
      const at = (t: Tgt) => cur.network.nodes[t.end].pos, room = new Map(heads.map((h) => [h, outs.filter((o) => o.header === h).length]));
      const mine = new Map<string, Tgt[]>(heads.map((h) => [h, []])), rest: Tgt[] = [];
      const pairs = list.flatMap((t) => heads.map((h) => ({ t, h, d: dist2(at(t), cur.fixtures[h]) }))).sort((p, q) => p.d - q.d);
      const done = new Set<Tgt>();
      for (const { t, h } of pairs) if (!done.has(t) && room.get(h)! > 0) { done.add(t); room.set(h, room.get(h)! - 1); mine.get(h)!.push(t); }
      for (const h of heads) {
        const own = outs.filter((o) => o.header === h), n = own.slice();
        rest.push(...layComb(mine.get(h)!, own, system));
        for (const o of n) if (!own.includes(o)) outs.splice(outs.indexOf(o), 1);
      }
      return [...rest, ...list.filter((t) => !done.has(t))];
    }
    const plan = comb(list, outs)!;
    for (const { t, o, pts, foot } of plan.runs) {
      path(pts.slice().reverse().map((x) => at(x)), attrs(system, t.dia), t.end, o.node.id);
      crossings += foot;
      pipes++;
      outs.splice(outs.indexOf(o), 1);
      connected[system === 'water' ? 'water' : 'hot']++;
      valvePorts.push(t.port);
    }
    return plan.left;
  }

  /** 器具をヘッダーの出口へ（ヘッダーに近い器具から、通れる出口へ） */
  function attach(list: { end: string; fixtureId: string; dia: number; port: string }[], outs: Outlet[], near: Vec2, system: 'water' | 'hotWater', label: string) {
    const one = (t: Tgt) => {
      const i = nearestOutlet(t, outs, system);
      if (i >= 0) { outs.splice(i, 1); connected[system === 'water' ? 'water' : 'hot']++; valvePorts.push(t.port); }
      else { missed++; missedPorts.push(t.port); notes.push(`${FIXTURE_CATALOG[cur.fixtures[t.fixtureId].type].label}${system === 'hotWater' ? 'の給湯' : ''}への道が見つかりませんでした`); }
    };
    // 前にふさがれてつなげなかった器具は、ほかの器具より先に引く
    const first = list.filter((t) => urgent.has(t.port));
    for (const t of first) if (outs.length) one(t);
    const others = list.filter((t) => !urgent.has(t.port)), rest = attachOrder === 'comb' ? layComb(others, outs, system) : others;
    const order = rest.slice().sort((p, q) => dist2(cur.network.nodes[p.end].pos, near) - dist2(cur.network.nodes[q.end].pos, near));
    if (attachOrder === 'far') order.reverse();
    for (const t of order) {
      if (!outs.length) { notes.push(`${label}の出口が足りず、つないでいない器具があります`); break; }
      one(t);
    }
  }

  // ヘッダーの手前（外から入ってきた給水・給湯の、ヘッダーの入口のすぐ先）にも必ず止水栓（ユーザーの施工 2026-11-13）
  for (const f of headerFixtures()) {
    const inNode = nodeOf(f.id, 'in');
    if (inNode && segmentsAt(cur.network, inNode.id).length === 1) valvePorts.push(inNode.id);
  }
  // 止水栓: つないだ器具の給水・給湯と給湯器の入口・ヘッダーの入口の、口のすぐ先（150mm、短ければ半分）
  for (const pid of valvePorts) {
    const port = cur.network.nodes[pid];
    const seg = port && segmentsAt(cur.network, pid)[0];
    if (!seg) continue;
    const o = cur.network.nodes[seg.a === pid ? seg.b : seg.a];
    if (o.kind === 'valve') continue;
    const L = Math.hypot(o.pos.x - port.pos.x, o.pos.y - port.pos.y, o.pos.z - port.pos.z);
    if (L < 20) continue;
    const t = Math.min(150, L / 2) / L;
    const r = insertValve(cur.network, seg.id, { x: port.pos.x + (o.pos.x - port.pos.x) * t, y: port.pos.y + (o.pos.y - port.pos.y) * t, z: port.pos.z + (o.pos.z - port.pos.z) * t });
    if (!r) continue;
    cur = { ...cur, network: r.net };
    newSegs.push(...segmentsAt(cur.network, r.nodeId).map((s) => s.id));
    valves++;
  }

  // 上の階の浴槽のお湯: つながったシャワーの管から分ける
  const tubDoc = joinUpperTubs(cur);
  if (tubDoc !== cur) {
    const before = new Set(Object.keys(cur.network.segments));
    const ids = Object.keys(tubDoc.network.segments).filter((id) => !before.has(id));
    cur = tubDoc;
    newSegs.push(...ids);
    pipes++;
  }

  if (!newSegs.length && !headers) return { ...none(), notes };
  // 下ろしたヘッダーは、配管がつながったものだけ知らせる（つながらなかったものは上の注意のとおり）
  notes.unshift(...lowered.filter((f) => portNodes(cur.network, f.id).some((n) => segmentsAt(cur.network, n.id).length > 0)).map((f) => `1 階に置いてあった${FIXTURE_CATALOG[f.type].label}を、同じ場所の床下へ下ろしてつなぎました`));
  return { doc: { ...cur, network: assignAutoMaterials(cur.network, b, newSegs.filter((id) => cur.network.segments[id])) }, pipes, headers, sleeves, crossings, valves, connected, notes, ...(missed ? { missed, missedPorts } : {}), ...(hatch && heaterOutdoor ? { hatchFeed: true } : {}), ...(mode === 'avoid' ? { needHeader } : {}) };
}
