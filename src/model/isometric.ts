/**
 * アイソメ図（立面図・展開図）の計算モデル。配管の 3D 座標を等角投影して、
 * 区間ごとの線（管種口径×長さ）と器具・マスの点（名前・高さ）にする。沖縄市の申請図面の「立面図（展開図）」と同じ見せ方。
 * 単位は mm（投影後も mm）。描画側で用紙に収まるように縮める（NO SCALE）。
 */
import type { Doc } from './doc';
import { floorById } from './building';
import { FIXTURE_CATALOG, isHeader, isManhole, type FixtureType } from './fixtures';
import type { MunicipalityProfile } from './municipality';
import type { ProfileModel } from './profileDrawing';
import type { SystemType, Vec3 } from './network';
import { isDrain } from './slope';
import { drawingMaterial } from './materials';
import { resolveIntake, serviceLenText } from './waterIntake';
import { buildSupplyTree } from './hydraulics/supplyTree';

export type IsoKind = 'water' | 'drain';
/** spec: 管種口径（VU50）、len: 長さ（m 1 桁）。main: 両端が桝（桝どうしの本管） */
export type IsoLine = { segId: string; x1: number; y1: number; x2: number; y2: number; label: string; system: SystemType; existing?: boolean; spec?: string; len?: string; main?: boolean; /** 道路の中の配水管（黒・端に切断記号。名前は描画側で付ける） */ publicMain?: boolean; /** 両端の点の ID と長さ(mm)（同じ管の続きをまとめて書くため） */ a?: string; b?: string; lenMm?: number };
export type IsoPoint = { nodeId: string; x: number; y: number; label: string; /** 器具の種類（記号の選択用） */ type?: FixtureType; height?: string; isPublic?: boolean; isManhole?: boolean; existing?: boolean; /** サドル分水栓 */ tapping?: boolean; /** 名前の下に黒で書く 2 行目（分水栓の「HIVP50×20」） */ sub?: string; /** 配管の途中のバルブ（止水栓）。給水の図では文字を書かず、記号と凡例で示す */ valve?: boolean; /** 器具英字（A〜・量水器 W・ヘッダー X・分水栓 Z。様式が fixtureLetters のときだけ） */ letter?: string; /** 給湯器: 図に出ている接続口の位置（箱を描く幅に使う） */ ports?: { x: number; y: number }[] };
export type IsoModel = { kind: IsoKind; lines: IsoLine[]; points: IsoPoint[]; /** 給水の図: 管が上の階の床を貫く所（黒い楕円を描く） */ slabMarks?: { x: number; y: number }[]; /** 取出しを描いたとき、メーター注記枠に使う口径 */ intake?: { serviceDiameter: number }; /** 器具の接続口・バルブの点の ID（代表の点だけの points と違い全部。管をまとめるときにここで切る） */ fixed?: string[]; bounds: { minX: number; minY: number; maxX: number; maxY: number } };

/** 間隔のならし: 隣り合う位置の間隔を 全体の 1/SPREAD_MIN 以上に広げる。長い間隔を縮めるのは 全体の 1/SPREAD_MAX まで */
const SPREAD_MIN = 60, SPREAD_MAX = 6;
/** これ以下の位置の差(mm)は、描いたときのわずかなずれとして広げない */
const SPREAD_TOL = 8;
const COS30 = Math.cos(Math.PI / 6), SIN30 = 0.5;

/** 等角投影。x は右下がり、y（奥行き）は左下がり、z は上。画面の y は下向き */
export function isoProject(p: Vec3): { x: number; y: number } {
  return { x: (p.x - p.y) * COS30, y: (p.x + p.y) * SIN30 - p.z };
}

/**
 * 1 方向の位置を「間隔をならす」写像にする（NO SCALE の系統図用）。
 * 隣り合う位置の間隔が lo より狭ければ lo に広げ、hi より広ければ hi に縮める。順番は変えない（単調）ので、
 * 軸に平行な管は平行のまま、つながり方も変わらない。tol 以下の差（描いたときのわずかなずれ）は動かさず、
 * tol〜2×tol はなだらかに広げる（少しのずれが急に大きな段にならないように）。
 */
export function spreadAxis(values: number[], lo: number, hi: number, tol = SPREAD_TOL): (v: number) => number {
  const vs = [...new Set(values)].sort((a, b) => a - b);
  if (vs.length < 2) return (v) => v;
  const out = [vs[0]];
  for (let i = 1; i < vs.length; i++) {
    const g = vs[i] - vs[i - 1];
    // g ≤ tol: そのまま。tol〜2tol: g から lo へなだらかに。それ以上: lo 以上 hi 以下
    const wide = Math.max(lo, g);
    out.push(out[i - 1] + (g <= tol ? g : Math.min(hi, g < 2 * tol ? g + (wide - g) * ((g - tol) / tol) : wide)));
  }
  return (v) => {
    if (v <= vs[0]) return out[0] + (v - vs[0]);
    for (let i = 1; i < vs.length; i++) if (v <= vs[i]) return out[i - 1] + ((v - vs[i - 1]) / (vs[i] - vs[i - 1])) * (out[i] - out[i - 1]);
    return out[out.length - 1] + (v - vs[vs.length - 1]);
  };
}

const inKind = (kind: IsoKind, s: SystemType) => (kind === 'water' ? s === 'water' || s === 'hotWater' : isDrain(s));

/** lengthOf: 区間の長さ（mm）。竣工図では実測長を渡す。既定は配管の 3D の長さ */
/** 器具英字に使う文字（W・X・Y・Z は量水器・ヘッダー・分水栓のために空けておく） */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUV';
/** i 番目（0 始まり）の器具英字: A..V、続きは AA, AB… */
export function fixtureLetterSeq(i: number): string {
  const n = LETTERS.length;
  if (i < n) return LETTERS[i];
  return LETTERS[Math.min(n, Math.floor(i / n)) - 1] + LETTERS[i % n];
}

/** 丸数字（①〜⑳） */
const circledNo = (n: number) => (n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`);

/**
 * 南風原町の配管立図の桝の書き方: 「① H=410」（縦断図の NO.n と同じ番号）、落差は「H=600-1280」、公共は「既設公共汚水桝 H=1100」。
 * 縦断図のモデル（本線・枝）から 点の ID → 文字 を作る
 */
export function isoManholeLabels(models: ProfileModel[], opts: { accepted?: boolean } = {}): Record<string, string> {
  const out: Record<string, string> = {};
  // 受理図（夢設備）の書き方: 「① H＝410」と全角の＝、公共は深さを m で「既設公共汚水桝 H＝1.100」
  const eq = opts.accepted ? '＝' : '=';
  for (const m of models) for (const n of m.nodes) {
    if (!n.manhole || out[n.nodeId]) continue;
    const h = n.manhole.isPublic && opts.accepted ? (n.manhole.depth / 1000).toFixed(3)
      : n.manhole.depthIn !== undefined ? `${Math.round(n.manhole.depthIn)}-${Math.round(n.manhole.depth)}` : `${Math.round(n.manhole.depth)}`;
    const no = /^NO\.(\d+)/.exec(n.manhole.name ?? '');
    out[n.nodeId] = n.manhole.isPublic ? `${n.existing ? '既設' : '新設'}${n.manhole.label.replace('マス', '桝')} H${eq}${h}` : no ? `${circledNo(Number(no[1]))} H${eq}${h}` : `${n.manhole.label} H${eq}${h}`;
  }
  return out;
}

/** 受理された配管立図の器具の呼び方（南風原町の実物: 流し台・洗面器・UB） */
const ACCEPTED_DRAIN_NAME: Partial<Record<FixtureType, string>> = { kitchen: '流し台', washbasin: '洗面器', bathtub: 'UB' };

/** manholeLabels: 桝の点の ID → 図に書く文字（isoManholeLabels）。無ければ桝の種類名 */
export function buildIsometric(doc: Doc, kind: IsoKind, profile: MunicipalityProfile, opts: { lengthOf?: (segId: string) => number; manholeLabels?: Record<string, string>; /** 給水の図で、混んだ所を広げ長い直線を縮める（既定 true。長さの数字は実寸のまま）。false で実寸の比のまま */ spread?: boolean } = {}): IsoModel {
  const net = doc.network;
  // 給水の図は NO SCALE の系統図として、間隔をならしてから投影する。
  // ヘッダーの出口のように数 cm おきに並ぶ管が 1 本に重なって見えるのを防ぎ、長い直線を縮めたぶん全体を大きく描ける
  let place = (p: Vec3): Vec3 => p;
  if (kind === 'water' && opts.spread !== false) {
    const ps: Vec3[] = [];
    for (const s of Object.values(net.segments)) if (inKind(kind, s.system)) for (const id of [s.a, s.b]) if (net.nodes[id]) ps.push(net.nodes[id].pos);
    if (ps.length) {
      const ext = (f: (p: Vec3) => number) => Math.max(...ps.map(f)) - Math.min(...ps.map(f));
      const E = Math.max(ext((p) => p.x), ext((p) => p.y), ext((p) => p.z), 1);
      const lo0 = E / SPREAD_MIN;
      // 広げたぶんだけ、長い直線を縮めて元の大きさに収める（広げる所が無ければ何も変えない）。縮めすぎない下限は 全体の 1/SPREAD_MAX
      const axis = (f: (p: Vec3) => number) => {
        const vs = ps.map(f), span = ext(f);
        const tot = (l: number, hi: number) => { const m = spreadAxis(vs, l, hi); return m(Math.max(...vs)) - m(Math.min(...vs)); };
        // 位置の数が多い方向は、広げる幅を控える（長い直線をいちばん縮めても元の 1.25 倍に収まるまで）。
        // 広げすぎると全体が小さく描かれて、かえって見にくくなる
        let lo = lo0;
        const room = Math.max(span, E / 4) * 1.25;
        for (let i = 0; i < 40 && tot(lo, E / SPREAD_MAX) > room; i++) lo *= 0.85;
        const total = (hi: number) => tot(lo, hi);
        if (total(Infinity) <= span + 1e-6) return spreadAxis(vs, lo, Infinity);
        let a = E / SPREAD_MAX, b = Math.max(span, a);
        if (total(a) < span) for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (total(m) > span) b = m; else a = m; }
        return spreadAxis(vs, lo, a);
      };
      const mx = axis((p) => p.x), my = axis((p) => p.y), mz = axis((p) => p.z);
      place = (p) => ({ x: mx(p.x), y: my(p.y), z: mz(p.z) });
    }
  }
  const project = (p: Vec3) => isoProject(place(p));
  void profile; // 今は体裁に依存しない（将来 記号などに使う）
  const lines: IsoLine[] = [];
  const used = new Set<string>();
  for (const s of Object.values(net.segments)) {
    if (!inKind(kind, s.system)) continue;
    const a = net.nodes[s.a], b = net.nodes[s.b];
    if (!a || !b) continue;
    const pa = project(a.pos), pb = project(b.pos);
    const len = opts.lengthOf ? opts.lengthOf(s.id) : Math.hypot(b.pos.x - a.pos.x, b.pos.y - a.pos.y, b.pos.z - a.pos.z);
    const spec = `${drawingMaterial(s.material) || (isDrain(s.system) ? 'VU' : 'HI')}${s.diameter}`, lenText = (len / 1000).toFixed(1);
    const isMh = (nid: string) => { const f = net.nodes[nid]?.fixtureId ? doc.fixtures[net.nodes[nid].fixtureId!] : undefined; return !!f && isManhole(f.type); };
    lines.push({ segId: s.id, x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, label: `${spec}×${lenText}`, spec, len: lenText, a: s.a, b: s.b, lenMm: len, ...(isMh(s.a) && isMh(s.b) ? { main: true } : {}), system: s.system, ...(s.existing ? { existing: true } : {}) });
    used.add(s.a); used.add(s.b);
  }
  const points: IsoPoint[] = [];
  // 接続口が複数の器具は、カタログの最初の接続口（メーターなら入口）を代表にする（接続順に依存しない）
  const portIndex = (nodeId: string) => {
    const n = net.nodes[nodeId];
    const fx = n.fixtureId ? doc.fixtures[n.fixtureId] : undefined;
    return fx ? FIXTURE_CATALOG[fx.type].ports.findIndex((p) => p.id === n.portId) : 0;
  };
  const ordered = [...used].sort((p, q) => portIndex(p) - portIndex(q));
  const doneFixture = new Set<string>();
  for (const id of ordered) {
    const n = net.nodes[id];
    const fx = n.fixtureId ? doc.fixtures[n.fixtureId] : undefined;
    if (!fx) {
      if (n.kind === 'valve') { const p = project(n.pos); points.push({ nodeId: id, x: p.x, y: p.y, label: 'バルブ', valve: true }); }
      continue;
    }
    if (doneFixture.has(fx.id)) continue;
    doneFixture.add(fx.id);
    const p = project(n.pos);
    const fl = floorById(doc.building, fx.floorId);
    const mh = isManhole(fx.type);
    // ヘッダーは配管をつないだ出口の数を付ける（給水ヘッダー6P）
    const label = isHeader(fx.type)
      ? `${FIXTURE_CATALOG[fx.type].label}${Object.values(doc.network.nodes).filter((m) => m.fixtureId === fx.id && m.portId?.startsWith('out') && Object.values(doc.network.segments).some((s) => s.a === m.id || s.b === m.id)).length}P`
      : (mh && opts.manholeLabels?.[id]) || (kind === 'drain' && profile.paper.acceptedStyle && !mh ? fx.params?.label?.trim() || ACCEPTED_DRAIN_NAME[fx.type] : undefined) || FIXTURE_CATALOG[fx.type].label;
    points.push({
      nodeId: id, x: p.x, y: p.y, label, type: fx.type,
      ...(mh ? { isManhole: true, isPublic: fx.type.startsWith('public') } : { height: ((n.pos.z - (fl?.elevation ?? 0)) / 1000).toFixed(1) }),
      ...(fx.params?.existing ? { existing: true } : {}),
      ...(kind === 'water' && fx.type === 'waterHeater' ? { ports: [...used].filter((nid) => net.nodes[nid].fixtureId === fx.id).map((nid) => project(net.nodes[nid].pos)) } : {}),
    });
  }
  // 床貫通（実物: 2 階への立ち上がりが床を貫く所に黒い楕円）。いちばん下の階を除く各階の床の高さを、下から届く管ごとに 1 つ。
  // 床の高さで分かれた立て管は、下からの管の端だけを数える（上へ出る管は min が床の高さなので数えない）
  const slabMarks: { x: number; y: number }[] = [];
  if (kind === 'water') {
    const slabs = [...doc.building.floors].sort((p, q) => p.elevation - q.elevation).slice(1).map((f) => f.elevation);
    const seen = new Set<string>();
    for (const s of Object.values(net.segments)) {
      if (!inKind(kind, s.system)) continue;
      const A = net.nodes[s.a]?.pos, B = net.nodes[s.b]?.pos;
      if (!A || !B) continue;
      const lo = Math.min(A.z, B.z), hi = Math.max(A.z, B.z);
      for (const e of slabs) {
        if (!(lo < e - 1 && hi >= e - 1)) continue;
        const t = Math.max(0, Math.min(1, (e - A.z) / (B.z - A.z)));
        const P = { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, z: A.z + (B.z - A.z) * t };
        const key = `${Math.round(P.x)},${Math.round(P.y)},${Math.round(P.z)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // 描く線（両端を投影して結んだ直線）の上に置く。ならしは軸ごとなので、斜めの管の途中の点を投影すると線から外れることがある
        const pa = project(A), pb = project(B);
        slabMarks.push({ x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t });
      }
    }
  }
  // 取出し（配水管・サドル分水栓・引込）: 給水の図で、取出しが決まり量水器が図に出ているときだけ足す。
  // 線の長さは見栄え（NO SCALE。全体の 0.35 倍）、文字の長さだけ実長。向きは実際の方位の投影
  let intake: { serviceDiameter: number } | undefined;
  if (kind === 'water') {
    const r = resolveIntake(doc, profile);
    const meterFx = Object.values(doc.fixtures).find((f) => f.type === 'waterMeter');
    const meterPt = meterFx && points.find((q) => net.nodes[q.nodeId]?.fixtureId === meterFx.id);
    if (!('reason' in r) && meterPt) {
      const xs0 = [...lines.flatMap((l) => [l.x1, l.x2]), ...points.map((q) => q.x)];
      const ys0 = [...lines.flatMap((l) => [l.y1, l.y2]), ...points.map((q) => q.y)];
      const E = Math.max(Math.max(...xs0) - Math.min(...xs0), Math.max(...ys0) - Math.min(...ys0), 1000);
      const L = Math.min(8000, Math.max(1200, E * 0.35));
      const unit2 = (v: { x: number; y: number }) => { const p2 = isoProject({ ...v, z: 0 }); const n = Math.hypot(p2.x, p2.y); return n > 1e-6 ? { x: p2.x / n, y: p2.y / n } : undefined; };
      const [A, B] = r.mainLine;
      const roadDir = unit2({ x: B.x - A.x, y: B.y - A.y }) ?? { x: 1, y: 0 };
      // 引込の向き: 量水器→分水栓の実方向。零（真上）なら道路と直角の向き
      const dir = unit2({ x: r.tap.x - r.meter.x, y: r.tap.y - r.meter.y }) ?? unit2({ x: -(B.y - A.y), y: B.x - A.x }) ?? { x: -1, y: 0 };
      const tapP = { x: meterPt.x + dir.x * L, y: meterPt.y + dir.y * L };
      const half = L * 0.45;
      lines.push({ segId: '_intakeService', x1: tapP.x, y1: tapP.y, x2: meterPt.x, y2: meterPt.y, label: `${r.service.material}${r.service.diameter}×${serviceLenText(r.serviceLenMm)}`, spec: `${r.service.material}${r.service.diameter}`, system: 'water' });
      lines.push({ segId: '_intakeMain', x1: tapP.x - roadDir.x * half, y1: tapP.y - roadDir.y * half, x2: tapP.x + roadDir.x * half, y2: tapP.y + roadDir.y * half, label: '', spec: `${r.main.material}φ${r.main.diameter}`, system: 'water', publicMain: true });
      points.push({ nodeId: '_tap', x: tapP.x, y: tapP.y, label: 'サドル分水栓', sub: `${r.main.material}${r.main.diameter}×${r.service.diameter}`, tapping: true });
      intake = { serviceDiameter: r.service.diameter };
    }
  }
  // 器具英字（糸満市・八重瀬町の様式）: 量水器 W・ヘッダー X・分水栓 Z、ほかの器具は A, B, C…。
  // 器具の順は水理計算書（calcSupply）の器具の記号と同じ順（給水の木の深さ優先）にして、同じ提出書類の中で A が別の器具を指さないようにする。
  // 木に入らない器具（給湯だけの器具など）はその後ろに 階の高さ→図の左→上 の順
  if (kind === 'water' && profile.water?.fixtureLetters) {
    const tree = buildSupplyTree(doc);
    const calcOrder = new Map<string, number>();
    if (!('error' in tree)) tree.outlets.forEach((o, i) => { if (!calcOrder.has(o.fixtureId)) calcOrder.set(o.fixtureId, i); });
    const rank = (q: IsoPoint) => calcOrder.get(net.nodes[q.nodeId]?.fixtureId ?? '') ?? Infinity;
    const elev = (q: IsoPoint) => { const f = doc.fixtures[net.nodes[q.nodeId]?.fixtureId ?? '']; return floorById(doc.building, f?.floorId ?? '')?.elevation ?? 0; };
    const others: IsoPoint[] = [];
    for (const q of points) {
      if (q.tapping) q.letter = 'Z';
      else if (q.type === 'waterMeter') q.letter = 'W';
      else if (q.type && isHeader(q.type)) q.letter = 'X';
      else if (q.type && !q.isManhole) others.push(q);
    }
    others.sort((a, b) => (rank(a) === rank(b) ? 0 : rank(a) < rank(b) ? -1 : 1) || elev(a) - elev(b) || a.x - b.x || a.y - b.y || (a.nodeId < b.nodeId ? -1 : 1));
    others.forEach((q, i) => { q.letter = fixtureLetterSeq(i); });
  }
  const xs = [...lines.flatMap((l) => [l.x1, l.x2]), ...points.map((p) => p.x)];
  const ys = [...lines.flatMap((l) => [l.y1, l.y2]), ...points.map((p) => p.y)];
  const bounds = xs.length ? { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const fixed = [...used].filter((id) => !!net.nodes[id].fixtureId || net.nodes[id].kind === 'valve');
  return { kind, lines, points, fixed, bounds, ...(intake ? { intake } : {}), ...(slabMarks.length ? { slabMarks } : {}) };
}
