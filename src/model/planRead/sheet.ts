/**
 * 図面 1 枚（PDF の線と文字）の見分け: 図面の種類・縮尺・通り芯。すべて純粋関数。
 * 紙の座標はポイント（1/72 インチ）、左上原点・y は下向き。
 * 図面座標(mm)は「X の最小番号の通り芯 × Y の最小番号の通り芯」を原点、x 東・y 北（紙の上を北とみなす）。
 */
import { PAPER_SCALES, detectDrawingScale } from '../underlay';

/** 線分。w は線の太さ（紙の上のポイント） */
export type PSeg = { x1: number; y1: number; x2: number; y2: number; w: number };
/** 文字。x, y は文字の中心、h は文字の高さ */
export type PText = { x: number; y: number; h: number; s: string };
/** truncated: 線が多すぎて途中までしか読んでいない */
export type VectorPage = { widthPt: number; heightPt: number; segs: PSeg[]; texts: PText[]; truncated?: boolean; /** 文字だけ読んで線は読まなかった（図面リスト・仕様書など） */ skipped?: boolean;
  /** 文字が正立するよう紙を時計回りに回した角度（横に寝かせて置いた図面）。下敷きの画像も同じだけ回す */ turn?: number };

export type SheetKind = 'plan' | 'foundation' | 'elevation' | 'section' | 'site' | 'detail' | 'other' | 'unknown';
export const SHEET_LABEL: Record<SheetKind, string> = {
  plan: '平面図', foundation: '基礎伏図', elevation: '立面図', section: '断面図', site: '配置図', detail: '展開図・詳細図', other: '図面リスト・仕様書など', unknown: '種類不明',
};

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const PT_MM = 25.4 / 72;

// 先に書いたものを優先（「基礎伏図」は「伏図」より先、「平面詳細図」は「詳細図」より先）
const TITLE_WORDS: [RegExp, SheetKind][] = [
  [/基礎伏図|基礎図|基礎配筋図/, 'foundation'],
  [/平面詳細図|平面図|間取り?図/, 'plan'],
  [/立面図/, 'elevation'],
  // 「平均GL算定図」「平均地盤算定図」は敷地と家の外形・高さが入った配置図の一種（実物 2026-11-29。配置図が別に無い図面一式がある）
  [/配置図|敷地図|平均(GL|地盤)算定図/, 'site'],
  // 「断面詳細図」は詳細図（「断面図」の文字を含まない）
  [/断面図/, 'section'],
  [/展開図|矩計図|詳細図|伏図|仕上表|建具表|面積表|案内図/, 'detail'],
];
/** 平面図でない図面のファイル名（図面名の無い図面を平面図とみるときに除く） */
const NOT_PLAN_FILE = /展開|伏|立面|断面|矩計|詳細|配線|設備|電気|配置|案内|求積/;
/** 平面図の部屋名（図面名の無い平面図を見分ける手がかり） */
const ROOM_WORD = /^(LDK|DK|WC|UB|PS|SC|WIC|玄関|洗面(所|室)?|脱衣(所|室)?|浴室|便所|トイレ|台所|キッチン|居間|寝室|和室|洋室|子供室|納戸|廊下|ホール|Hall|Ent(rance)?|Sanitary|Bath|Kitchen|Living|Bedroom|MBR)$/i;
/** 表題欄の図面名がこれなら、平面図などの文字が入っていても読まない（図面リスト・仕様書・法規・日影・斜線・面積・建具・天井伏など） */
const OTHER_TITLE = /図面(リスト|目録|一覧)|仕様書|法規|日影|斜線|天空率|平均地盤|求積|面積|建具|KEYPLAN|天井伏|展開図|仕上表|概要書/i;

/**
 * 表題欄の「図面名称」の値（同じ行の右、無ければすぐ下）。図面一式の PDF では、図面の中の文字（図面リストの「1階平面図」、
 * 詳細の「S=1/20」など）より、表題欄の名前が確か
 */
export function titleBlockName(texts: PText[]): string | null {
  const isLabel = (s: string) => /^(図面名称|図面名|図名|図面名称:)$/.test(s);
  const stop = /^(図面番号|図番|縮尺|縮尺:|尺度|SCALE|工事名称|工事名|工事場所|日付|設計|製図|備考|承認|検図|NO\.?$)/i;
  for (const lab of texts.filter((t) => isLabel(norm(t.s)))) {
    const right = texts.filter((t) => t !== lab && Math.abs(t.y - lab.y) <= Math.max(lab.h, t.h) * 0.8 && t.x > lab.x && t.x - lab.x < 450).sort((a, b) => a.x - b.x);
    for (const t of right) {
      const s = norm(t.s);
      if (stop.test(s)) break;
      // 図面名は見出しより小さくない文字
      if (s.length >= 2 && t.h >= lab.h * 0.9) return s;
    }
    const below = texts.filter((t) => t !== lab && t.y > lab.y && t.y - lab.y < lab.h * 4 && Math.abs(t.x - lab.x) < 80).sort((a, b) => a.y - b.y);
    if (below[0] && !stop.test(norm(below[0].s))) return norm(below[0].s);
  }
  return null;
}

/**
 * 図面名 → 階。「1階平面図」→[1]、「2~4階平面図」→[2,3,4]（同じ平面の階）、「R階平面図」「屋上」→ roof。無ければ []
 */
export function floorsOfTitle(title: string): { floors: number[]; roof: boolean } {
  const t = norm(title);
  // 屋上・塔屋（「R階平面図」「RF平面図」「屋上平面図」「PH階」）。「RC造…」などは屋上にしない
  if (/^(R|PH)(階|F)(?!L)|^(屋上|塔屋|屋根伏)|R階|RF平面/.test(t)) return { floors: [], roof: true };
  const r = /(\d{1,2})[~〜～\-－・,、](\d{1,2})(?:階|F)(?!建)/i.exec(t);
  if (r) {
    const a = Number(r[1]), b = Number(r[2]);
    if (b >= a && b - a < 30) return { floors: Array.from({ length: b - a + 1 }, (_, i) => a + i), roof: false };
  }
  // 「2階建て」は階ではない
  // 「1階・2階平面図」のように並べた階
  const all = [...t.matchAll(/(\d{1,2})(?:階|F)(?!建)/gi)].map((x) => Number(x[1]));
  if (all.length > 1 && /(\d{1,2})(?:階|F)[・、,](\d{1,2})(?:階|F)/i.test(t)) return { floors: [...new Set(all)].sort((a, b) => a - b), roof: false };
  // 「2階建て」は階ではない
  const m = /(\d{1,2})(?:階|F)(?!建)/i.exec(t);
  return { floors: m ? [Number(m[1])] : [], roof: false };
}

/** 同じ階の平面図が複数あるときの順位（小さいほど使う）: 平面図 → 平面詳細図 → 階段・部分・KEY など */
export function planRank(title: string): number {
  const t = norm(title);
  if (/階段|部分|KEY|建具|住戸|拡大/i.test(t)) return 2;
  if (/詳細/.test(t)) return 1;
  return 0;
}

function titleKind(s: string): SheetKind | null {
  // 「展開図参照」「別紙参照」は他の図面を指す注記。「※展開図」（「参照」が次の行に分かれた注記）も（2026-12-23 大底邸の 2 階平面詳細図）
  if (/参照|別紙|による/.test(s) || /^[※＊*]/.test(s)) return null;
  for (const [re, kind] of TITLE_WORDS) if (re.test(s)) return kind;
  return null;
}

/**
 * 図面の種類を図面名の文字から決める。いちばん大きい文字の図面名を採る（同じ大きさなら TITLE_WORDS の順）。
 * 文字から決まらなければファイル名を見る。floor は「2階平面図」の 2（無ければ 1）。
 */
export function classifySheet(texts: PText[], fileName = ''): { kind: SheetKind; floor: number; floors: number[]; roof: boolean; title: string } {
  // 表題欄に図面名があればそれで決める
  const tb = titleBlockName(texts);
  if (tb) {
    const tk = titleKind(tb);
    const kind: SheetKind | null = OTHER_TITLE.test(tb) && tk !== 'site' ? 'other' : tk;
    if (kind) {
      const f = floorsOfTitle(tb);
      const floors = kind === 'plan' && !f.floors.length && !f.roof ? [1] : f.floors;
      return { kind, floor: floors[0] ?? 1, floors, roof: f.roof, title: tb };
    }
  }
  let best: { kind: SheetKind; h: number; title: string } | null = null;
  const order = (k: SheetKind) => TITLE_WORDS.findIndex(([, x]) => x === k);
  for (const t of texts) {
    const s = norm(t.s);
    const kind = titleKind(s);
    if (!kind) continue;
    if (!best || t.h > best.h * 1.05 || (t.h >= best.h * 0.95 && order(kind) < order(best.kind))) best = { kind, h: t.h, title: s };
  }
  if (!best) {
    const kind = titleKind(norm(fileName.replace(/\.[^.]+$/, '')));
    if (kind) best = { kind, h: 0, title: norm(fileName) };
  }
  if (!best) {
    // 図面名も表題欄も無い平面図（CAD の画面を「Microsoft Print to PDF」で印刷したもの。ファイル名は「…1階.pdf」、2026-12-25 実物）:
    // 通り芯の番号が X・Y とも 2 つ以上（立面図・断面図は片方だけ）、部屋名が 2 つ以上あれば平面図とみる。階はファイル名から。
    // ファイル名が展開図・伏図・立面・断面・詳細・設備などなら平面図にしない
    const base = norm(fileName.replace(/\.[^.]+$/, ''));
    const labels = new Set(texts.map((t) => norm(t.s).toUpperCase()).filter((s) => /^[XY]\d{1,2}$/.test(s)));
    const nX = [...labels].filter((s) => s[0] === 'X').length, nY = labels.size - nX;
    const fileFloor = floorsOfTitle(base);
    const rooms = new Set(texts.map((t) => norm(t.s)).filter((s) => ROOM_WORD.test(s))).size;
    if (nX >= 2 && nY >= 2 && rooms >= 2 && !OTHER_TITLE.test(base) && !NOT_PLAN_FILE.test(base)) {
      const floors = fileFloor.floors.length ? fileFloor.floors : fileFloor.roof ? [] : [1];
      return { kind: 'plan', floor: floors[0] ?? 1, floors, roof: fileFloor.roof, title: norm(fileName.replace(/\.[^.]+$/, '')) };
    }
    return { kind: 'unknown', floor: 1, floors: [], roof: false, title: '' };
  }
  const all = texts.map((t) => norm(t.s));
  // 「2階平面図」「2~4階平面図」「2F平面図」。図面名に無ければ「2階」「2F」だけの文字（表題欄で分かれている図面）
  const f = floorsOfTitle(best.title);
  const lone = best.kind === 'plan' && !f.floors.length && !f.roof ? all.map((s) => /^(\d)(?:階|F)$/i.exec(s)).find(Boolean) : null;
  const floors = f.floors.length ? f.floors : lone ? [Number(lone[1])] : best.kind === 'plan' && !f.roof ? [1] : [];
  return { kind: best.kind, floor: floors[0] ?? 1, floors, roof: f.roof, title: best.title };
}

export type GridLine = { n: number; pos: number };
/** 通り芯。xs は X1, X2…の紙の x 座標、ys は Y1, Y2…の紙の y 座標（番号順） */
export type Grid = { xs: GridLine[]; ys: GridLine[] };

/** 「X1」「Y10」の文字から通り芯の位置を読む。上下（左右）の両側に同じ番号があれば平均する */
export function readGrid(texts: PText[]): Grid | null {
  const acc = { X: new Map<number, number[]>(), Y: new Map<number, number[]>() };
  for (const t of texts) {
    const m = /^([XY])(\d{1,2})$/.exec(norm(t.s).toUpperCase());
    if (!m) continue;
    const a = acc[m[1] as 'X' | 'Y'], n = Number(m[2]);
    a.set(n, [...(a.get(n) ?? []), m[1] === 'X' ? t.x : t.y]);
  }
  const lines = (a: Map<number, number[]>): GridLine[] =>
    [...a].map(([n, v]) => {
      // 凡例などに同じ文字が紛れても影響しないよう中央値
      const s = [...v].sort((p, q) => p - q);
      return { n, pos: s[Math.floor((s.length - 1) / 2)] };
    }).sort((p, q) => p.n - q.n);
  const xs = lines(acc.X), ys = lines(acc.Y);
  // 番号が増えるほど X は右、Y は上（紙では y が減る）でなければ通り芯ではない
  const mono = (g: GridLine[], sign: number) => g.every((l, i) => i === 0 || (l.pos - g[i - 1].pos) * sign > 0);
  if (xs.length >= 2 && ys.length >= 2 && mono(xs, 1) && mono(ys, -1)) return { xs, ys };
  // X1・Y1 が無ければ、木造住宅のいろは番付（い・ろ・は… と 1・2・3…）
  return readKanaGrid(texts);
}

/** いろは番付の順（い=1, ろ=2…） */
const IROHA = 'いろはにほへとちりぬるをわかよたれそつねならむうゐのおくやまけふこえてあさきゆめみしゑひもせす';
const KANJI_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十'];
const gridLabel = (s: string) => norm(s).replace(/通り?$/, '');

/** 「い」「イ」「い通り」→ 1、「ろ」→ 2…。いろは 1 文字でなければ null */
export function irohaNumber(s: string): number | null {
  const t = gridLabel(s);
  if (t.length !== 1) return null;
  const c = t.charCodeAt(0);
  // カタカナはひらがなに
  const i = IROHA.indexOf(c >= 0x30a1 && c <= 0x30f6 ? String.fromCharCode(c - 0x60) : t);
  return i >= 0 ? i + 1 : null;
}
/** 番付の数字（「1」〜「60」「一」〜「二十」「1通り」）。それ以外は null */
function gridNumber(s: string): number | null {
  const t = gridLabel(s);
  if (/^\d{1,2}$/.test(t)) { const n = Number(t); return n >= 1 && n <= 60 ? n : null; }
  const k = KANJI_NUM.indexOf(t);
  return k >= 0 ? k + 1 : null;
}

type Label = { n: number; x: number; y: number; h: number };
/** 1 番号あたりの間隔（紙の pt、中央値） */
function stepPitch(g: GridLine[]): number {
  const d = g.slice(1).map((l, i) => Math.abs(l.pos - g[i].pos) / (l.n - g[i].n)).sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)];
}
/**
 * 同じ行（dir 'h': y がそろう）・同じ列（'v': x がそろう）に並ぶ番付の文字のうち、番号順に位置が一方向へ進むもの（3 つ以上）。
 * accept を満たす並びのうち、いちばん多く並ぶものを返す。pos は並びに沿った紙の座標
 */
function labelLine(ls: Label[], dir: 'h' | 'v', accept: (g: GridLine[]) => boolean = () => true): GridLine[] | null {
  const across = (l: Label) => (dir === 'h' ? l.y : l.x), along = (l: Label) => (dir === 'h' ? l.x : l.y);
  let best: GridLine[] | null = null;
  for (const seed of ls) {
    const tol = Math.max(seed.h, 2) * 1.2;
    const byN = new Map<number, number[]>();
    for (const l of ls) if (Math.abs(across(l) - across(seed)) <= tol) byN.set(l.n, [...(byN.get(l.n) ?? []), along(l)]);
    // 同じ番号が離れて 2 つある行は、番付でない数字と混ざっている
    if ([...byN.values()].some((v) => Math.max(...v) - Math.min(...v) > tol)) continue;
    const g = [...byN].map(([n, v]) => ({ n, pos: v[0] })).sort((p, q) => p.n - q.n);
    if (g.length < 3) continue;
    const sign = Math.sign(g[1].pos - g[0].pos);
    if (!sign || !g.every((l, i) => i === 0 || Math.sign(l.pos - g[i - 1].pos) === sign) || !accept(g)) continue;
    if (!best || g.length > best.length) best = g;
  }
  return best;
}

/**
 * いろは番付の通り芯（2026-11-29 実物: 平面詳細図の通り芯が「い・ろ・は…」と「1・2・3…」で、X1・Y1 の文字が無い）。
 * いろはが横に並べば いろは = X・数字 = Y、縦に並べば逆。番号の向き（右・左、上・下）はどちらでもよい（図面どうしは番号で合わせる）。
 * 数字は 1 番号あたりの間隔が いろは の 0.4〜2.5 倍の並びだけ（階段の段の番号などと見分ける）
 */
export function readKanaGrid(texts: PText[]): Grid | null {
  const kana: Label[] = [], nums: Label[] = [];
  for (const t of texts) {
    const k = irohaNumber(t.s), n = gridNumber(t.s);
    if (k) kana.push({ n: k, x: t.x, y: t.y, h: t.h });
    if (n) nums.push({ n, x: t.x, y: t.y, h: t.h });
  }
  if (kana.length < 3 || nums.length < 3) return null;
  const kh = labelLine(kana, 'h'), kv = labelLine(kana, 'v');
  const horizontal = (kh?.length ?? 0) >= (kv?.length ?? 0);
  const k = horizontal ? kh : kv;
  if (!k) return null;
  const pk = stepPitch(k);
  const n = labelLine(nums, horizontal ? 'v' : 'h', (g) => stepPitch(g) >= pk * 0.4 && stepPitch(g) <= pk * 2.5);
  if (!n) return null;
  return horizontal ? { xs: k, ys: n } : { xs: n, ys: k };
}

/** 寸法の数字（「8,500」「8500」）。300mm 以上 */
const dimNumber = (s: string): number | null => {
  const m = /^(\d{1,2}),(\d{3})$/.exec(s) ?? /^(\d{3,5})$/.exec(s);
  const v = m ? Number(m.slice(1).join('')) : NaN;
  return v >= 300 ? v : null;
};

/**
 * 通り芯の間隔と寸法の数字から縮尺: 隣り合う通り芯の間の紙の長さ × 縮尺 に合う寸法の数字（±1%）がいちばん多い縮尺。
 * RC の図面（通り芯の間隔が 910・1000 の倍数でない）や、詳細の「S=1/20」だけが書かれた図面でも、本体の縮尺が分かる。
 * 合う間隔が 2 つ以上（間隔が 1 つなら 1 つ）で、ほかの縮尺より多いときだけ
 */
export function scaleFromGridDims(texts: PText[], grid: Grid): number | undefined {
  const scored = PAPER_SCALES.map((n) => ({ n, hits: gridDimHits(texts, grid, n) })).sort((a, b) => b.hits - a.hits);
  // 合う間隔が 2 つ以上（たまたま 1 つ合うだけでは決めない）で、ほかの縮尺よりはっきり多い
  return scored[0].hits >= 2 && scored[0].hits > (scored[1]?.hits ?? 0) ? scored[0].n : undefined;
}

/** 縮尺 1/n のとき、隣り合う通り芯の間隔（紙の長さ × n）に合う寸法の数字（±1%）がある間隔の数 */
export function gridDimHits(texts: PText[], grid: Grid, n: number): number {
  const dims = texts.map((t) => dimNumber(norm(t.s))).filter((v): v is number => v !== null);
  const gaps = (g: GridLine[]) => g.slice(1).map((l, i) => Math.abs(l.pos - g[i].pos)).filter((d) => d > 3);
  return [...gaps(grid.xs), ...gaps(grid.ys)].filter((g) => { const mm = g * PT_MM * n; return dims.some((d) => Math.abs(d - mm) <= Math.max(15, d * 0.01)); }).length;
}

/** 寸法の数字（「7,280」「11,147.5」「≒8,259」）。300mm 以上 */
const dimValue = (s: string): number | null => {
  const m = /^[≒約]?((?:\d{1,3}(?:,\d{3})+)|\d{3,6})(\.\d+)?$/.exec(norm(s));
  const v = m ? Number(m[1].replace(/,/g, '') + (m[2] ?? '')) : NaN;
  return v >= 300 ? v : null;
};

/**
 * 寸法線から縮尺: 寸法の数字のすぐ横（真ん中あたり）のいちばん近い水平・垂直の線の紙の長さ × 縮尺 が数字に合う（±1.5%）縮尺。
 * たまたま合うのを避けるため、3 か所以上で合い、寸法の数字の半分以上が同じ縮尺で、ほかの縮尺より多いときだけ。
 * 通り芯も縮尺の文字も無い図面のため（重い図面では数字・線の数で打ち切る）
 */
export function scaleFromDimLines(texts: PText[], segs: PSeg[]): number | undefined {
  const dims = texts.flatMap((t) => { const v = dimValue(t.s); return v === null ? [] : [{ t, v }]; });
  if (dims.length < 3 || dims.length > 600) return undefined;
  const lines = segs.filter((g) => (Math.abs(g.x2 - g.x1) < 0.5 || Math.abs(g.y2 - g.y1) < 0.5) && Math.hypot(g.x2 - g.x1, g.y2 - g.y1) >= 10);
  if (lines.length * dims.length > 40_000_000) return undefined;
  const votes = new Map<number, number>();
  for (const { t, v } of dims) {
    const near = Math.max(8, t.h * 1.5);
    let best: { off: number; /** 合った縮尺 */ L: number } | null = null;
    for (const g of lines) {
      const hz = Math.abs(g.y2 - g.y1) < 0.5;
      const L = hz ? Math.abs(g.x2 - g.x1) : Math.abs(g.y2 - g.y1);
      const [lo, hi] = hz ? [Math.min(g.x1, g.x2), Math.max(g.x1, g.x2)] : [Math.min(g.y1, g.y2), Math.max(g.y1, g.y2)];
      const along = hz ? t.x : t.y, off = hz ? Math.abs(t.y - g.y1) : Math.abs(t.x - g.x1);
      if (off > near || along < lo + L * 0.25 || along > hi - L * 0.25) continue;
      // 縮尺に合う線のうち、数字にいちばん近い 1 本だけ（1 つの数字が複数の縮尺に票を入れない）
      const n = v / (L * PT_MM);
      const sc = PAPER_SCALES.find((p) => Math.abs(n - p) / p <= 0.015);
      if (sc && (!best || off < best.off)) best = { off, L: sc };
    }
    if (best) votes.set(best.L, (votes.get(best.L) ?? 0) + 1);
  }
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  return top && top[1] >= 3 && top[1] * 2 >= dims.length && top[1] > (ranked[1]?.[1] ?? 0) ? top[0] : undefined;
}

/**
 * 縮小・拡大して印刷した図面の倍率のずれ（2026-12-23 大底邸: 1/50 の図面を A3 に 97% で「用紙に合わせて」書き出し、通り芯 910 が 880 になった）。
 * 縮尺 1/s として、通り芯の間隔・寸法線の長さと寸法の数字の比（実際 ÷ 縮尺どおり）を集め、0.92〜1.08 の中で 3 つ以上（通り芯は間隔の種類で数える）
 * そろった比（±0.5%）を返す。ずれが 1% 未満・そろわないときは 1
 */
export function printFactor(texts: PText[], grid: Grid | null, segs: PSeg[] | undefined, s: number): number {
  const ratios: number[] = [];
  const near = (want: number, vals: number[]) => vals.filter((d) => d / want >= 0.92 && d / want <= 1.08).map((d) => d / want);
  if (grid) {
    const dims = [...new Set(texts.map((t) => dimNumber(norm(t.s))).filter((v): v is number => v !== null))];
    const gaps = [...grid.xs, ...grid.ys].length ? [grid.xs, grid.ys].flatMap((g) => g.slice(1).map((l, i) => Math.abs(l.pos - g[i].pos))) : [];
    const kinds = [...new Set(gaps.filter((d) => d > 3).map((d) => Math.round(d * 2) / 2))];
    // 間隔ごとに 1 票: 縮尺どおりの数字（±0.5%）があれば 1、無ければ近い数字が 1 つだけのときその比
    for (const g of kinds) { const r = near(g * PT_MM * s, dims); if (r.some((x) => Math.abs(x - 1) <= 0.005)) ratios.push(1); else if (r.length === 1) ratios.push(r[0]); }
  }
  if (segs) {
    const dims = texts.flatMap((t) => { const v = dimValue(t.s); return v === null ? [] : [{ t, v }]; });
    const lines = segs.filter((g) => (Math.abs(g.x2 - g.x1) < 0.5 || Math.abs(g.y2 - g.y1) < 0.5) && Math.hypot(g.x2 - g.x1, g.y2 - g.y1) >= 10);
    if (dims.length <= 600 && lines.length * dims.length <= 40_000_000) for (const { t, v } of dims) {
      const lim = Math.max(8, t.h * 1.5);
      let best: { off: number; r: number } | null = null;
      for (const g of lines) {
        const hz = Math.abs(g.y2 - g.y1) < 0.5;
        const L = hz ? Math.abs(g.x2 - g.x1) : Math.abs(g.y2 - g.y1);
        const [lo, hi] = hz ? [Math.min(g.x1, g.x2), Math.max(g.x1, g.x2)] : [Math.min(g.y1, g.y2), Math.max(g.y1, g.y2)];
        const along = hz ? t.x : t.y, off = hz ? Math.abs(t.y - g.y1) : Math.abs(t.x - g.x1);
        if (off > lim || along < lo + L * 0.25 || along > hi - L * 0.25) continue;
        const r = v / (L * PT_MM * s);
        if (r >= 0.92 && r <= 1.08 && (!best || off < best.off)) best = { off, r };
      }
      if (best) ratios.push(best.r);
    }
  }
  if (ratios.length < 3) return 1;
  // いちばん多くの比が ±0.5% に入る値
  let top = { r: 1, n: 0 };
  for (const r of ratios) { const n = ratios.filter((x) => Math.abs(x / r - 1) <= 0.005).length; if (n > top.n) top = { r, n }; }
  const set = ratios.filter((x) => Math.abs(x / top.r - 1) <= 0.005);
  const r = set.reduce((a, b) => a + b, 0) / set.length;
  return top.n >= 3 && top.n * 2 >= ratios.length && Math.abs(r - 1) >= 0.01 ? r : 1;
}

/** 通り芯の間隔（紙の pt）でいちばん多いもの */
function modalPitch(g: GridLine[]): number {
  const d = g.slice(1).map((l, i) => Math.abs(l.pos - g[i].pos) / (l.n - g[i].n)).sort((a, b) => a - b);
  return d[Math.floor(d.length / 2)];
}

/**
 * 縮尺（1/n の n）。図面の文字 → 無ければ通り芯の間隔が 910mm（尺モジュール）か 1000mm に最も近くなる縮尺。
 * guessed: 文字から読めず推定した
 */
export type SheetScale = { scale: number; guessed: boolean; /** 寸法線から推定 */ byDims?: boolean; /** 縮小・拡大して印刷した図面: 図面に書かれた縮尺（scale はずれを直した値で小数になる） */ nominal?: number };
/** 縮尺の書き方（「1/50」。縮小印刷なら「1/50・97% で印刷」） */
export const scaleText = (sc: SheetScale) => sc.nominal ? `1/${sc.nominal}・${Math.round((sc.nominal / sc.scale) * 100)}% で印刷` : `1/${sc.scale}`;

export function sheetScale(texts: PText[], grid: Grid | null, segs?: PSeg[]): SheetScale | null {
  const s = detectDrawingScale(texts.map((t) => t.s));
  // 縮小・拡大して印刷した図面（「用紙に合わせて」書き出した PDF）: 書かれた縮尺のまま、紙の長さを倍率で直す
  if (s) {
    const f = printFactor(texts, grid, segs, s);
    if (f !== 1) return { scale: s * f, guessed: false, nominal: s };
  }
  // 通り芯の間隔と寸法の数字が合う縮尺: 文字の縮尺が無いとき、または文字の縮尺では合う寸法がその半分以下
  // （図の中の詳細の「S=1/20」だけが書かれていて、たまたま 1〜2 か所合う）ときに使う
  if (grid) {
    const d = scaleFromGridDims(texts, grid);
    if (d && (!s || (s !== d && gridDimHits(texts, grid, s) * 2 <= gridDimHits(texts, grid, d)))) return { scale: d, guessed: false };
  }
  if (s && !grid) return { scale: s, guessed: false };
  // 表題欄の「1/50」だけの文字（「SCALE」の欄と別の文字列になっている図面）。違う値が混ざるなら採らない
  const lone = new Set(texts.map((t) => /^1[/:](\d{2,3})$/.exec(norm(t.s))).filter(Boolean).map((m) => Number(m![1])));
  const title = lone.size === 1 && (PAPER_SCALES as readonly number[]).includes([...lone][0]) ? [...lone][0] : undefined;
  if (!grid) {
    if (title) return { scale: title, guessed: false };
    // 通り芯も縮尺の文字も無い図面（申請図・設備図など）: 寸法線と寸法の数字から
    const d = segs ? scaleFromDimLines(texts, segs) : undefined;
    return d ? { scale: d, guessed: true, byDims: true } : null;
  }
  const pitch = modalPitch(grid.xs) * PT_MM;
  let best: { scale: number; err: number } | null = null;
  for (const n of PAPER_SCALES) for (const mod of [910, 1000]) {
    const err = Math.abs(pitch * n - mod) / mod;
    if (!best || err < best.err) best = { scale: n, err };
  }
  const fromGrid = best && best.err < 0.03 ? best.scale : undefined;
  if (s) {
    // 文字の縮尺で通り芯の間隔が半間・1m の倍数にならず、通り芯からは別の縮尺が出るなら、文字は別の図（詳細図など）の縮尺
    const real = pitch * s;
    const plausible = [455, 500].some((mod) => Math.abs(real / mod - Math.round(real / mod)) < 0.06 && real >= mod * 0.9);
    return !plausible && fromGrid && fromGrid !== s ? { scale: fromGrid, guessed: true } : { scale: s, guessed: false };
  }
  if (fromGrid) return { scale: fromGrid, guessed: fromGrid !== title };
  return title ? { scale: title, guessed: false } : null;
}

/** 紙の座標 → 図面座標(mm) の変換。ox, oy は原点（紙の pt）、k は 1pt あたりの mm */
export type ToWorld = { ox: number; oy: number; k: number };

/**
 * 紙を時計回りに q° 回したページ（線・文字の位置。紙の縦横は 90°・270° で入れ替わる）。
 * 家に対して横向き・逆さまに描かれた配置図を、平面図と同じ向きにして合わせるのに使う
 */
export function rotatePage(page: VectorPage, q: 90 | 180 | 270): VectorPage {
  const f = (x: number, y: number) => rotatePoint(page, q, { x, y });
  return {
    ...page,
    widthPt: q === 180 ? page.widthPt : page.heightPt, heightPt: q === 180 ? page.heightPt : page.widthPt,
    segs: page.segs.map((g) => { const a = f(g.x1, g.y1), b = f(g.x2, g.y2); return { ...g, x1: a.x, y1: a.y, x2: b.x, y2: b.y }; }),
    texts: page.texts.map((t) => ({ ...t, ...f(t.x, t.y) })),
  };
}

/** 紙を時計回りに q° 回したときの、紙の上の点の行き先 */
export function rotatePoint(page: Pick<VectorPage, 'widthPt' | 'heightPt'>, q: 90 | 180 | 270, p: { x: number; y: number }): { x: number; y: number } {
  const W = page.widthPt, H = page.heightPt;
  return q === 90 ? { x: H - p.y, y: p.x } : q === 180 ? { x: W - p.x, y: H - p.y } : { x: p.y, y: W - p.x };
}
export const toWorldX = (t: ToWorld, x: number) => (x - t.ox) * t.k;
export const toWorldY = (t: ToWorld, y: number) => (t.oy - y) * t.k;

/** 基準の図面（通り芯の最小番号を原点にする） */
export function baseTransform(grid: Grid, scale: number): ToWorld {
  return { ox: grid.xs[0].pos, oy: grid.ys[0].pos, k: PT_MM * scale };
}

/** 通り芯の番号 → 図面座標(mm) */
export type GridWorld = { xs: Map<number, number>; ys: Map<number, number> };
export function gridWorld(grid: Grid, t: ToWorld): GridWorld {
  return { xs: new Map(grid.xs.map((l) => [l.n, toWorldX(t, l.pos)])), ys: new Map(grid.ys.map((l) => [l.n, toWorldY(t, l.pos)])) };
}

/**
 * 別の図面を、同じ番号の通り芯が重なるように合わせる。縮尺は通り芯の間隔から決める（文字の縮尺より確実）。
 * 共通の通り芯が X・Y それぞれ 2 本以上無ければ null。
 * shiftX / shiftY: この図面の番号 n を、基準の図面の n + shift とみなす（図面どうしで番号が 1 つずれていることがある）。
 */
export function alignTransform(grid: Grid, base: GridWorld, shiftX = 0, shiftY = 0): ToWorld | null {
  const pairs = (g: GridLine[], w: Map<number, number>, shift: number) => g.filter((l) => w.has(l.n + shift)).map((l) => ({ p: l.pos, w: w.get(l.n + shift)! }));
  const px = pairs(grid.xs, base.xs, shiftX), py = pairs(grid.ys, base.ys, shiftY);
  if (px.length < 2 || py.length < 2) return null;
  const span = (a: { p: number; w: number }[]) => Math.abs(a.at(-1)!.w - a[0].w) / Math.abs(a.at(-1)!.p - a[0].p);
  const k = (span(px) + span(py)) / 2;
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  return { k, ox: mean(px.map((q) => q.p - q.w / k)), oy: mean(py.map((q) => q.p + q.w / k)) };
}

export const PT_TO_MM = PT_MM;
