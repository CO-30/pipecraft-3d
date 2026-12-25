/**
 * 平面図の文字から器具の候補を出す。絵（記号）は設計事務所ごとに違うので読まず、
 *  - 器具の名前の文字（「立水栓」「給湯器」…）→ その文字の位置
 *  - 部屋の名前（「WC」「UB」「洗面」「キッチン」…）→ その部屋に普通ある器具を、文字にいちばん近い壁ぎわへ
 * 置く。位置は目安なので、使う人が下に敷いた図面の絵に合わせて動かす前提（候補として確認してもらう）。純粋関数。
 */
import type { Vec2 } from '../building';
import { BATH_REACH } from '../bathMixer';
import { FIXTURE_CATALOG, localToPlan, type FixtureType, type Rotation } from '../fixtures';
import { matchSlot, roomBox, roomSlots, MATCH_MM, type RoomBox, type Slot } from './roomSlots';

/** 部屋の名前から出した候補の部屋の情報（直し方を覚える・合わせるのに使う。src/learn/fixtureLearning.ts） */
export type CandidateRoom = {
  /** 部屋の名前（寸法の数字を除いた大文字。「UB1618」→「UB」） */
  name: string;
  box: RoomBox;
  slots: Slot[];
  /** 置いたスロット（どれにも当てはまらなければ null）と、その向きが逆か */
  first: string | null;
  flip?: boolean;
};

export type FixtureCandidate = {
  type: FixtureType;
  x: number;
  y: number;
  rotation: Rotation;
  /** 何から候補にしたか（「WC」の部屋、「立水栓」の文字） */
  source: string;
  /** 図面に書く名前（UB の「シャワー」など。無ければ器具の種類の名前） */
  label?: string;
  /** 文字のすぐそばに置いた（部屋の名前から置いたものは false = 位置は大まか） */
  near: boolean;
  room?: CandidateRoom;
};
/** 文字（図面座標 mm） */
export type WText = { x: number; y: number; s: string };
/** 壁の芯線と厚さ（図面座標 mm） */
export type WallLine = { a: Vec2; b: Vec2; thickness: number; /** 出入口（ドア）の中心の a 端からの距離(mm) */ doors?: number[] };

const norm = (s: string) => s.normalize('NFKC').toUpperCase();

/** 器具の名前の文字 → 器具。先に書いたものを優先 */
const WORDS: [RegExp, FixtureType][] = [
  [/立水栓|散水栓|外水栓|外部水栓/, 'outdoorFaucet'],
  [/給湯器|給湯機|エコキュート|エコジョーズ|ボイラー/, 'waterHeater'],
  [/壁水栓|壁付水栓|横水栓/, 'faucet'],
  [/洗濯機|洗濯パン/, 'washer'],
  [/手洗い?器/, 'handWash'],
  [/洗面化粧台|洗面台|洗面器|造作洗面|スロップシンク/, 'washbasin'],
  [/便器|ウォシュレット/, 'toilet'],
  // 浴槽の無いシャワーだけの部屋（2026-12-25 実物「ｼｬﾜｰﾕﾆｯﾄ 1216」）。便器の品名「ベーシアシャワー」のような「シャワー」だけの文字は器具にしない
  [/シャワーユニット|シャワールーム|シャワーブース|^SHOWER\s*(ROOM|UNIT|BOOTH)?$/, 'shower'],
];
/**
 * 部屋の名前（1 語全体が一致。「UB1616」のように寸法の数字が付いてもよい）→ その部屋の器具。
 * generic: 「LDK」「DK」のように台所を含むだけの名前（「キッチン」の文字が別にあればそちらを採る）
 */
const ROOMS: { re: RegExp; types: FixtureType[]; generic?: boolean; /** 洗濯の部屋（洗面が別の部屋なら、洗面台は置かない） */ laundry?: boolean }[] = [
  { re: /^(WC|W\.C\.?|トイレ|便所|TOILET)\d*$/, types: ['toilet'] },
  { re: /^(UB|浴室|バス|バスルーム|ユニットバス|BATH|BATHROOM)\d*$/, types: ['bathtub'] },
  { re: /^(洗面|洗面室|洗面所|洗面脱衣|洗面脱衣室|脱衣|脱衣室|脱衣所|サニタリー|SANITARY|家事室|パウダールーム)$/, types: ['washbasin', 'washer'] },
  { re: /^(ランドリー|ランドリールーム|LAUNDRY|洗濯室)$/, types: ['washbasin', 'washer'], laundry: true },
  { re: /^(キッチン|台所|厨房|KITCHEN)$/, types: ['kitchen'] },
  { re: /^(DK|LDK)$/, types: ['kitchen'], generic: true },
];

/** 同じ器具を指す文字とみなす距離（「便器」と「ウォシュレット」、部屋の名前とその部屋の器具の文字） */
const SAME_MM = 2000;
/** 同じ文字を 2 度読んだとみなす距離 */
const TWICE_MM = 300;
/** 部屋の文字からこれより遠い壁には寄せない */
const WALL_REACH = 4000;

type Near = { a: Vec2; n: Vec2; u: Vec2; d: number; t: number; s: number; L: number };
function nearestWall(p: Vec2, walls: WallLine[]): Near | null {
  let best: Near | null = null;
  for (const w of walls) {
    const L = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (L < 1) continue;
    const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    const s = Math.max(0, Math.min(L, (p.x - w.a.x) * u.x + (p.y - w.a.y) * u.y));
    const foot = { x: w.a.x + u.x * s, y: w.a.y + u.y * s };
    const d = Math.hypot(p.x - foot.x, p.y - foot.y);
    if (d < 1 || (best && d >= best.d)) continue;
    best = { a: w.a, n: { x: (p.x - foot.x) / d, y: (p.y - foot.y) / d }, u, d, t: w.thickness, s, L };
  }
  return best && best.d <= WALL_REACH ? best : null;
}

/** 器具の奥（+dy）が壁の方（-n）を向く回転 */
function facing(n: Vec2): Rotation {
  if (Math.abs(n.y) >= Math.abs(n.x)) return n.y < 0 ? 0 : 180;
  return n.x > 0 ? 90 : 270;
}

/** 点 p にある器具の向き（いちばん近い壁を背にする）。近くに壁が無ければ 0 */
export function facingWall(p: Vec2, walls: WallLine[]): Rotation {
  const w = nearestWall(p, walls);
  return w ? facing(w.n) : 0;
}

/**
 * texts: 平面図の文字（図面座標）。walls: その階の壁。area: 建物の範囲（凡例・表の文字を除くため。省略時は壁の範囲 + 3m）
 */
export function guessFixtures(texts: WText[], walls: WallLine[], area?: { x0: number; y0: number; x1: number; y1: number }): FixtureCandidate[] {
  const pts = walls.flatMap((w) => [w.a, w.b]);
  const box = area ?? (pts.length
    ? { x0: Math.min(...pts.map((p) => p.x)) - 3000, y0: Math.min(...pts.map((p) => p.y)) - 3000, x1: Math.max(...pts.map((p) => p.x)) + 3000, y1: Math.max(...pts.map((p) => p.y)) + 3000 }
    : null);
  const inArea = (t: WText) => !box || (t.x >= box.x0 && t.x <= box.x1 && t.y >= box.y0 && t.y <= box.y1);
  const named: FixtureCandidate[] = [];
  /** 部屋の名前から出した候補。at は部屋の文字の位置（重なりの判定は壁へ寄せる前の位置で行う） */
  const roomed: (FixtureCandidate & { at: Vec2; generic: boolean; laundry: boolean })[] = [];
  const far = (p: Vec2, q: Vec2, mm: number) => Math.hypot(p.x - q.x, p.y - q.y) >= mm;
  for (const t of texts) {
    if (!inArea(t)) continue;
    const whole = norm(t.s).replace(/\s+/g, '');
    // 「展開図参照」「洗面化粧台合わせ」は他の図面・寸法の注記
    if (/参照|別紙|合わせ/.test(whole)) continue;
    const word = WORDS.find(([re]) => re.test(whole));
    if (word) {
      // 「給湯器用コンセント」「洗濯機用水栓」は器具そのものではない（「給湯器設置予定」は器具）
      if (new RegExp(`(${word[0].source})用`).test(whole)) continue;
      // 同じ器具を指す文字（「便器」と「ウォシュレット」）は 1 つにする
      if (named.every((o) => o.type !== word[1] || far(o, t, SAME_MM))) named.push({ type: word[1], x: Math.round(t.x), y: Math.round(t.y), rotation: 0, source: `「${t.s.trim()}」の文字`, near: true });
      continue;
    }
    // 部屋の名前は 1 語ずつ見る（「Laundry 床目地」「UB WC」のように続けて書かれていることがある）
    for (const token of t.s.trim().split(/\s+/)) {
      // 「U.B」「U・B」の点は除いて見る（2026-11-29 実物）
      const room = ROOMS.find((r) => r.re.test(norm(token).replace(/[.．・･]/g, '')));
      if (!room) continue;
      // 同じ文字を 2 度読んだもの（重ね書き）は 1 つ。離れた同じ名前は別の部屋
      if (roomed.some((o) => o.type === room.types[0] && !far(o.at, t, TWICE_MM))) continue;
      const wall = nearestWall(t, walls);
      room.types.forEach((type, i) => {
        const size = FIXTURE_CATALOG[type].size;
        let p: Vec2 = { x: t.x + i * 1000, y: t.y };
        if (wall) {
          // 壁の面から器具の奥行の半分だけ離す。壁の端からはみ出さないよう壁の内側へ寄せ、2 つ目以降は壁に沿って空いている側へ並べる
          const half = Math.min(size.w / 2, wall.L / 2);
          const clamp = (v: number) => Math.max(half, Math.min(wall.L - half, v));
          const along = clamp(i === 0 ? wall.s : wall.s + i * 1000 <= wall.L - half ? wall.s + i * 1000 : wall.s - i * 1000);
          const off = wall.t / 2 + size.d / 2;
          p = { x: wall.a.x + wall.u.x * along + wall.n.x * off, y: wall.a.y + wall.u.y * along + wall.n.y * off };
        }
        const c: FixtureCandidate = { type, x: Math.round(p.x), y: Math.round(p.y), rotation: wall ? facing(wall.n) : 0, source: `「${token}」の部屋`, near: false };
        const info = roomInfo(norm(token), t, size, walls, c);
        roomed.push({ ...c, ...(info ? { room: info } : {}), at: { x: t.x, y: t.y }, generic: !!room.generic, laundry: !!room.laundry });
      });
    }
  }
  // 洗濯の部屋の「壁付給水」は、洗濯機の水栓の位置
  for (const t of texts) {
    if (!inArea(t) || !/壁付給水/.test(norm(t.s)) || named.some((o) => o.type === 'washer' && !far(o, t, SAME_MM))) continue;
    const r = roomed.find((o) => o.type === 'washer' && o.laundry && !far(o.at, t, SAME_MM) && (!o.room || inBox(o.room.box, t)));
    if (r) named.push({ type: 'washer', ...againstWall(t, FIXTURE_CATALOG.washer.size, walls), source: `「${t.s.trim()}」の文字（洗濯の部屋）`, near: true });
  }
  const out: FixtureCandidate[] = [...named];
  // 洗面と洗濯が別の部屋なら、洗面台は洗面の部屋・洗濯機は洗濯の部屋に 1 つずつ（同じ物を両方に置かない）
  const washRoom = roomed.some((c) => c.laundry);
  const basinElse = named.some((o) => o.type === 'washbasin') || roomed.some((c) => c.type === 'washbasin' && !c.laundry);
  // 「キッチン」と書かれていれば、「LDK」からは置かない
  const specific = new Set(roomed.filter((c) => !c.generic).map((c) => c.type));
  for (const { at, generic, laundry, ...c } of roomed) {
    if (generic && specific.has(c.type)) continue;
    if (laundry ? c.type === 'washbasin' && basinElse : c.type === 'washer' && washRoom) continue;
    // 器具の名前の文字がその部屋にあれば、文字の方を採る
    if (named.some((o) => o.type === c.type && !far(o, at, SAME_MM))) continue;
    out.push(c);
  }
  // 浴室には、浴槽と一緒にシャワー（混合水栓）を付ける。浴槽だけだと給水が来ない（受理図: UB へ給水 1・給湯 1、名前は「シャワー」）
  for (const c of out.filter((x) => x.type === 'bathtub')) {
    if (out.some((o) => (o.type === 'mixFaucet' || o.type === 'shower' || o.type === 'faucet') && !far(o, c, BATH_REACH))) continue;
    out.push({ type: 'mixFaucet', ...showerSpot(c), source: `${c.source}のシャワー`, near: false, label: 'シャワー' });
  }
  return out;
}

/** 点 p の器具を、いちばん近い壁を背にして壁から出ない位置に置く。壁が無ければそのまま */
function againstWall(p: Vec2, size: { w: number; d: number }, walls: WallLine[]): { x: number; y: number; rotation: Rotation } {
  const w = nearestWall(p, walls);
  if (!w) return { x: Math.round(p.x), y: Math.round(p.y), rotation: 0 };
  const off = w.t / 2 + size.d / 2;
  const q = { x: w.a.x + w.u.x * w.s + w.n.x * off, y: w.a.y + w.u.y * w.s + w.n.y * off };
  // 角では、横の壁からも出ないように
  const b = roomBox(p, walls), hw = (Math.abs(w.n.y) > 0.5 ? size.w : size.d) / 2, hd = (Math.abs(w.n.y) > 0.5 ? size.d : size.w) / 2;
  const clamp = (v: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
  if (b) { q.x = clamp(q.x, b.x0 + hw, b.x1 - hw); q.y = clamp(q.y, b.y0 + hd, b.y1 - hd); }
  return { x: Math.round(q.x), y: Math.round(q.y), rotation: facing(w.n) };
}

/** シャワーの位置: 浴槽の横の空いた側（洗い場）の、浴槽の口に近い方の壁。部屋の箱が無ければ浴槽のすぐ前 */
function showerSpot(tub: FixtureCandidate): { x: number; y: number; rotation: Rotation } {
  const size = FIXTURE_CATALOG.bathtub.size, off = FIXTURE_CATALOG.mixFaucet.size.d / 2, half = FIXTURE_CATALOG.mixFaucet.size.w / 2;
  // 浴槽の前（壁と反対）の向き f と、口のある側の向き s
  const f = { x: ({ 0: 0, 90: 1, 180: 0, 270: -1 } as const)[tub.rotation], y: ({ 0: -1, 90: 0, 180: 1, 270: 0 } as const)[tub.rotation] };
  const hot = FIXTURE_CATALOG.bathtub.ports.find((p) => p.id === 'hot')!;
  const h = localToPlan(tub, hot.dx, 0), s = { x: Math.sign(Math.round(h.x - tub.x)), y: Math.sign(Math.round(h.y - tub.y)) };
  const b = tub.room?.box;
  if (!b) return { x: Math.round(tub.x + f.x * (size.d / 2 + half)), y: Math.round(tub.y + f.y * (size.d / 2 + half)), rotation: tub.rotation };
  // 洗い場の真ん中（浴槽の前の面から部屋の向かいの面まで）。狭ければ部屋の真ん中
  const mid = (t: number, lo: number, hi: number, dir: number) => { const e = t + (dir * size.d) / 2, w = dir > 0 ? hi : lo; return Math.abs(w - e) > 2 * half ? (e + w) / 2 : (lo + hi) / 2; };
  const p = f.x ? { x: mid(tub.x, b.x0, b.x1, f.x), y: s.y > 0 ? b.y1 - off : b.y0 + off } : { x: s.x > 0 ? b.x1 - off : b.x0 + off, y: mid(tub.y, b.y0, b.y1, f.y) };
  return { x: Math.round(p.x), y: Math.round(p.y), rotation: facing({ x: -s.x, y: -s.y }) };
}

const inBox = (b: RoomBox, p: Vec2) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;

/** 文字のある部屋の箱とスロット。箱を作れない・器具の入る辺が無いときは undefined */
function roomInfo(name: string, label: Vec2, size: { w: number; d: number }, walls: WallLine[], c: FixtureCandidate): CandidateRoom | undefined {
  const box = roomBox(label, walls);
  if (!box) return undefined;
  const slots = roomSlots(box, size, walls, label);
  if (!slots.length) return undefined;
  const m = matchSlot(slots, c.x, c.y, c.rotation, matchTol(box));
  return { name: name.replace(/\d+$/, ''), box, slots, first: m?.slot.key ?? null, ...(m?.flip ? { flip: true } : {}) };
}
/** スロットに当てはめる距離: 400mm か箱の短辺の 1/4 の大きい方 */
export const matchTol = (b: RoomBox) => Math.max(MATCH_MM, Math.min(b.x1 - b.x0, b.y1 - b.y0) / 4);
