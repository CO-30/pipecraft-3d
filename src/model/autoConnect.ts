/**
 * 「汚水・水・湯をまとめてつなぐ」: 器具の真下に落とす → 排水を外のマスへ → 屋外でマスどうし・公共汚水マスまで →
 * 給水・給湯を床下のヘッダーで（止水栓も）→ キッチン・洗面台に通気弁。純粋関数（画面は commit 1 回で入れる）。
 * 屋外の管の高さ・勾配・曲がりのマスは、いつもの排水の自動計算（solveDrain）が入れる。
 */
import type { Doc } from './doc';
import { dropFixturePipes } from './dropPipes';
import { routeDrainMain } from './drainMain';
import { FIXTURE_CATALOG, localToPlan, portNodes, type Fixture, type FixtureType } from './fixtures';
import { MANHOLE_OFFSET, openDrainEnds, routeDrainsOut, type DrainRules } from './drainRoute';
import { buildDrainTrees } from './drainSolve/tree';
import { addPolyline, segmentsAt, splitSegment, type Network, type Vec3 } from './network';
import { closestPoints } from './clash';
import { routeSupplies, type HeaderMode } from './supplyRoute';
import { headerQuestion, type Question } from './question';
import { makeYardRouter } from './yardRoute';
import { markDownstream, pickOutletManhole } from './drainOutlet';

/** 汚水の系統のマス（雨水は別の系統なのでつながない） */
const SEWAGE_MANHOLES = new Set<FixtureType>(['manholeSewage', 'manholeInvert', 'manholeTrap']);
const RAIN = new Set<FixtureType>(['manholeRain', 'publicRain']);
/** 管種は付けない（屋外の管の自動の管種を、画面の側で付ける） */
const YARD_PIPE = { system: 'sewage' as const, diameter: 100 };

const isDrainSys = (s: string) => s === 'drain' || s === 'sewage';

/** 排水・汚水の管でつながっている点ごとのまとまりの番号（隣の表を 1 回作る） */
function drainComponents(net: Network): Map<string, number> {
  const adj = new Map<string, string[]>();
  for (const s of Object.values(net.segments)) {
    if (!isDrainSys(s.system)) continue;
    (adj.get(s.a) ?? adj.set(s.a, []).get(s.a)!).push(s.b);
    (adj.get(s.b) ?? adj.set(s.b, []).get(s.b)!).push(s.a);
  }
  const comp = new Map<string, number>();
  let k = 0;
  for (const start of Object.keys(net.nodes)) {
    if (comp.has(start)) continue;
    comp.set(start, ++k);
    const st = [start];
    while (st.length) for (const m of adj.get(st.pop()!) ?? []) if (!comp.has(m)) { comp.set(m, k); st.push(m); }
  }
  return comp;
}


/** to: つないだ先（公共ます・公共ますが無いので決めた下流端のマス） */
export type YardResult = { doc: Doc; connected: number; pipes: number; notes: string[]; to?: 'public' | 'downstream' };

/**
 * 屋外: 公共汚水マスにつながっていない汚水マス（のまとまり）を、つながっている所の一番近いものへ、
 * 直線・L 字・建物の周りを回る道（縦横）で建物の外を通してつなぐ。何度呼んでも増えない。
 * 公共汚水マスが無ければ、下流端のマス（下水の引込側。drainOutlet）を決めて印を付け、そこへつなぐ（2026-11-18 実物の図面）。
 * 下流端の印のあるまとまりは、その下流端のマスから公共ますへつなぐ（途中のマスからつながない。下流端は「下水引込へ」の側なので、
 * 途中のマスから公共ますへつなぐと、つないだマスより下流の管が逆向きに流れる形になる）
 */
export function connectYard(doc0: Doc): YardResult {
  let doc = doc0;
  let pubs = Object.values(doc.fixtures).filter((f) => f.type === 'publicSewage');
  let holes = Object.values(doc.fixtures).filter((f) => SEWAGE_MANHOLES.has(f.type));
  if (!holes.length) return { doc, connected: 0, pipes: 0, notes: [] };
  const notes: string[] = [];
  const to = pubs.length ? 'public' as const : 'downstream' as const;
  if (!pubs.length) {
    // マスが 1 つだけならつなぐ物が無い（印も付けない）。公共ますを置くことだけ知らせる
    if (holes.length < 2) return { doc, connected: 0, pipes: 0, notes: ['公共汚水マスが無いので、外のマスは公共ますへつないでいません（器具の「マス（排水）」から公共汚水マスを置いてください）'], to };
    const out = pickOutletManhole(doc, holes)!;
    doc = markDownstream(doc, out.id);
    pubs = [doc.fixtures[out.id]];
    holes = holes.filter((f) => f.id !== out.id);
  }
  const route = makeYardRouter(doc);
  let net = doc.network;
  const portOf = (fid: string) => portNodes(net, fid)[0];
  let connected = 0, pipes = 0;
  const bad = new Set<string>();
  for (let guard = 0; guard < holes.length * 3 + 3; guard++) {
    const comp = drainComponents(net);
    const pubComps = new Set(pubs.map((f) => portOf(f.id)).filter(Boolean).map((p) => comp.get(p.id)!));
    // 雨水マス・公共雨水マスとつながったまとまりは雨水の系統（汚水へつながない）
    const rainComps = new Set(Object.values(doc.fixtures).filter((f) => RAIN.has(f.type)).map((f) => portOf(f.id)).filter(Boolean).map((p) => comp.get(p.id)!));
    const ports = holes.map((f) => portOf(f.id)).filter(Boolean);
    const linked = [...pubs.map((f) => portOf(f.id)).filter(Boolean), ...ports.filter((p) => pubComps.has(comp.get(p.id)!))];
    const loose = ports.filter((p) => !pubComps.has(comp.get(p.id)!) && !rainComps.has(comp.get(p.id)!));
    if (!loose.length) break;
    let best: { from: string; to: string; pts: Vec3[]; len: number } | null = null;
    // 下流端の印のあるまとまりは、下流端のマスからだけ出す
    const downComp = new Map(holes.filter((f) => f.params?.downstream).map((f) => portOf(f.id)).filter(Boolean).map((p) => [comp.get(p.id)!, p.id] as const));
    const from = loose.filter((p) => !downComp.has(comp.get(p.id)!) || downComp.get(comp.get(p.id)!) === p.id);
    for (const u of from) for (const c of linked) {
      if (bad.has(`${u.id}|${c.id}`)) continue;
      if (Math.hypot(u.pos.x - c.pos.x, u.pos.y - c.pos.y) < 1) { bad.add(`${u.id}|${c.id}`); continue; }
      const pts = route(u.pos, c.pos);
      if (!pts) { bad.add(`${u.id}|${c.id}`); continue; }
      const len = pts.reduce((a, p, i) => (i ? a + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);
      if (!best || len < best.len - 1) best = { from: u.id, to: c.id, pts, len };
    }
    if (!best) { notes.push(`外の汚水マス ${loose.length} 個は、建物を避けて${to === 'downstream' ? '下流端のマス' : '公共マス'}へつなぐ道が見つかりませんでした（配管の道具でつないでください）`); break; }
    const before = comp.get(best.from)!;
    const r = addPolyline(net, best.pts, YARD_PIPE, { startNodeId: best.from, endNodeId: best.to });
    if (!r.segmentIds.length) { bad.add(`${best.from}|${best.to}`); continue; }
    net = r.net;
    pipes += r.segmentIds.length;
    connected += ports.filter((p) => comp.get(p.id) === before).length;
  }
  // つないだときだけ知らせる（押し直してつなぐ物が無ければ言わない）
  if (to === 'downstream' && connected) notes.unshift('公共汚水マスが無いので、下水の引込側の汚水マス（配置図の「下水引込へ」の近く・地面の低い方）を下流端にして、外のマスをそこまでつなぎました。公共汚水マスの位置が分かったら「器具」から置き、もう一度「まとめてつなぐ」を押すと下流端から公共ますへつなぎます');
  return { doc: net === doc.network ? doc : { ...doc, network: net }, connected, pipes, notes, to };
}

/** 図面のますへ直接つなぐ器具の、ますからの距離の上限(mm)（すぐ外のますだけ。遠くから引かない） */
export const DIRECT_REACH = 2500;

/**
 * 外の汚水マスの木で、何も流れ込まない上流の端になっている図面のます（自動で置いたマス・公共ます・下流端は除く）
 */
function emptyDrawnManholes(doc: Doc): Fixture[] {
  const out: Fixture[] = [];
  for (const t of buildDrainTrees(doc)) {
    const kids = new Map<string, number>();
    for (const [n, sid] of t.parent) { const s = doc.network.segments[sid]; const p = s.a === n ? s.b : s.a; kids.set(p, (kids.get(p) ?? 0) + 1); }
    for (const n of t.order) {
      if (n === t.root || kids.get(n)) continue;
      const fid = doc.network.nodes[n]?.fixtureId, f = fid ? doc.fixtures[fid] : undefined;
      if (f && SEWAGE_MANHOLES.has(f.type) && !f.params?.auto) out.push(f);
    }
  }
  return out;
}

/**
 * 図面のますに合わせる（2026-11-18 ユーザー指定）: 床下の本管でまとめると、配置図に描かれた汚水ますのうち上流の端のますに
 * 何も流れ込まなくなる（例: トイレのすぐ外のます）。そのますには、すぐ内側（DIRECT_REACH 以内）のいちばん近い器具を
 * 基礎を抜いて直接つなぐ（ほかの器具は今までどおり本管へ）。空になるかは、今までどおりつないだ形を試して確かめる。
 * ここでは組み合わせ（器具の端 → ます）を決めるだけ。本管を通した後で routeDrainsOut(hole) でつなぐ
 * （先につなぐと、その管を前の本管とみなしてほかの器具を枝でつないでしまう）
 */
export function planDirectToDrawn(doc: Doc, rules: DrainRules = {}): { endId: string; holeId: string }[] {
  const ends = openDrainEnds(doc);
  if (ends.length < 2) return [];
  const empty = emptyDrawnManholes(connectYard(routeDrainMain(doc, rules).doc).doc);
  return pairDrawnManholes(empty, ends);
}

/** 器具の端（落とした立て管の下）とその系統（トイレは sewage） */
type DrainEnd = { node: { id: string; pos: { x: number; y: number } }; seg: { system: string } };
/**
 * 空になる図面のます × 器具の端 の組を決める（純関数）。DIRECT_REACH 以内の組を近い順に、ますも器具も 1 回ずつ
 * （ますごとに順に取ると、先のますが後のますのすぐ内側の器具を取ってしまう）。ほぼ同じ近さ（100mm 以内）なら汚水（トイレ）を先に。
 * 本管へ残る器具が無くならないよう、少なくとも 1 つは残す
 */
export function pairDrawnManholes(holes: { id: string; x: number; y: number }[], ends: DrainEnd[]): { endId: string; holeId: string }[] {
  const TIE_MM = 100;
  const cands = holes.flatMap((h) => ends.map((e) => ({ h, e, d: Math.hypot(e.node.pos.x - h.x, e.node.pos.y - h.y) }))).filter((c) => c.d <= DIRECT_REACH)
    .sort((a, b) => (Math.abs(a.d - b.d) > TIE_MM ? a.d - b.d : Number(b.e.seg.system === 'sewage') - Number(a.e.seg.system === 'sewage') || a.d - b.d));
  const out: { endId: string; holeId: string }[] = [];
  const usedEnd = new Set<string>(), usedHole = new Set<string>();
  for (const c of cands) {
    if (ends.length - usedEnd.size < 2) break;
    if (usedEnd.has(c.e.node.id) || usedHole.has(c.h.id)) continue;
    usedEnd.add(c.e.node.id);
    usedHole.add(c.h.id);
    out.push({ endId: c.e.node.id, holeId: c.h.id });
  }
  return out;
}

/** 決めた組み合わせで、器具の端を図面のますへ直接つなぐ。つなげなかった端は残す（あとで本管へ） */
function connectDirect(doc: Doc, plan: { endId: string; holeId: string }[], rules: DrainRules): { doc: Doc; pairs: { fixtureId: string; manholeId: string }[]; sleeves: number } {
  let cur = doc, sleeves = 0;
  const pairs: { fixtureId: string; manholeId: string }[] = [];
  for (const p of plan) {
    const e = openDrainEnds(cur).find((x) => x.node.id === p.endId);
    if (!e) continue;
    const r = routeDrainsOut(cur, MANHOLE_OFFSET, rules, { ends: [e], hole: p.holeId });
    if (!r.pipes) continue;
    const top = cur.network.nodes[e.seg.a === e.node.id ? e.seg.b : e.seg.a];
    cur = r.doc;
    sleeves += r.sleeves;
    if (top.fixtureId) pairs.push({ fixtureId: top.fixtureId, manholeId: p.holeId });
  }
  return { doc: cur, pairs, sleeves };
}

/** 通気弁を付ける器具（キャビネットの中に付けられるもの） */
const VENT_FIXTURES = new Set<FixtureType>(['kitchen', 'washbasin']);
/** トラップから 300mm 以内（メーカーの施工説明）: 排水口から下へ 150mm にチーズ、横へ出して上へ 300mm で通気弁 */
const VENT_TEE = 150, VENT_UP = 300;
/** 横へ出す長さの候補と、ほかの管・接続口から離す距離（管の芯どうし） */
const VENT_OUTS = [100, 150, 200], VENT_GAP = 80;

/** 線分 p-q と点 r の距離（3D） */
const pointSeg3 = (r: Vec3, p: Vec3, q: Vec3) => closestPoints(p, q, r, { ...r, x: r.x + 1e-6 }).dist;

/**
 * キッチン・洗面台の排水口の下に通気弁。排水が外へつながっている（落とした立て管の下が続いている）ときだけ。
 * 横へ出す向きは、給水・給湯の管や接続口に重ならない向きを選ぶ。もう付いていれば足さない
 */
export function addVentValves(doc: Doc): { doc: Doc; valves: number; notes: string[] } {
  let net = doc.network;
  let valves = 0;
  const notes: string[] = [];
  for (const f of Object.values(doc.fixtures)) {
    if (!VENT_FIXTURES.has(f.type)) continue;
    const port = portNodes(net, f.id).find((n) => n.portId === 'drain');
    const seg = port && segmentsAt(net, port.id)[0];
    if (!port || !seg) continue;
    // もう通気の管がついている（排水口から 2 つ先まで）
    const near = new Set([port.id]);
    for (let i = 0; i < 2; i++) for (const n of [...near]) for (const s of segmentsAt(net, n)) { near.add(s.a); near.add(s.b); }
    if ([...near].some((n) => segmentsAt(net, n).some((s) => s.system === 'vent'))) continue;
    const o = net.nodes[seg.a === port.id ? seg.b : seg.a];
    // 外へつながっていない排水は、あとで「排水を外の桝までつなぐ」が落とした立て管を見つけられるよう、そのままにする
    if (segmentsAt(net, o.id).length < 2) { notes.push(`${f.type === 'kitchen' ? 'キッチン' : '洗面台'}の排水がまだ外へつながっていないので、通気弁は付けていません`); continue; }
    const L = Math.hypot(o.pos.x - port.pos.x, o.pos.y - port.pos.y, o.pos.z - port.pos.z);
    if (L < 40) continue;
    const t = Math.min(VENT_TEE, L / 2) / L;
    const at = { x: port.pos.x + (o.pos.x - port.pos.x) * t, y: port.pos.y + (o.pos.y - port.pos.y) * t, z: port.pos.z + (o.pos.z - port.pos.z) * t };
    // 横へ出す向き: 器具の右・左・奥・手前の順に、給水・給湯などの管と接続口から VENT_GAP 以上離れる所
    const p0 = localToPlan(f, 0, 0);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => { const q = localToPlan(f, dx, dy); return { x: q.x - p0.x, y: q.y - p0.y }; });
    const others = Object.values(net.segments).filter((s) => s.id !== seg.id);
    const otherPorts = portNodes(net, f.id).filter((n) => n.id !== port.id).map((n) => n.pos);
    let path: Vec3[] | null = null;
    for (const out of VENT_OUTS) {
      for (const d of dirs) {
        const side = { x: at.x + d.x * out, y: at.y + d.y * out, z: at.z };
        const top = { ...side, z: side.z + VENT_UP };
        const legs: [Vec3, Vec3][] = [[{ x: at.x + d.x * 40, y: at.y + d.y * 40, z: at.z }, side], [side, top]];
        const clear = legs.every(([a, c]) => others.every((s) => closestPoints(a, c, net.nodes[s.a].pos, net.nodes[s.b].pos).dist >= VENT_GAP)
          && otherPorts.every((r) => pointSeg3(r, a, c) >= VENT_GAP));
        if (clear) { path = [at, side, top]; break; }
      }
      if (path) break;
    }
    if (!path) { notes.push(`${f.type === 'kitchen' ? 'キッチン' : '洗面台'}の通気弁は、ほかの管と重ならない向きが無いので付けていません`); continue; }
    const sp = splitSegment(net, seg.id, at);
    const r = addPolyline(sp.net, [sp.net.nodes[sp.nodeId].pos, path[1], path[2]], { system: 'vent', diameter: seg.diameter, material: seg.material }, { startNodeId: sp.nodeId });
    const top = r.nodeIds[r.nodeIds.length - 1];
    // チーズは排水と通気の分岐（部品は確定。積算の要確認にしない）、先は通気弁
    net = { ...r.net, nodes: { ...r.net.nodes, [sp.nodeId]: { ...r.net.nodes[sp.nodeId], fitting: { type: 'tee', degree: 3 } }, [top]: { ...r.net.nodes[top], fitting: { type: 'aav', degree: 1 } } } };
    valves++;
  }
  return { doc: valves ? { ...doc, network: net } : doc, valves, notes };
}

export type AutoConnectResult = {
  doc: Doc;
  dropped: number; drains: number; newManholes: number; yard: number; supplies: number; headers: number; valves: number; vents: number;
  /** 図面のますへ直接つないだ器具 */
  direct: { fixtureId: string; manholeId: string }[];
  /** 画面に出す知らせ（順に） */
  summary: string[];
  /** 使う人に聞くこと（ヘッダーを置くか など）。無ければ空 */
  questions: Question[];
};

/** まとめてつなぐ（1〜5）。何度呼んでも増えない */
export function autoConnect(doc: Doc, opts: { drainRules?: DrainRules; burial?: number; dropDepth?: number; headers?: HeaderMode; /** false: 図面のますへ直接つながない（比べる用） */ directToDrawn?: boolean } = {}): AutoConnectResult {
  // headers: 'avoid' を渡すと従来の形（ヘッダーを足さず分岐でつなぎ、通せない所があるときだけ聞く）
  // 給水・給湯は初期設定でヘッダー工法（2026-11-14 ユーザー指定: 実際の工事に多い、器具ごとに PB を引く形）
  const headers = opts.headers ?? 'use';
  const summary: string[] = [];
  // 上の階の器具も 1 階の床下まで立て管で下ろす（床下の本管・ヘッダーからつなぐ）
  const d1 = dropFixturePipes(doc, opts.dropDepth, undefined, { toLowest: true });
  const rules = opts.drainRules ?? {};
  // 図面のますのうち本管でまとめると空になる上流の端のますへ、すぐ内側の器具を直接（組み合わせを先に決める）
  const plan = opts.directToDrawn === false ? [] : planDirectToDrawn(d1.doc, rules);
  // 床下は φ100 の本管にまとめ、公共マスに近い側から 1 か所で外へ（外のマスはその出口から）。直接つなぐ器具は入れない
  const main = routeDrainMain(d1.doc, rules, { skip: new Set(plan.map((p) => p.endId)) });
  const dm = connectDirect(main.doc, plan, rules);
  // 直接つなげなかった器具は、通した本管へ枝で
  const rest = dm.pairs.length < plan.length ? routeDrainMain(dm.doc, rules) : null;
  const d2: typeof main = rest ? { ...main, doc: rest.doc, pipes: main.pipes + rest.pipes, skipped: main.skipped + rest.skipped, sleeves: main.sleeves + rest.sleeves + dm.sleeves } : { ...main, doc: dm.doc, sleeves: main.sleeves + dm.sleeves };
  const d3 = connectYard(d2.doc);
  const s = routeSupplies(d3.doc, { headers, ...(opts.burial !== undefined ? { burial: opts.burial } : {}) });
  const d4 = s.error ? d3.doc : s.doc;
  const v = addVentValves(d4);
  if (d1.pipes) summary.push(`器具の真下に配管を ${d1.pipes} 本落としました`);
  if (d1.upper) summary.push(`${[...d1.upper.keys()].sort((a, b) => a - b).join('・')} 階の器具 ${[...d1.upper.values()].reduce((a, b) => a + b, 0)} 個は、真下に 1 階の床下まで立て管で下ろしました（床下の本管・ヘッダーからつなぎます。実際はパイプスペース・壁の中を通すので、立て管の位置を確かめてください）`);
  if ((d2.main === 'new' || d2.main === 'joined') && d2.notes.length) summary.push(`${d2.notes.join('。')}${d2.manholes ? `（マスを新しく ${d2.manholes} 個）` : ''}${d2.sleeves ? `・基礎の貫通 ${d2.sleeves} か所` : ''}`);
  else if (d2.pipes) summary.push(`排水 ${d2.pipes} 本を床下から外の汚水マスへ出しました${d2.manholes ? `（マスを新しく ${d2.manholes} 個）` : ''}${d2.sleeves ? `・基礎の貫通 ${d2.sleeves} か所` : ''}`, ...d2.notes);
  if (dm.pairs.length) summary.push(`図面のますに合わせて、${dm.pairs.map((p) => FIXTURE_CATALOG[d1.doc.fixtures[p.fixtureId].type].label).join('・')}の排水は床下の本管に入れず、すぐ外の汚水マスへ基礎を抜いて直接つなぎました（本管にまとめると、そのますに何も流れ込まなくなるため）`);
  if (d2.skipped) summary.push(`排水 ${d2.skipped} 本は外へ出す出口を決められませんでした`);
  if (d3.connected) summary.push(`外の汚水マス ${d3.connected} 個を${d3.to === 'downstream' ? '下流端のマス' : '公共汚水マス'}までつなぎました（勾配・曲がりのマスは自動）`);
  summary.push(...d3.notes);
  if (s.error) summary.push(`給水・給湯: ${s.error}`);
  else if (s.pipes || s.headers) {
    const how = s.headers ? `ヘッダーでつなぎました（ヘッダーを ${s.headers} 台）` : headers === 'avoid' ? '床下で枝分かれ（チーズ）させてつなぎました（ヘッダーは使っていません）' : 'ヘッダーでつなぎました';
    summary.push(`給水 ${s.connected.water} 本・お湯 ${s.connected.hot} 本を${how}${s.valves ? `・止水栓 ${s.valves} 個` : ''}`);
  }
  if (!s.error) summary.push(...s.notes);
  if (v.valves) summary.push(`通気弁を ${v.valves} 個（キッチン・洗面台の排水口の下）`);
  summary.push(...v.notes);
  return {
    doc: v.doc,
    dropped: d1.pipes, drains: d2.pipes + dm.pairs.length, newManholes: d2.manholes, yard: d3.connected, direct: dm.pairs,
    supplies: s.error ? 0 : s.pipes, headers: s.error ? 0 : s.headers, valves: s.error ? 0 : s.valves, vents: v.valves,
    summary,
    questions: [s.needHeader ? headerQuestion(s.needHeader) : null].filter((q): q is Question => !!q),
  };
}
