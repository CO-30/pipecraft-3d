/**
 * 設備機器（器具）。平面位置・回転・所属階を持ち、接続口は配管ネットワークのノード
 * （kind 'fixture'・fixedKind・fixtureId/portId）として表す。配管の始点・終点にそのまま使える。
 * 器具の移動・回転は接続口ノードを動かす（つながった配管の端も追従）。削除しても配管は消さない。
 */
import type { Building, Floor } from './building';
import { floorById } from './building';
import type { Doc, SiteSettings } from './doc';
import { groundAt } from './ground';
import { newId } from './id';
import { dist, moveNode, normalize, segmentsAt, type Network, type SystemType, type Vec3 } from './network';

export type FixtureType =
  | 'toilet' | 'washbasin' | 'handWash' | 'kitchen' | 'bathtub' | 'shower' | 'washer' | 'waterHeater'
  | 'waterMeter' | 'pump' | 'panel' | 'outlet' | 'light' | 'aircon'
  | 'faucet' | 'mixFaucet' | 'outdoorFaucet' | 'roofTank'
  | 'waterHeader' | 'hotWaterHeader'
  | 'manholeSewage' | 'manholeRain' | 'manholeTrap' | 'manholeInvert' | 'publicSewage' | 'publicRain';
export type Rotation = 0 | 90 | 180 | 270;
/** マスの個別設定。diameter: 口径(mm、既定 300)、shape: 丸/角、invertZ: 管底高(mm、絶対。既定 GL−600) */
export type FixtureParams = { diameter?: number; shape?: 'round' | 'square'; invertZ?: number; /** 既設（申請図面では青） */ existing?: boolean; /** 落差桝: 流入側の管底が流出側（invertZ）より高い分(mm) */ drop?: number; /** 管底を手で固定（自動計算で変えない） */ invertPin?: boolean; /** 自動で置いたマス */ auto?: boolean;
  /** 下流端（公共ますが無い汚水の系統で、下水の引込側のマス。配置図の「下水引込へ」・自動でつなぐときに決める） */ downstream?: boolean;
  /** 設置面の床からの高さ(mm、負は床下)。ヘッダーなどを床下に置くとき。未設定はカタログの高さ */ mountZ?: number;
  /** 図面に書く名前（「手洗器」「エコ給湯」など建築図の呼び方。未設定は種類ごとの図面の名前） */ label?: string };
export type Fixture = { id: string; floorId: string; type: FixtureType; x: number; y: number; rotation: Rotation; params?: FixtureParams };

/**
 * ネジでつなぐ接続口の継手。給水・給湯の器具接続は配管側がネジ（シールテープを巻く）になる。
 * faucetElbow=給水栓用エルボ（壁付の水栓・止水栓）、faucetSocket=給水栓用ソケット（立水栓）、threadSocket=バルブ用ソケット（給湯器・メーター・ポンプ）
 */
export type ThreadFitting = 'faucetElbow' | 'faucetSocket' | 'threadSocket';
export type PortDef = { id: string; system: SystemType; diameter: number; dx: number; dy: number; dz: number; label: string; thread?: ThreadFitting };
/** size: 幅(w)・奥行(d)・高さ(h)。base: 床からの設置高さ（'ceiling' は天井面から吊り下げ、'roof' はその階の上の面＝屋上に載せる） */
export type FixtureDef = { label: string; size: { w: number; d: number; h: number }; base: number | 'ceiling' | 'roof'; ports: PortDef[] };

/** 給水・給湯の接続口は既定で給水栓用エルボ（ネジ）。thread=null でネジなし（接着の器具接続継手） */
const P = (id: string, system: SystemType, diameter: number, dx: number, dy: number, dz: number, label: string, thread?: ThreadFitting | null): PortDef => {
  const t = thread === null ? undefined : thread ?? (system === 'water' || system === 'hotWater' ? 'faucetElbow' : undefined);
  return { id, system, diameter, dx, dy, dz, label, ...(t ? { thread: t } : {}) };
};

/** 器具カタログ（簡易形状。局所座標: 中心原点、dx=幅方向、dy=奥行方向(+が壁側)、dz=設置面から上） */
export const FIXTURE_CATALOG: Record<FixtureType, FixtureDef> = {
  toilet: { label: 'トイレ', size: { w: 400, d: 700, h: 800 }, base: 0, ports: [P('water', 'water', 13, 150, 300, 150, '給水'), P('sewage', 'sewage', 75, 0, 50, 0, '汚水')] },
  washbasin: { label: '洗面台', size: { w: 750, d: 500, h: 850 }, base: 0, ports: [P('water', 'water', 13, -100, 200, 500, '給水'), P('hot', 'hotWater', 13, 100, 200, 500, '給湯'), P('drain', 'drain', 40, 0, 200, 350, '排水')] },
  // トイレの中の小さな手洗い（水だけ。2026-12-23 受理された実物）
  handWash: { label: '手洗器', size: { w: 300, d: 250, h: 800 }, base: 0, ports: [P('water', 'water', 13, 50, 80, 500, '給水'), P('drain', 'drain', 40, -50, 80, 350, '排水')] },
  kitchen: { label: 'キッチン', size: { w: 2550, d: 650, h: 850 }, base: 0, ports: [P('water', 'water', 13, -450, 250, 400, '給水'), P('hot', 'hotWater', 13, -300, 250, 400, '給湯'), P('drain', 'drain', 50, -375, 250, 250, '排水'), P('gas', 'gas', 20, 700, 250, 400, 'ガス')] },
  bathtub: { label: '浴槽', size: { w: 1600, d: 800, h: 550 }, base: 0, ports: [P('hot', 'hotWater', 13, -700, 350, 450, '給湯'), P('drain', 'drain', 40, -650, 0, 0, '排水')] },
  shower: { label: 'シャワー', size: { w: 900, d: 900, h: 100 }, base: 0, ports: [P('water', 'water', 13, -150, 420, 1000, '給水'), P('hot', 'hotWater', 13, 150, 420, 1000, '給湯'), P('drain', 'drain', 50, 0, 0, 0, '排水')] },
  washer: { label: '洗濯機', size: { w: 640, d: 640, h: 1000 }, base: 0, ports: [P('water', 'water', 13, 0, 300, 1100, '給水'), P('drain', 'drain', 50, 200, 200, 0, '排水')] },
  waterHeater: { label: '給湯器', size: { w: 480, d: 250, h: 750 }, base: 300, ports: [P('in', 'water', 20, -150, 0, 0, '給水', 'threadSocket'), P('out', 'hotWater', 20, 150, 0, 0, '給湯', 'threadSocket'), P('gas', 'gas', 20, 0, 0, 0, 'ガス')] },
  waterMeter: { label: '水道メーター', size: { w: 300, d: 200, h: 200 }, base: 0, ports: [P('in', 'water', 20, -150, 0, 100, '入口', 'threadSocket'), P('out', 'water', 20, 150, 0, 100, '出口', 'threadSocket')] },
  pump: { label: 'ポンプ', size: { w: 400, d: 400, h: 500 }, base: 0, ports: [P('in', 'water', 25, -200, 0, 150, '吸込', 'threadSocket'), P('out', 'water', 25, 200, 0, 150, '吐出', 'threadSocket')] },
  panel: { label: '分電盤', size: { w: 500, d: 150, h: 500 }, base: 1500, ports: [P('main', 'electric', 14, 0, 0, 500, '幹線')] },
  outlet: { label: 'コンセント', size: { w: 70, d: 20, h: 120 }, base: 250, ports: [P('power', 'electric', 2, 0, 0, 120, '電源')] },
  light: { label: '照明', size: { w: 400, d: 400, h: 100 }, base: 'ceiling', ports: [P('power', 'electric', 2, 0, 0, 100, '電源')] },
  aircon: { label: 'エアコン', size: { w: 800, d: 250, h: 300 }, base: 1900, ports: [P('gasPipe', 'refrigerant', 10, -300, 0, 0, '冷媒(ガス)'), P('liquid', 'refrigerant', 6, -250, 0, 0, '冷媒(液)'), P('drain', 'condensate', 16, -350, 0, 0, 'ドレン'), P('power', 'electric', 2, 300, 0, 150, '電源')] },
  // 水栓。壁付は壁の中の給水栓用エルボ（ネジ）に、立水栓は地中から立ち上げた給水栓用ソケットにねじ込む
  faucet: { label: '水栓（壁付）', size: { w: 60, d: 160, h: 80 }, base: 1000, ports: [P('water', 'water', 13, 0, 80, 40, '給水')] },
  mixFaucet: { label: '混合水栓（壁付）', size: { w: 300, d: 180, h: 120 }, base: 1000, ports: [P('hot', 'hotWater', 13, -100, 90, 60, '給湯'), P('water', 'water', 13, 100, 90, 60, '給水')] },
  roofTank: { label: '屋上タンク（高置水槽）', size: { w: 1500, d: 1000, h: 1200 }, base: 'roof', ports: [P('in', 'water', 20, -600, 0, 1100, '入口', 'threadSocket'), P('out', 'water', 25, 600, 0, 100, '出口', 'threadSocket')] },
  outdoorFaucet: { label: '立水栓（屋外）', size: { w: 100, d: 100, h: 900 }, base: 0, ports: [P('water', 'water', 13, 0, 0, 0, '給水', 'faucetSocket')] },
  // ヘッダー工法（沖縄市の実例: 給水ヘッダー6P・給湯ヘッダー4P、各器具へ PB13）。出口は使う分だけつなぐ。継手はヘッダー側の袋ナットなので無し
  // 給水ヘッダーは 8 口まで（2026-12-22: 大底邸の実物は 7P。6 口だと 2 台に分かれていた）。図面の「7P」はつないだ口の数
  waterHeader: { label: '給水ヘッダー', size: { w: 560, d: 80, h: 100 }, base: 300, ports: [P('in', 'water', 20, -280, 0, 50, '入口', null), ...[1, 2, 3, 4, 5, 6, 7, 8].map((k) => P(`out${k}`, 'water', 13, -245 + (k - 1) * 70, 0, 100, `出口${k}`, null))] },
  hotWaterHeader: { label: '給湯ヘッダー', size: { w: 300, d: 80, h: 100 }, base: 300, ports: [P('in', 'hotWater', 20, -150, 0, 50, '入口', null), ...[1, 2, 3, 4].map((k) => P(`out${k}`, 'hotWater', 13, -105 + (k - 1) * 70, 0, 100, `出口${k}`, null))] },
  // マス（排水）。接続口は中心 1 つ（流入・流出とも同じ管底高）。高さは params.invertZ（既定 GL−600）
  manholeSewage: { label: '汚水マス', size: { w: 300, d: 300, h: 600 }, base: 0, ports: [P('pipe', 'sewage', 100, 0, 0, 0, '管底', null)] },
  manholeRain: { label: '雨水マス', size: { w: 300, d: 300, h: 600 }, base: 0, ports: [P('pipe', 'drain', 100, 0, 0, 0, '管底', null)] },
  manholeTrap: { label: 'トラップマス', size: { w: 300, d: 300, h: 600 }, base: 0, ports: [P('pipe', 'sewage', 100, 0, 0, 0, '管底', null)] },
  manholeInvert: { label: 'インバートマス', size: { w: 300, d: 300, h: 600 }, base: 0, ports: [P('pipe', 'sewage', 100, 0, 0, 0, '管底', null)] },
  publicSewage: { label: '公共汚水マス', size: { w: 300, d: 300, h: 600 }, base: 0, ports: [P('pipe', 'sewage', 100, 0, 0, 0, '管底', null)] },
  publicRain: { label: '公共雨水マス', size: { w: 300, d: 300, h: 600 }, base: 0, ports: [P('pipe', 'drain', 100, 0, 0, 0, '管底', null)] },
};
export const MANHOLE_TYPES: FixtureType[] = ['manholeSewage', 'manholeRain', 'manholeTrap', 'manholeInvert', 'publicSewage', 'publicRain'];
export const isManhole = (t: FixtureType) => MANHOLE_TYPES.includes(t);
/** マスの形・口径と書き方（φ300・□350）。材料集計表と見積で同じ書き方にする */
export function manholeSize(f: Pick<Fixture, 'type' | 'params'>): { shape: 'round' | 'square'; diameter: number; label: string } {
  const shape = f.params?.shape === 'square' ? 'square' : 'round';
  const diameter = f.params?.diameter ?? FIXTURE_CATALOG[f.type].size.w;
  return { shape, diameter, label: `${shape === 'square' ? '□' : 'φ'}${diameter}` };
}
export const isHeader = (t: FixtureType) => t === 'waterHeader' || t === 'hotWaterHeader';
/** 2D の略号 */
export const MANHOLE_SHORT: Partial<Record<FixtureType, string>> = { manholeSewage: '汚', manholeRain: '雨', manholeTrap: 'ト', manholeInvert: 'イ', publicSewage: '公汚', publicRain: '公雨' };
const MANHOLE_DEFAULT_DEPTH = 600;
/** 選ぶ画面の並び（水まわり → 水栓 → 設備 → 電気） */
export const FIXTURE_TYPES: FixtureType[] = [
  'toilet', 'washbasin', 'handWash', 'kitchen', 'bathtub', 'shower', 'washer', 'faucet', 'mixFaucet', 'outdoorFaucet',
  'waterHeater', 'waterMeter', 'roofTank', 'pump', 'waterHeader', 'hotWaterHeader', 'panel', 'outlet', 'light', 'aircon',
  ...MANHOLE_TYPES,
];

/** 器具を選ぶ画面の見出し（初心者が探しやすい並び） */
export const FIXTURE_GROUPS: { label: string; types: FixtureType[] }[] = [
  { label: 'メーター・タンク', types: ['waterMeter', 'roofTank', 'pump', 'waterHeader', 'hotWaterHeader'] },
  { label: 'マス（排水）', types: MANHOLE_TYPES },
  { label: '水まわり', types: ['toilet', 'washbasin', 'handWash', 'kitchen', 'bathtub', 'shower', 'washer'] },
  { label: '水栓', types: ['faucet', 'mixFaucet', 'outdoorFaucet'] },
  { label: '給湯・空調', types: ['waterHeater', 'aircon'] },
  { label: '電気', types: ['panel', 'outlet', 'light'] },
];

/**
 * 設計地盤高（絶対 mm）＝ いちばん低い階（1階）の床高 + 現場の designGL。どの階に置いたマスでも同じ。
 * designGL が未入力でも図面から置いた基礎の立上りがあれば、その下端（読み取りで GL に置いている）。どちらも無ければ床の高さ
 */
export function groundZ(b: Pick<Building, 'floors'> & Partial<Pick<Building, 'members'>>, site?: SiteSettings): number {
  const base = Math.min(0, ...b.floors.map((f) => f.elevation));
  if (site?.designGL !== undefined) return base + site.designGL;
  const fl = new Map(b.floors.map((f) => [f.id, f.elevation]));
  const feet = Object.values(b.members ?? {}).filter((m) => m.kind === 'footing').map((m) => (fl.get(m.floorId) ?? 0) + m.z0);
  return feet.length ? Math.min(...feet) : base;
}

/** その場所の地面の高さ（絶対 mm）＝ 設計 GL ＋ 配置図の敷地の高さ */
export const groundZAt = (b: Pick<Building, 'floors'> & Partial<Pick<Building, 'members'>>, site: SiteSettings | undefined, p: { x: number; y: number }) => groundZ(b, site) + groundAt(site, p);
/** マスの管底高（絶対 mm）。既定はその場所の地面から 600 下 */
export const manholeInvertZ = (f: Fixture, b: Pick<Building, 'floors'>, site?: SiteSettings) => f.params?.invertZ ?? groundZAt(b, site, f) - MANHOLE_DEFAULT_DEPTH;
/** マスの深さ ＝ その場所の地面 − 管底高 */
export const manholeDepth = (f: Fixture, b: Pick<Building, 'floors'>, site?: SiteSettings) => groundZAt(b, site, f) - manholeInvertZ(f, b, site);

/** 器具の寸法。マスは口径（既定 300）と深さ、他はカタログ */
export function fixtureSize(f: Fixture, b?: Pick<Building, 'floors'>, site?: SiteSettings): { w: number; d: number; h: number } {
  const size = FIXTURE_CATALOG[f.type].size;
  if (!isManhole(f.type)) return size;
  const dia = f.params?.diameter ?? size.w;
  return { w: dia, d: dia, h: b ? Math.max(100, manholeDepth(f, b, site)) : size.h };
}

/** 器具の設置面の高さ（絶対 mm） */
export function fixtureBaseZ(f: Fixture, floor: Floor): number {
  const def = FIXTURE_CATALOG[f.type];
  if (def.base === 'roof') return floor.elevation + floor.height;
  if (f.params?.mountZ !== undefined && typeof def.base === 'number') return floor.elevation + f.params.mountZ;
  return floor.elevation + (def.base === 'ceiling' ? floor.height - floor.slabThickness - def.size.h : def.base);
}

/** 局所座標(dx,dy) を回転して平面座標へ */
export function localToPlan(f: Pick<Fixture, 'x' | 'y' | 'rotation'>, dx: number, dy: number): { x: number; y: number } {
  const r = (f.rotation * Math.PI) / 180;
  const c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
  return { x: f.x + dx * c - dy * s, y: f.y + dx * s + dy * c };
}

/** b: マスの管底高（GL 基準）のために建物が要る。無ければその階だけで計算 */
export function portWorldPos(f: Fixture, floor: Floor, port: PortDef, site?: SiteSettings, b?: Pick<Building, 'floors'>): Vec3 {
  if (isManhole(f.type)) return { ...localToPlan(f, port.dx, port.dy), z: manholeInvertZ(f, b ?? { floors: [floor] }, site) };
  return { ...localToPlan(f, port.dx, port.dy), z: fixtureBaseZ(f, floor) + port.dz };
}

/** 器具の平面上の四隅（回転済み） */
export function fixtureCorners(f: Fixture): { x: number; y: number }[] {
  const { w, d } = fixtureSize(f);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([dx, dy]) => localToPlan(f, dx, dy));
}

export const portNodes = (net: Network, fixtureId: string) => Object.values(net.nodes).filter((n) => n.fixtureId === fixtureId);

export function placeFixture(doc: Doc, floorId: string, type: FixtureType, p: { x: number; y: number }, rotation: Rotation = 0, params?: FixtureParams): { doc: Doc; fixtureId: string | null } {
  const floor = floorById(doc.building, floorId);
  if (!floor || !FIXTURE_CATALOG[type]) return { doc, fixtureId: null };
  const f: Fixture = { id: newId('f'), floorId, type, x: p.x, y: p.y, rotation, ...(params ? { params } : {}) };
  const nodes = { ...doc.network.nodes };
  for (const port of FIXTURE_CATALOG[type].ports) {
    const id = newId('n');
    nodes[id] = { id, kind: 'fixture', fixedKind: true, fixtureId: f.id, portId: port.id, floorId, pos: portWorldPos(f, floor, port, doc.site, doc.building) };
  }
  return { doc: { ...doc, fixtures: { ...doc.fixtures, [f.id]: f }, network: { ...doc.network, nodes } }, fixtureId: f.id };
}

/** 器具の接続口ノードを器具の位置に合わせる。配管が長さ0になる場合は null */
function syncPorts(net: Network, b: Building, f: Fixture, site?: SiteSettings): Network | null {
  const floor = floorById(b, f.floorId);
  if (!floor) return null;
  let cur = net;
  for (const n of portNodes(net, f.id)) {
    const port = FIXTURE_CATALOG[f.type].ports.find((p) => p.id === n.portId);
    if (!port) continue;
    const pos = portWorldPos(f, floor, port, site, b);
    // 落差（マスの流入側の管底の高さ）をノードに写す
    const drop = isManhole(f.type) && f.params?.drop && f.params.drop > 0 ? f.params.drop : undefined;
    if ((cur.nodes[n.id].dropIn ?? undefined) !== drop) {
      const { dropIn: _d, ...rest } = cur.nodes[n.id];
      cur = { ...cur, nodes: { ...cur.nodes, [n.id]: drop ? { ...rest, dropIn: drop } : rest } };
    }
    if (dist(cur.nodes[n.id].pos, pos) < 1e-9) continue;
    cur = moveNode(cur, n.id, pos);
    if (dist(cur.nodes[n.id].pos, pos) > 1e-6) return null;
  }
  return cur;
}

/** 器具の移動・回転・個別設定（接続口につながった配管の端も追従）。配管が長さ0になる移動は拒否 */
export function moveFixture(doc: Doc, id: string, p: { x: number; y: number }, rotation?: Rotation, params?: Partial<FixtureParams>): Doc {
  const f0 = doc.fixtures[id];
  if (!f0) return doc;
  const f: Fixture = { ...f0, x: p.x, y: p.y, rotation: rotation ?? f0.rotation, ...(params ? { params: { ...f0.params, ...params } } : {}) };
  if (f.x === f0.x && f.y === f0.y && f.rotation === f0.rotation && !params) return doc;
  const net = syncPorts(doc.network, doc.building, f, doc.site);
  if (!net) return doc;
  return { ...doc, network: net, fixtures: { ...doc.fixtures, [id]: f } };
}

/** 階の床高・階高が変わったあとに、すべての器具の接続口を合わせ直す（合わせられない器具はそのまま） */
export function syncAllFixturePorts(doc: Doc): Doc {
  let net = doc.network;
  for (const f of Object.values(doc.fixtures)) net = syncPorts(net, doc.building, f, doc.site) ?? net;
  return net === doc.network ? doc : { ...doc, network: net };
}

/** 器具を削除。接続口ノードは配管がつながっていれば通常の端点に戻し、つながっていなければ消す */
export function deleteFixture(doc: Doc, id: string): Doc {
  if (!doc.fixtures[id]) return doc;
  const nodes = { ...doc.network.nodes };
  for (const n of portNodes(doc.network, id)) {
    if (segmentsAt(doc.network, n.id).length === 0) delete nodes[n.id];
    else {
      const { fixedKind: _f, fixtureId: _i, portId: _p, dropIn: _d, ...rest } = n;
      nodes[n.id] = rest;
    }
  }
  const { [id]: _removed, ...fixtures } = doc.fixtures;
  return { ...doc, fixtures, network: normalize({ ...doc.network, nodes }) };
}

/** 器具に配管がつながっているか */
export const fixtureConnected = (doc: Doc, id: string) => portNodes(doc.network, id).some((n) => segmentsAt(doc.network, n.id).length > 0);

/**
 * 置いた器具の種類を変える（同じ番号・位置・向き・階のまま、接続口を付け替える）。配管がつながっていれば変えない（null）。
 * 種類に付く設定（マスの深さなど）は引き継がない。ヘッダーどうしなら設置の高さは引き継ぐ
 */
export function changeFixtureType(doc: Doc, id: string, type: FixtureType): Doc | null {
  const f0 = doc.fixtures[id];
  const floor = f0 && floorById(doc.building, f0.floorId);
  if (!f0 || !floor || !FIXTURE_CATALOG[type] || fixtureConnected(doc, id)) return null;
  if (f0.type === type) return doc;
  const keep = isHeader(type) && isHeader(f0.type) && f0.params?.mountZ !== undefined ? { mountZ: f0.params.mountZ } : undefined;
  const f: Fixture = { id, floorId: f0.floorId, type, x: f0.x, y: f0.y, rotation: f0.rotation, ...(keep ? { params: keep } : {}) };
  const nodes = { ...doc.network.nodes };
  for (const n of portNodes(doc.network, id)) delete nodes[n.id];
  for (const port of FIXTURE_CATALOG[type].ports) {
    const nid = newId('n');
    nodes[nid] = { id: nid, kind: 'fixture', fixedKind: true, fixtureId: id, portId: port.id, floorId: f0.floorId, pos: portWorldPos(f, floor, port, doc.site, doc.building) };
  }
  return { ...doc, fixtures: { ...doc.fixtures, [id]: f }, network: { ...doc.network, nodes } };
}

/**
 * 古い保存データのヘッダーの接続口を今のカタログに合わせる（2026-12-22 給水ヘッダーを 6 口→8 口にした）。
 * 古い形（入口 −210・出口 −175+70(k−1)）は今の形を 70 ずらしたものなので、ノードではなくヘッダーの位置を入口のずれだけ動かす
 * （つないだ配管は 1mm も動かない）。そのうえで足りない出口だけ足す。ヘッダー以外は触らない
 */
export function upgradeHeaderPorts<D extends Doc>(doc: D): D {
  let nodes: Doc['network']['nodes'] | null = null;
  let fixtures: Doc['fixtures'] | null = null;
  for (const f0 of Object.values(doc.fixtures)) {
    if (!isHeader(f0.type)) continue;
    const floor = floorById(doc.building, f0.floorId);
    if (!floor) continue;
    const ports = portNodes(doc.network, f0.id);
    const defs = FIXTURE_CATALOG[f0.type].ports;
    if (defs.some((d) => ports.filter((n) => n.portId === d.id).length > 1)) continue; // 壊れたデータは直さない（検査で知らせる）
    const inDef = defs.find((d) => d.id === 'in')!;
    const inNode = ports.find((n) => n.portId === 'in');
    let f = f0;
    if (inNode) {
      const want = portWorldPos(f, floor, inDef, doc.site, doc.building);
      const dx = inNode.pos.x - want.x, dy = inNode.pos.y - want.y;
      if (Math.hypot(dx, dy) > 1) {
        const moved = { ...f, x: f.x + dx, y: f.y + dy };
        // 動かした後に今ある出口がぜんぶ合うときだけ（合わなければ手を付けず、検査で知らせる）
        if (!ports.every((n) => { const d = defs.find((x) => x.id === n.portId); return d && dist(n.pos, portWorldPos(moved, floor, d, doc.site, doc.building)) <= 1; })) continue;
        f = moved;
        fixtures ??= { ...doc.fixtures };
        fixtures[f.id] = f;
      }
    }
    for (const def of defs) {
      if (ports.some((n) => n.portId === def.id)) continue;
      nodes ??= { ...doc.network.nodes };
      const nid = newId('n');
      nodes[nid] = { id: nid, kind: 'fixture', fixedKind: true, fixtureId: f.id, portId: def.id, floorId: f.floorId, pos: portWorldPos(f, floor, def, doc.site, doc.building) };
    }
  }
  if (!nodes && !fixtures) return doc;
  return { ...doc, ...(fixtures ? { fixtures } : {}), ...(nodes ? { network: { ...doc.network, nodes } } : {}) };
}

/** 器具と接続口ノードの整合性チェック */
export function validateFixtures(doc: Doc): string[] {
  const errors: string[] = [];
  for (const f of Object.values(doc.fixtures)) {
    if (!FIXTURE_CATALOG[f.type]) { errors.push(`fixture ${f.id}: 不明な種類`); continue; }
    if (!floorById(doc.building, f.floorId)) errors.push(`fixture ${f.id}: 階が存在しない`);
    const ports = portNodes(doc.network, f.id);
    const floor = floorById(doc.building, f.floorId);
    const defs = FIXTURE_CATALOG[f.type].ports;
    for (const def of defs) {
      const ns = ports.filter((n) => n.portId === def.id);
      if (ns.length !== 1) errors.push(`fixture ${f.id}: 接続口 ${def.id} が ${ns.length} 個`);
      else if (floor && dist(ns[0].pos, portWorldPos(f, floor, def, doc.site, doc.building)) > 1) errors.push(`fixture ${f.id}: 接続口 ${def.id} の位置が器具とずれている`);
    }
    for (const n of ports) if (!defs.some((d) => d.id === n.portId)) errors.push(`node ${n.id}: 器具 ${f.id} にない接続口 ${n.portId}`);
  }
  for (const n of Object.values(doc.network.nodes)) {
    if (n.fixtureId && !doc.fixtures[n.fixtureId]) errors.push(`node ${n.id}: 存在しない器具 ${n.fixtureId} の接続口`);
  }
  return errors;
}

/** 器具の接続口の種類（接続口でなければ undefined） */
export function portSystem(fixtures: Record<string, Fixture>, n: { fixtureId?: string; portId?: string }): SystemType | undefined {
  const f = n.fixtureId ? fixtures[n.fixtureId] : undefined;
  return f ? FIXTURE_CATALOG[f.type]?.ports.find((p) => p.id === n.portId)?.system : undefined;
}
