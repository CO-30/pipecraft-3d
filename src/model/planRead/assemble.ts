/**
 * 図面一式（平面図・基礎伏図・立面図…）→ 建物モデル。
 * 平面図の壁、基礎伏図の立上り、立面図の高さを、通り芯で位置を合わせて 1 つの建物にする。純粋関数。
 * 読み取れなかった項目は標準値で埋め、何を読めて何が標準値かを report に残す（使う人が確認できるように）。
 */
import { DEFAULT_FLOOR_HEIGHT, DEFAULT_SLAB, OPENING_DEFAULTS, addFloor, addOpening, addWall, clearHeight, emptyBuilding, resolveCorner, setWallsLocked, updateWall, wallsOnFloor, type Building, type Vec2 } from '../building';
import { membersOf, withMember } from '../members';
import { closeOutline, mergeGuides } from './closeOutline';
import { heavyWidth, detectStrips, significantWidths, WALL_STRIP, type StripOptions, type WSeg } from './strips';
import { FIXTURE_CATALOG, type FixtureType } from '../fixtures';
import { DEFAULT_GL_TO_FL } from '../levels';
import { facingWall, guessFixtures, type FixtureCandidate } from './fixtureGuess';
import { siteLabelItems } from './equipment';
import { alignSite, alignSiteByLines, readSite, type SiteItem } from './siteRead';
import { readBoundary, type BoundaryRead } from './siteBoundary';
import { readHatches } from '../hatch';
import { readFaucetSymbols } from './faucetSymbol';
import { readHandBasin, readSink } from './handBasin';
import { readShafts } from '../shaft';
import { readNorth } from './northRead';
import { DEFAULT_SLAB_BELOW_FOOTING, readHeights, readSlabOffset, slabMarks, type Heights } from './heights';
import {
  PT_TO_MM, SHEET_LABEL, alignTransform, baseTransform, classifySheet, gridWorld, planRank, readGrid, rotatePage, rotatePoint, scaleText, sheetScale, toWorldX, toWorldY,
  type Grid, type GridWorld, type SheetKind, type ToWorld, type VectorPage,
} from './sheet';
import { dropDimensionWalls, dropStrayWalls, wallsFromStrips, type WallSpec } from './walls';

export type SheetInput = { name: string; page: VectorPage };
export type SheetReport = { name: string; kind: SheetKind; label: string; used: boolean; note: string };
export type ImportReport = {
  sheets: SheetReport[];
  /** 読み取れたこと */
  found: string[];
  /** 標準値で埋めた・読めなかったこと（確認してほしいこと） */
  check: string[];
  /** check と同じ順の確からしさ: low = 読めなかった（人が入れる・直す）、mid = 推定・標準値・目安、info = お知らせ。無い・足りない所は mid */
  levels?: CheckLevel[];
};
export type CheckLevel = 'low' | 'mid' | 'info';
/** 下敷きにする平面図: sheets の番号と、紙の座標 → 図面座標の変換 */
export type PlanPlacement = { index: number; floorId: string; toWorld: ToWorld; scale: number; /** 縮尺の書き方（「1/50」「1/50・97% で印刷」） */ scaleLabel?: string; /** 配置図（下に薄く敷く） */ site?: boolean; /** 配置図を時計回りに何度回して合わせたか（家に対して横向き・逆さまに描かれた配置図） */ turn?: 90 | 180 | 270 };
/** 配置図から読んだもの（図面座標 mm）。levels: 敷地の高さ（設計 GL からの mm）、bm: BM から GL±0 までの高さ(mm) */
export type SiteResult = { items: { type: SiteItem['type']; x: number; y: number }[]; levels: { x: number; y: number; gl: number }[]; bm?: number; /** 「下水引込へ」の文字の位置（公共ますの記号が無いときの下流端の手がかり） */ sewerOut?: { x: number; y: number }; /** 「前面道路」の文字の位置（図面座標）と幅員(mm) */ road?: { x: number; y: number; width?: number }; /** 敷地境界と道路（図面座標 mm。読めたときだけ） */ boundary?: BoundaryRead; /** 真北の向き（紙の上から時計回りの度。配置図を回して合わせたときは回した後の向きなので、そのまま工事の方位） */ north?: number };
/** 器具の候補（どの階か付き）。使う人が確認してから置く */
export type PlacedCandidate = FixtureCandidate & { floorId: string };
export type PlanSetResult = { building: Building; designGL?: number; plans: PlanPlacement[]; fixtures: PlacedCandidate[]; report: ImportReport; site?: SiteResult; /** 1 階平面図の「床下点検口」の位置（図面座標 mm） */ hatches?: Vec2[]; /** 1 階平面図のパイプスペース（「PS」）の位置（図面座標 mm） */ shafts?: Vec2[] };

/** 配置図の記号と平面図の文字が同じ器具とみなす距離(mm)。文字は記号のすぐ横に書かれる */
const SITE_SAME_MM = 2500;
/**
 * 配置図で記号から置く器具（立水栓など）と同じ物を、平面図の文字から重ねて候補に出さない。
 * 記号の方が正しい位置なので、近くの同じ種類の文字の候補を除く（離れていれば別の器具として残す）
 */
export function dropSiteDuplicates(fixtures: PlacedCandidate[], site: SiteResult | undefined): PlacedCandidate[] {
  if (!site?.items.length) return fixtures;
  return fixtures.filter((c) => !site.items.some((i) => i.type === c.type && Math.hypot(i.x - c.x, i.y - c.y) < SITE_SAME_MM));
}

/** 図面から建物を作れないとき（使う人にそのまま見せる文） */
export class PlanReadError extends Error {
  override name = 'PlanReadError';
}

/** 基礎の立上りは壁より厚い（120〜400mm）。人通口は切れ目のまま残す */
const FOOTING_STRIP: StripOptions = { minT: 100, maxT: 420, minLen: WALL_STRIP.minLen };
/** 立面図から読めなかったときの標準値(mm): GL〜1階の床、GL〜基礎の天端 */
export const DEFAULT_FOOTING_TOP = 400;
/** 平面図の文字から配置図の物を拾う範囲（建物の周り）。公共ますは道路の近くにあるので広め。凡例は図面の端なので外れる */
const SITE_LABEL_MARGIN = 12000;
/** 配置図を線で合わせるとき、平面図の線を使う範囲（1 階の壁のまわり）。敷地境界は家から数 m。表題欄・図面の枠は入れない */
const SITE_LINE_MARGIN = 8000;
/** 配置図の家の外形を外周のつなぎの目安にするときの芯のずれ(mm。外形は壁芯か外面) と 1 本のつなぎの長さの上限(mm。南面の大きな窓) */
const SITE_OUTLINE_NEAR = 220, SITE_OUTLINE_LEG = 8000;
const OUTLINE_NOTE = '文字が線になっている PDF（CAD から印刷したときに文字が図形になったもの）で、図面の名前・縮尺・通り芯が読めません。「新しい工事」の「図面を取り込む」で下に敷き、縮尺を合わせてなぞってください。元の CAD で「文字を文字のまま」PDF にできれば自動で読めます';
const SCAN_NOTE = '線や文字のデータが入っていません（スキャンした画像だけの PDF は自動 3D では読めません）。「新しい工事」の「図面を取り込む」で下に敷き、「図面の縮尺」を選んで「🧱 壁を読み取る」を押すと、壁の候補を入れられます';
/** 通り芯の外側で線を読む範囲(mm)。外にある表・詳細図を壁と取り違えない */
const GRID_MARGIN = 2000;
/** 線の入っていない PDF（スキャン）とみなす本数 */
const MIN_SEGS = 200;

type Read = { index: number; name: string; page: VectorPage; kind: SheetKind; floor: number; floors: number[]; roof: boolean; title: string; grid: Grid | null; scale: ReturnType<typeof sheetScale> };
/** RC 造の壁の帯（木造の既定より厚い壁まで。柱（600 角など）は壁にしない） */
const RC_WALL_STRIP: StripOptions = { minT: 100, maxT: 400, minLen: 400 };
/** 窓と窓の間・角の短い壁とみなす長さの下限(mm) */
const STUB_MIN = 90;
/** 図面の文字に RC 造と書いてあるか */
const isRC = (pages: VectorPage[]) => pages.some((p) => p.texts.some((t) => /RC造|ＲＣ造|鉄筋コンクリート|壁式構造/.test(t.s.normalize('NFKC').replace(/\s+/g, ''))));

/** 注記の下線とみなす、文字の幅に対する線の長さの比 */
const UNDERLINE = [0.6, 2];
/**
 * 注記の下線（端から斜めの引出線が出ている、文字のすぐ下の横線）を除いた線（2026-12-23 実物: 太い下線が窓の線と組になって外壁の外の壁になった）
 */
function withoutNoteLines(page: VectorPage): VectorPage['segs'] {
  const slant = page.segs.filter((s) => Math.abs(s.x1 - s.x2) > 0.5 && Math.abs(s.y1 - s.y2) > 0.5 && Math.hypot(s.x1 - s.x2, s.y1 - s.y2) >= 5);
  const tip = (x: number, y: number) => slant.some((s) => Math.hypot(s.x1 - x, s.y1 - y) < 0.6 || Math.hypot(s.x2 - x, s.y2 - y) < 0.6);
  const under = (s: VectorPage['segs'][number]) => page.texts.some((t) => {
    const L = Math.abs(s.x1 - s.x2), w = textWidth(t);
    return s.y1 > t.y && s.y1 - t.y <= t.h * 1.5 && t.x > Math.min(s.x1, s.x2) && t.x < Math.max(s.x1, s.x2) && L >= w * UNDERLINE[0] && L <= w * UNDERLINE[1];
  });
  return page.segs.filter((s) => Math.abs(s.y1 - s.y2) > 0.1 || Math.abs(s.x1 - s.x2) < 5 || !under(s) || !(tip(s.x1, s.y1) || tip(s.x2, s.y2)));
}
/** 文字の幅の目安(pt): 全角は高さと同じ、半角は 0.6 倍 */
const textWidth = (t: { s: string; h: number }) => [...t.s].reduce((v, c) => v + (/[\x20-\x7e\uff61-\uff9f]/.test(c) ? 0.6 : 1), 0) * t.h;

function worldSegs(page: VectorPage, t: ToWorld, gw: GridWorld | null): WSeg[] {
  const all = withoutNoteLines(page).map((s) => ({ x1: toWorldX(t, s.x1), y1: toWorldY(t, s.y1), x2: toWorldX(t, s.x2), y2: toWorldY(t, s.y2), w: s.w }));
  if (!gw) return all;
  const xs = [...gw.xs.values()], ys = [...gw.ys.values()];
  const x0 = Math.min(...xs) - GRID_MARGIN, x1 = Math.max(...xs) + GRID_MARGIN, y0 = Math.min(...ys) - GRID_MARGIN, y1 = Math.max(...ys) + GRID_MARGIN;
  return all.filter((s) => Math.min(s.x1, s.x2) >= x0 && Math.max(s.x1, s.x2) <= x1 && Math.min(s.y1, s.y2) >= y0 && Math.max(s.y1, s.y2) <= y1);
}

/** 壁を読み、家の外の短い独立の帯（窓の記号の枠など）を除く */
function readWalls(page: VectorPage, t: ToWorld, gw: GridWorld | null, o: StripOptions): WallSpec[] {
  const texts = page.texts.map((x) => ({ x: toWorldX(t, x.x), y: toWorldY(t, x.y), s: x.s }));
  return dropStrayWalls(dropDimensionWalls(readWallsRaw(page, t, gw, o), texts, gw));
}

function readWallsRaw(page: VectorPage, t: ToWorld, gw: GridWorld | null, o: StripOptions, adaptive = o === RC_WALL_STRIP): WallSpec[] {
  const segs = worldSegs(page, t, gw);
  if (!heavyWidth(segs)) return [];
  const grid = gw ? { gridX: [...gw.xs.values()], gridY: [...gw.ys.values()] } : {};
  const walls = wallsFromStrips(detectStrips(segs, o), segs, { ...grid, stubs: detectStrips(segs, { ...o, minLen: STUB_MIN }) });
  // いちばん太い線が柱・枠など一部だけで、壁を次の太さで描いている図面（RC の図面に多い）: 外周の壁が通り芯の外周の
  // 半分にも満たなければ、次の太さの線まで含めて読み、壁がはっきり多くなるならそちらを採る
  const ws = significantWidths(segs);
  if (!adaptive || !gw || ws.length < 2) return walls;
  const xs = [...gw.xs.values()], ys = [...gw.ys.values()];
  const perimeter = 2 * (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys));
  const lenOf = (v: WallSpec[]) => v.reduce((s, w) => s + len(w), 0);
  if (lenOf(walls.filter((w) => w.kind === 'exterior')) >= perimeter * 0.5) return walls;
  const more = wallsFromStrips(detectStrips(segs, o, 0, ws[1] * 0.9), segs, grid);
  const ext = (v: WallSpec[]) => lenOf(v.filter((w) => w.kind === 'exterior'));
  return ext(more) >= ext(walls) * 1.5 && ext(more) > perimeter * 0.3 ? more : walls;
}

/** 2 つの図面の壁（立上り）の芯が重なっている長さの合計(mm)。位置合わせの確からしさ */
export function overlapLength(p: WallSpec[], q: WallSpec[]): number {
  let sum = 0;
  for (const a of p) for (const b of q) {
    const ah = Math.abs(a.a.y - a.b.y) < 1, bh = Math.abs(b.a.y - b.b.y) < 1;
    if (ah !== bh) continue;
    const [ac, a0, a1, bc, b0, b1] = ah ? [a.a.y, a.a.x, a.b.x, b.a.y, b.a.x, b.b.x] : [a.a.x, a.a.y, a.b.y, b.a.x, b.a.y, b.b.y];
    if (Math.abs(ac - bc) > 120) continue;
    sum += Math.max(0, Math.min(Math.max(a0, a1), Math.max(b0, b1)) - Math.max(Math.min(a0, a1), Math.min(b0, b1)));
  }
  return sum;
}

/**
 * 図面を基準（1 階平面図）へ合わせて壁を読む。通り芯の番号どおりに合わせたものと、番号を 1 つずらしたものを比べ、
 * 基準の壁といちばん重なるものを採る（平面図と基礎伏図で通り芯の番号が 1 つずれている図面があるため）。
 */
function alignedWalls(page: VectorPage, grid: Grid, base: GridWorld, ref: WallSpec[], o: StripOptions): { t: ToWorld; specs: WallSpec[]; shifted: boolean } | null {
  let best: { t: ToWorld; specs: WallSpec[]; shifted: boolean; score: number } | null = null;
  for (const [sx, sy] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const t = alignTransform(grid, base, sx, sy);
    if (!t) continue;
    const specs = readWalls(page, t, gridWorld(grid, t), o);
    const score = overlapLength(specs, ref);
    // 番号どおり（最初の候補）を優先し、ずらした方がはっきり良いときだけ替える
    if (!best || score > best.score * 1.2 + 1000) best = { t, specs, shifted: sx !== 0 || sy !== 0, score };
    // 番号どおりで半分以上重なっていれば、ずらした候補は試さない
    if (sx === 0 && sy === 0 && score >= 0.5 * Math.min(totalLength(specs), totalLength(ref)) && score > 0) break;
  }
  return best;
}

const totalLength = (ws: WallSpec[]) => ws.reduce((s, w) => s + Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y), 0);
const len = (w: { a: Vec2; b: Vec2 }) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
const mm = (v: number) => Math.round(v).toLocaleString('ja-JP');

/** 壁を足したあとで、開口部を「その位置にある壁」へ付ける（T 字で壁が分かれているため） */
/** 壁の候補の開口（外壁は窓・内壁はドア）を、その位置の壁に入れる */
export function addOpenings(b: Building, floorId: string, specs: WallSpec[]): { b: Building; count: number } {
  let count = 0;
  const maxH = clearHeight(b, floorId);
  for (const spec of specs) {
    const L = len(spec);
    for (const o of spec.openings) {
      const p = { x: spec.a.x + ((spec.b.x - spec.a.x) * o.offset) / L, y: spec.a.y + ((spec.b.y - spec.a.y) * o.offset) / L };
      for (const w of wallsOnFloor(b, floorId)) {
        const A = b.corners[w.a], B = b.corners[w.b];
        const wl = Math.hypot(B.x - A.x, B.y - A.y);
        const s = ((p.x - A.x) * (B.x - A.x) + (p.y - A.y) * (B.y - A.y)) / wl;
        const d = Math.abs((p.x - A.x) * (B.y - A.y) - (p.y - A.y) * (B.x - A.x)) / wl;
        if (d > 60 || s < 0 || s > wl) continue;
        // 壁の端から 50mm は残す。収まらない分は幅を詰める
        const half = Math.min(o.width / 2, s - 50, wl - s - 50);
        if (half < 150) continue;
        const type = spec.kind === 'exterior' ? 'window' : 'door';
        const def = OPENING_DEFAULTS[type];
        const height = Math.min(def.height, maxH - def.sill);
        if (!(height > 0)) continue;
        const r = addOpening(b, w.id, type, s, { width: Math.round(half * 2), height });
        if (r.openingId) { b = r.b; count++; }
        break;
      }
    }
  }
  return { b, count };
}

/** 方位の差（0〜180°） */
const angDiff = (a: number, b: number) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return Math.min(d, 360 - d); };

/**
 * 配置図の向きを決めて位置を合わせる。
 * 1. そのままで家の外形に合えばそのまま（平面図・配置図の両方に真北があり、ちょうど逆向きのときだけ 180° 回す: flipped）
 * 2. 合わなければ、そのままの向きで敷地境界などの線で合わせる（lines。今までどおり）
 * 3. それでも合わなければ紙を 90°・270°・180° 回して家の外形で試す（家に対して横向き・逆さまに描かれた配置図）。
 *    真北が平面図と食い違う向きは使わない。合う向きが 2 つ以上（長方形の家など）なら平面図の真北と同じ向きのものだけ。決められなければ合わせない（unsure）
 */
export function orientSite(page: VectorPage, k: number, ref: Parameters<typeof alignSite>[2], planNorth: number | undefined, lines: () => ToWorld | null):
  { turn?: 90 | 180 | 270; t: ToWorld | null; byWalls: boolean; unsure?: boolean; flipped?: boolean } {
  const north = readNorth(page)?.deg;
  /** q° 回したときの真北が平面図の真北と同じ向きか（どちらかが読めなければ undefined） */
  const agree = (q: number) => (planNorth === undefined || north === undefined ? undefined : angDiff(north + q, planNorth) <= 30);
  const t0 = alignSite(page, k, ref);
  if (t0) {
    if (agree(180)) { const t = alignSite(rotatePage(page, 180), k, ref); if (t) return { turn: 180, t, byWalls: true, flipped: true }; }
    return { t: t0, byWalls: true };
  }
  const tl = lines();
  if (tl) return { t: tl, byWalls: false };
  const hits = ([90, 270, 180] as const).filter((q) => agree(q) !== false).map((q) => ({ q, t: alignSite(rotatePage(page, q), k, ref) })).filter((h) => h.t);
  if (!hits.length) return { t: null, byWalls: false };
  const pick = hits.length === 1 ? hits[0] : ((m) => (m.length === 1 ? m[0] : undefined))(hits.filter((h) => agree(h.q)));
  if (!pick) return { t: null, byWalls: false, unsure: true };
  return { turn: pick.q, t: pick.t, byWalls: true };
}

/**
 * 図面一式から建物を作る。平面図が 1 枚も読めなければ PlanReadError。
 * 座標の原点は 1 階平面図の通り芯（X・Y の最小番号）の交点。通り芯の無い図面は紙の左下。
 */

export function buildFromSheets(inputs: SheetInput[]): PlanSetResult {
  const reads: Read[] = inputs.map((s, index) => {
    const c = classifySheet(s.page.texts, s.name);
    const grid = readGrid(s.page.texts);
    return { index, name: s.name, page: s.page, kind: c.kind, floor: c.floor, floors: c.floors, roof: c.roof, title: c.title, grid, scale: sheetScale(s.page.texts, grid, s.page.segs) };
  });
  const sheets: SheetReport[] = reads.map((r) => ({ name: r.name, kind: r.kind, label: SHEET_LABEL[r.kind], used: false, note: '' }));
  const found: string[] = [], check: string[] = [], levels: CheckLevel[] = [];
  /** 確かめてほしいことを足す（level: 確からしさ） */
  const ask = (text: string, level: CheckLevel = 'mid') => { check.push(text); levels.push(level); };
  const note = (r: Read, used: boolean, text: string) => { sheets[r.index] = { ...sheets[r.index], used, note: text }; };

  const vector = (r: Read) => r.page.segs.length >= MIN_SEGS;
  const plans = reads.filter((r) => r.kind === 'plan').sort((a, b) => a.floor - b.floor);
  // 屋上（R 階）の平面図は階にしない
  for (const r of plans.filter((p) => p.roof)) note(r, false, '屋上（R 階）の平面図は階にしていません');
  const strip = isRC(reads.map((r) => r.page)) ? RC_WALL_STRIP : WALL_STRIP;
  for (const r of plans.filter((p) => !vector(p))) note(r, false, SCAN_NOTE);
  for (const r of plans.filter((p) => vector(p) && !p.scale)) note(r, false, '縮尺を読み取れませんでした');
  const usable = plans.filter((p) => vector(p) && p.scale && !p.roof);
  // 同じ階の平面図が複数あれば 1 枚: 平面図 → 平面詳細図 → 階段・部分の順、同じなら通り芯のあるもの。
  // 「2～4階平面図」のように 1 枚が複数の階なら、その階すべてに使う
  const better = (r: Read, cur: Read) => planRank(r.title) - planRank(cur.title) || Number(!!cur.grid) - Number(!!r.grid);
  const byFloor = new Map<number, Read>();
  for (const r of usable) for (const n of r.floors.length ? r.floors : [r.floor]) {
    const cur = byFloor.get(n);
    if (!cur || better(r, cur) < 0) byFloor.set(n, r);
  }
  const usedPlans = new Set(byFloor.values());
  for (const r of usable) if (!usedPlans.has(r)) note(r, false, `${(r.floors.length ? r.floors : [r.floor]).join('・')}階の平面図が複数あるため使っていません`);
  if (!byFloor.size) {
    // 画像だけの PDF（スキャン）は文字も線も無いので種類も分からない
    if (inputs.length && inputs.every((i) => !i.page.texts.length && i.page.segs.length < MIN_SEGS)) throw new PlanReadError(SCAN_NOTE);
    // 線はあるが文字が 1 つも無い（CAD から印刷したときに文字が線＝アウトラインになった PDF）
    if (inputs.length && inputs.every((i) => !i.page.texts.length)) throw new PlanReadError(OUTLINE_NOTE);
    if (!plans.length) throw new PlanReadError('平面図が見つかりませんでした。図面名に「平面図」「平面詳細図」と入った PDF を選んでください');
    throw new PlanReadError(sheets.filter((s) => s.kind === 'plan').map((s) => s.note)[0] || '平面図を読み取れませんでした');
  }

  const floors = [...byFloor.keys()].sort((a, b) => a - b);
  const first = byFloor.get(floors[0])!;
  const base: GridWorld | null = first.grid ? gridWorld(first.grid, baseTransform(first.grid, first.scale!.scale)) : null;
  const firstT: ToWorld = first.grid ? baseTransform(first.grid, first.scale!.scale) : { ox: 0, oy: first.page.heightPt, k: PT_TO_MM * first.scale!.scale };
  /** 1 階の壁（他の図面の位置合わせの基準） */
  const refWalls = readWalls(first.page, firstT, base, strip);
  const SHIFT_NOTE = '通り芯の番号が 1 階平面図と 1 つずれていたので、壁の重なりで位置を合わせました';

  // 高さ（立面図）
  const heights: Heights = { floorToFloor: new Map(), topFloor: 1 };
  // 立面図・断面図の高さ（複数枚あれば、いちばん多い値）
  const votes = new Map<number, number[]>();
  // 立面図を先に（GL・軒高・基礎の高さは立面図の値。断面図は詳細の縮尺が混ざりやすいので、立面図に無いときだけ）
  for (const r of [...reads.filter((x) => x.kind === 'elevation'), ...reads.filter((x) => x.kind === 'section')]) {
    if (!r.scale) { note(r, false, '縮尺を読み取れませんでした'); continue; }
    const h = readHeights(r.page.texts, PT_TO_MM * r.scale.scale);
    heights.glToFl ??= h.glToFl;
    heights.footingTop ??= h.footingTop;
    if (heights.topToEaves === undefined && h.topToEaves !== undefined) { heights.topToEaves = h.topToEaves; heights.topFloor = h.topFloor; }
    for (const [n, v] of h.floorToFloor) (votes.get(n) ?? votes.set(n, []).get(n)!).push(v);
    const got = [h.glToFl && `GL〜1階の床 ${mm(h.glToFl)}`, h.topToEaves && `床〜軒高 ${mm(h.topToEaves)}`, h.footingTop && `基礎の高さ ${mm(h.footingTop)}`].filter(Boolean);
    note(r, got.length > 0 || h.floorToFloor.size > 0, got.length || h.floorToFloor.size ? `高さを読みました（${[...got, ...[...h.floorToFloor].map(([k, v]) => `${k}階 ${mm(v)}`)].join('、')}）` : '高さの文字（GL・1階FL・軒高）が見つかりませんでした');
  }
  for (const [n, v] of votes) {
    const c = new Map<number, number>();
    for (const x of v) c.set(x, (c.get(x) ?? 0) + 1);
    heights.floorToFloor.set(n, [...c].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0][0]);
  }

  const hasElevation = reads.some((r) => r.kind === 'elevation' || r.kind === 'section');
  // 階と壁
  let b = emptyBuilding();
  const placements: PlanPlacement[] = [];
  const fixtures: PlacedCandidate[] = [];
  const hatches: Vec2[] = [], shafts: Vec2[] = [];
  const topFloor = floors.at(-1)!;
  const aligned = new Map<Read, { t: ToWorld; specs: WallSpec[]; shifted: boolean } | null>();
  for (let n = 1; n <= topFloor; n++) {
    // 軒高までの高さは、立面図の最上階がこの建物の最上階と同じときだけ使う（2 階建てで「1FL」しか無い立面図の値を 1 階分にしない）
    const fromDrawing = heights.floorToFloor.get(n) ?? (n === topFloor && heights.topFloor === topFloor ? heights.topToEaves : undefined);
    const height = fromDrawing && fromDrawing >= 2000 && fromDrawing <= 6000 ? fromDrawing : DEFAULT_FLOOR_HEIGHT;
    const f = addFloor(b, { height, slabThickness: DEFAULT_SLAB });
    b = f.b;
    if (height === fromDrawing) found.push(`${n}階の高さ ${mm(height)}mm（立面図）`);
    // 立面図・断面図が 1 枚も無いときは、最後に 1 つにまとめて知らせる
    else if (hasElevation) ask(`${n}階の高さは立面図から読めなかったので ${mm(height)}mm にしています（「階の設定」で直せます）`);
    const r = byFloor.get(n);
    if (!r) { ask(`${n}階の平面図がありません（壁は空です）`, 'low'); continue; }
    // 同じ図面を複数の階に使うとき（2～4階平面図）は 1 回だけ読む
    const al = r === first ? { t: firstT, specs: refWalls, shifted: false } : aligned.has(r) ? aligned.get(r)! : aligned.set(r, r.grid && base ? alignedWalls(r.page, r.grid, base, refWalls, strip) : null).get(r)!;
    if (!al) { note(r, false, '1階の平面図と共通の通り芯（X1・Y1 など）が無く、位置を合わせられませんでした'); ask(`${n}階の壁は読み取れていません`, 'low'); continue; }
    const { t, specs } = al;
    if (al.shifted) ask(`${n}階平面図: ${SHIFT_NOTE}`);
    for (const w of specs) b = addWall(b, f.floorId, w.a, w.b, { thickness: w.thickness, kind: w.kind }).b;
    // 読み取った壁は、まちがって動かさないようロックする（直すときは壁を選んで 🔒 を外す）
    b = setWallsLocked(b, wallsOnFloor(b, f.floorId).map((w) => w.id), true);
    const op = addOpenings(b, f.floorId, specs);
    b = op.b;
    const walls = wallsOnFloor(b, f.floorId);
    const total = walls.reduce((s, w) => s + Math.hypot(b.corners[w.b].x - b.corners[w.a].x, b.corners[w.b].y - b.corners[w.a].y), 0);
    placements.push({ index: r.index, floorId: f.floorId, toWorld: t, scale: r.scale!.scale, scaleLabel: scaleText(r.scale!) });
    // 器具の候補（文字から）。凡例・表の文字を除くため、通り芯（無ければ壁）の範囲 + 3m だけを見る
    const gwF = r.grid ? gridWorld(r.grid, t) : null;
    const area = gwF ? { x0: Math.min(...gwF.xs.values()) - 3000, x1: Math.max(...gwF.xs.values()) + 3000, y0: Math.min(...gwF.ys.values()) - 3000, y1: Math.max(...gwF.ys.values()) + 3000 } : undefined;
    // 出入口（ドア）の位置も渡す（器具の候補の部屋の情報＝直し方を覚えるのに使う）
    const doorsOn = (id: string) => Object.values(b.openings).filter((o) => o.wallId === id && o.type === 'door').map((o) => o.offset);
    const lines = walls.map((w) => ({ a: b.corners[w.a], b: b.corners[w.b], thickness: w.thickness, doors: doorsOn(w.id) }));
    const texts = r.page.texts.map((x) => ({ x: toWorldX(t, x.x), y: toWorldY(t, x.y), s: x.s }));
    const cands = guessFixtures(texts, lines, area);
    // トイレの中の手洗器（文字が無く、カウンターの丸だけのもの）
    const near = (p: Vec2, type: FixtureType, mm: number) => cands.some((c) => c.type === type && Math.hypot(c.x - p.x, c.y - p.y) < mm);
    const drawn = r.page.segs.map((s) => ({ x1: toWorldX(t, s.x1), y1: toWorldY(t, s.y1), x2: toWorldX(t, s.x2), y2: toWorldY(t, s.y2), w: s.w }));
    // 「造作洗面」などの文字の近くに洗面器の絵があれば、その位置に（文字は横に書かれている）
    for (const c of cands) {
      const p = c.type === 'washbasin' && c.near ? readSink(drawn, c) : null;
      if (p) Object.assign(c, p, { rotation: facingWall(p, lines) });
    }
    for (const c of cands.filter((x) => x.type === 'toilet' && x.room)) {
      const p = readHandBasin(drawn, texts, c.room!.box);
      if (p && !near(p, 'handWash', 2000) && !near(p, 'washbasin', 1500)) cands.push({ type: 'handWash', ...p, rotation: facingWall(p, lines), source: `「${c.room!.name}」の中の丸い手洗い`, near: true });
    }
    // 立水栓（凡例の □○ と同じ形の記号）。1 階だけ
    if (n === floors[0]) for (const q of readFaucetSymbols(r.page)) {
      const p = { x: Math.round(toWorldX(t, q.x)), y: Math.round(toWorldY(t, q.y)) };
      if (area && (p.x < area.x0 || p.x > area.x1 || p.y < area.y0 || p.y > area.y1)) continue;
      if (!near(p, 'outdoorFaucet', 1000)) cands.push({ type: 'outdoorFaucet', ...p, rotation: 0, source: '「立水栓」の記号（凡例と同じ形）', near: true });
    }
    // 屋外の器具（立水栓・給湯器）は 1 階の図面から出たものだけ（上の階の図面にも同じ文字が写っていることがある）
    fixtures.push(...cands.filter((c) => n === floors[0] || (c.type !== 'outdoorFaucet' && c.type !== 'waterHeater')).map((c) => ({ ...c, floorId: f.floorId })));
    // 床下点検口（給水・給湯のヘッダーをその周りに置く）。1 階の図面だけ
    // パイプスペース（2 階の立て管をそこへ集める）も 1 階の図面から
    if (n === floors[0]) {
      hatches.push(...readHatches(texts, area));
      if (floors.length > 1) shafts.push(...readShafts(texts, area));
    }
    note(r, true, walls.length ? `壁 ${walls.length} 本（延べ ${(total / 1000).toFixed(1)}m）・開口部 ${op.count} か所` : '壁の線を見つけられませんでした');
    if (walls.length) found.push(`${n}階の壁 ${walls.length} 本・開口部 ${op.count} か所（${scaleText(r.scale!)}${r.grid ? '、通り芯で位置合わせ' : ''}）`);
    else ask(`${n}階の壁を読み取れませんでした。図面を下に敷いてあるので、なぞって描いてください`, 'low');
    if (r.scale!.nominal) ask(`${n}階平面図は ${scaleText(r.scale!)}された図面とみて、寸法の数字に合うよう長さを直しました。壁の長さを 1 か所確かめてください`);
    if (r.scale!.guessed) ask(`${n}階平面図の縮尺は${r.scale!.byDims ? '寸法線と寸法の数字' : '通り芯の間隔'}から 1/${r.scale!.scale} と推定しました。壁の長さを 1 か所確かめてください`);
    if (!r.grid) ask(`${n}階平面図に通り芯（X1・Y1…）の文字が無いため、他の図面との位置合わせはしていません`);
  }
  if (Object.keys(b.walls).length) {
    ask('読み取った壁は、まちがって動かさないようロックしています（位置を直すときは壁を選んで「🔒 位置をロック」を外します）', 'info');
    ask('外壁・内壁の区別は目安です。開口部は外壁なら窓・内壁ならドアとして標準の高さで入れています（玄関・掃き出し窓は選んで直してください）。斜めの壁・曲がった壁は読み取りません');
  }

  // 器具の候補の数（配置図を読んだあと、配置図で置いた物と重なる候補を除いて数え直す）
  const countLine = (list: PlacedCandidate[]) => {
    const count = new Map<string, number>();
    for (const c of list) { const l = c.label ?? FIXTURE_CATALOG[c.type].label; count.set(l, (count.get(l) ?? 0) + 1); }
    return `器具の候補 ${list.length} 個（${[...count].map(([k, n]) => (n > 1 ? `${k}×${n}` : k)).join('・')}）`;
  };
  const countAt = fixtures.length ? found.push(countLine(fixtures)) - 1 : -1;

  // 高さの基準と基礎
  const gl = heights.glToFl !== undefined && heights.glToFl <= 3000 ? heights.glToFl : undefined;
  if (gl !== undefined) found.push(`1階の床は GL+${mm(gl)}mm（立面図）`);
  const floor1 = b.floors[0].id;
  for (const r of reads.filter((x) => x.kind === 'foundation')) {
    if (!vector(r)) { note(r, false, '線のデータが入っていません'); continue; }
    const al = r.grid && base ? alignedWalls(r.page, r.grid, base, refWalls, FOOTING_STRIP) : null;
    if (!al) { note(r, false, '平面図と共通の通り芯が無く、位置を合わせられませんでした'); ask('基礎伏図は位置を合わせられなかったため、基礎は入っていません', 'low'); continue; }
    const { specs } = al;
    if (al.shifted) ask(`基礎伏図: ${SHIFT_NOTE}`);
    const z0 = -(gl ?? DEFAULT_GL_TO_FL);
    const top = heights.footingTop && heights.footingTop < (gl ?? DEFAULT_GL_TO_FL) ? heights.footingTop : Math.min(DEFAULT_FOOTING_TOP, (gl ?? DEFAULT_GL_TO_FL) - 50);
    let n = 0;
    for (const w of specs) {
      // 人通口（切れ目）は開けたままにする: 開口部の所で分ける
      const L = len(w), u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
      const at = (s: number): Vec2 => ({ x: w.a.x + u.x * s, y: w.a.y + u.y * s });
      let s0 = 0;
      for (const cut of [...w.openings.map((o) => [o.offset - o.width / 2, o.offset + o.width / 2]).sort((p, q) => p[0] - q[0]), [L, L]]) {
        if (cut[0] - s0 >= 100) { b = withMember(b, { kind: 'footing', floorId: floor1, a: at(s0), b: at(cut[0]), width: w.thickness, z0, z1: z0 + top }).b; n++; }
        s0 = cut[1];
      }
    }
    note(r, n > 0, n ? `基礎の立上り ${n} 本` : '立上りの線を見つけられませんでした');
    if (n) {
      found.push(`基礎の立上り ${n} 本（GL〜GL+${mm(top)}mm）`);
      if (gl === undefined) ask(`GL の高さが立面図から読めなかったので、1階の床を GL+${DEFAULT_GL_TO_FL}mm として基礎を置いています`);
      if (!heights.footingTop) ask(`基礎の高さは読めなかったので GL+${mm(top)}mm にしています`);
      // 床下の底: 区画の「基礎天端 −350」の印（スラブ天端は基礎天端のその分下）。床下の配管はこの上〜基礎天端の間を通る
      const off = readSlabOffset(r.page.texts);
      const raw = top + (off ?? -DEFAULT_SLAB_BELOW_FOOTING);
      const slabGL = Math.max(0, raw);
      b = { ...b, foundation: { slabTop: z0 + slabGL } };
      const minus = (v: number) => `−${-v}`;
      if (off !== undefined) found.push(`床下の底（基礎のスラブの上）は GL+${mm(slabGL)}mm（基礎伏図の「基礎天端 ${minus(off)}」）。1階の床まで ${mm(-(z0 + slabGL))}mm`);
      else ask(`床下の底（基礎のスラブの上）は読めなかったので GL+${mm(slabGL)}mm（基礎天端の ${DEFAULT_SLAB_BELOW_FOOTING}mm 下）にしています`);
      const kinds = [...new Set(slabMarks(r.page.texts))];
      if (kinds.length > 1) ask(`基礎伏図のスラブの高さの印が区画で違います（${kinds.map(minus).join('・')}）。いちばん多い ${minus(off!)} にしています。区画ごとの違い（玄関・浴室の下など）は入っていません`);
      if (raw < 0) ask(`床下の底が GL より下になる値だったので、GL+0 にしています（基礎の高さ・スラブの印を確かめてください）`);
    }
  }
  // 1 階の外壁が窓・出入口の所で切れて 1 周つながっていなければ、基礎の立上りに沿ってつなぐ（行き止まりの壁は内壁に）。
  // 外周がつながらないと建物の内外が分からず、床下の排水の本管・基礎を抜ける所・マスの深さを自動で決められない（2026-11-16）
  // 基礎伏図が無ければ、あとで配置図の家の外形に沿ってつなぐ（2026-11-29）
  /** つないだら true。guides: つなぎの目安の線、how: 知らせる文の「〜に沿って」 */
  const closeFloor1 = (guides: { a: Vec2; b: Vec2 }[], how: string, opts: { near?: number; maxLeg?: number; demoteOff?: boolean } = {}): boolean | null => {
    const ext = wallsOnFloor(b, floor1).filter((w) => w.kind === 'exterior');
    if (ext.length < 3) return null;
    const cl = closeOutline(ext.map((w) => ({ a: b.corners[w.a], b: b.corners[w.b] })), guides, opts);
    if (!cl) return false;
    if (!cl.add.length && !cl.demote.length) return true;
    const t = [...ext.map((w) => w.thickness)].sort((p, q) => p - q)[Math.floor(ext.length / 2)];
    for (const i of cl.demote) b = updateWall(b, ext[i].id, { kind: 'interior' });
    const before = new Set(Object.keys(b.walls));
    for (const g of cl.add) {
      // 同じ所に内壁（間仕切りの線・基礎の上の壁）があれば、それを外壁にする。無ければ外壁を足す
      const c1 = resolveCorner(b, floor1, g.a), c2 = resolveCorner(c1.b, floor1, g.b);
      const A = c2.b.corners[c1.cornerId], B = c2.b.corners[c2.cornerId];
      const on = (p: Vec2) => { const L = Math.hypot(B.x - A.x, B.y - A.y), tt = ((p.x - A.x) * (B.x - A.x) + (p.y - A.y) * (B.y - A.y)) / (L * L); return tt > -1e-6 && tt < 1 + 1e-6 && Math.abs((p.x - A.x) * (B.y - A.y) - (p.y - A.y) * (B.x - A.x)) / L < 5; };
      const lying = wallsOnFloor(c2.b, floor1).filter((w) => on(c2.b.corners[w.a]) && on(c2.b.corners[w.b]));
      if (lying.length) { b = c2.b; for (const w of lying) b = updateWall(b, w.id, { kind: 'exterior' }); b = setWallsLocked(b, lying.map((w) => w.id), true); }
      else b = addWall(b, floor1, g.a, g.b, { thickness: t, kind: 'exterior' }).b;
    }
    b = setWallsLocked(b, Object.keys(b.walls).filter((id) => !before.has(id)), true);
    if (cl.add.length) ask(`1 階の外壁が窓・出入口の所で切れていたので、${how} ${cl.add.length} か所つないで外周を 1 周にしました（床下の排水・基礎の貫通を決めるため）。外周の形を確かめてください`);
    if (cl.truncated) ask('外周のつなぎ方の組み合わせが多く、途中まで調べた形にしています。外周の形を確かめてください', 'low');
    if (cl.demote.length) ask(`外周から外れる短い外壁 ${cl.demote.length} 本（出窓の出っぱり・内側の壁など）は内壁にしました`, 'info');
    return true;
  };
  const footings = membersOf(b).filter((m) => m.kind === 'footing' && m.floorId === floor1).map((m) => ({ a: m.a, b: m.b }));
  let closed = closeFloor1(footings, footings.length ? '基礎の立上りに沿って' : '同じ線上で');
  /** 図面（紙の座標 pt）を図面座標に直して、1 階の外壁を囲む敷地境界・道路を読む */
  const boundaryFrom = (pg: VectorPage, tw: ToWorld) => {
    const ext = wallsOnFloor(b, floor1).filter((w) => w.kind === 'exterior').map((w) => ({ a: b.corners[w.a], b: b.corners[w.b] }));
    const X = (x: number) => toWorldX(tw, x), Y = (y: number) => toWorldY(tw, y);
    return readBoundary(pg.segs.map((g) => ({ x1: X(g.x1), y1: Y(g.y1), x2: X(g.x2), y2: Y(g.y2) })), pg.texts.map((x) => ({ x: X(x.x), y: Y(x.y), s: x.s })), ext);
  };
  // 配置図: 家の外形（1 階の外壁）で位置を合わせ、ます・メーター・敷地の高さを読む
  let site: SiteResult | undefined;
  /** 合わせた配置図の、家のまわりの縦横の線（外周をつなぐ目安） */
  const siteLines: { a: Vec2; b: Vec2 }[] = [];
  for (const r of reads.filter((x) => x.kind === 'site')) {
    if (!vector(r)) { note(r, false, '線のデータが入っていません'); continue; }
    const ref = wallsOnFloor(b, floor1).filter((w) => w.kind === 'exterior').map((w) => ({ a: b.corners[w.a], b: b.corners[w.b], t: w.thickness }));
    const scale = r.scale?.scale ?? 100;
    // 外壁で合わなければ（外壁の読み取りが途切れている・窓の記号の枠が混ざる）、1 階平面図にも描かれた家の外形・敷地境界などの長い線で合わせる
    const k = PT_TO_MM * scale;
    const cs = wallsOnFloor(b, floor1).flatMap((w) => [b.corners[w.a], b.corners[w.b]]);
    const around = cs.length ? { x0: Math.min(...cs.map((c) => c.x)) - SITE_LINE_MARGIN, x1: Math.max(...cs.map((c) => c.x)) + SITE_LINE_MARGIN, y0: Math.min(...cs.map((c) => c.y)) - SITE_LINE_MARGIN, y1: Math.max(...cs.map((c) => c.y)) + SITE_LINE_MARGIN } : undefined;
    const o = orientSite(r.page, k, ref, readNorth(first.page)?.deg, () => alignSiteByLines(r.page, k, first.page, firstT, { ...(base ? { grid: { xs: [...base.xs.values()], ys: [...base.ys.values()] } } : {}), ...(around ? { area: around } : {}) }));
    const { turn, t } = o;
    /** 回して合わせたときは、回した紙の上での位置（線・文字は元の紙で読み、位置だけ回す。文字の並び・凡例の行は元の紙のまま） */
    const page = turn ? rotatePage(r.page, turn) : r.page;
    const turned = (p: Vec2): Vec2 => (turn ? rotatePoint(r.page, turn, p) : p);
    const how = o.byWalls ? `${turn ? `配置図を ${turn}° 回して` : ''}家の外形で位置を合わせました` : '敷地境界などの線で位置を合わせました';
    if (!t) {
      note(r, false, '家の外形と重ならず、位置を合わせられませんでした');
      ask(o.unsure
        ? '配置図の家が平面図と違う向きに描かれていて、家の形が上下・左右対称のため向きを決められず、位置を合わせられませんでした（ます・メーター・敷地の高さは入っていません）。平面図にも真北の矢印があれば向きをそろえて合わせられます。配置図を平面図と同じ向きにして読み込み直すこともできます'
        : '配置図は家の外形と重ならず、位置を合わせられませんでした（ます・メーター・敷地の高さは入っていません）', 'low');
      continue;
    }
    if (o.flipped) ask('配置図の真北の矢印が平面図と逆向きだったので、配置図を 180° 回して合わせました（家の形が上下・左右対称のため）。ます・メーターの位置を確かめてください');
    const sr0 = readSite(r.page);
    const sr = turn ? { ...sr0, items: sr0.items.map((i) => ({ ...i, p: turned(i.p) })), levels: sr0.levels.map((l) => ({ ...l, p: turned(l.p) })), ...(sr0.sewerOut ? { sewerOut: turned(sr0.sewerOut) } : {}), ...(sr0.road ? { road: { ...sr0.road, p: turned(sr0.road.p) } } : {}), ...(sr0.north !== undefined ? { north: (sr0.north + turn) % 360 } : {}) } : sr0;
    const at = (p: Vec2) => ({ x: Math.round(toWorldX(t, p.x)), y: Math.round(toWorldY(t, p.y)) });
    // 外周をつなぐ目安: 家のまわり（1 階の壁の範囲 + 500mm）の縦横の線。
    // 家の外形は壁芯の破線で描かれることが多いので、短い断片も拾って破線をつないでから使う（2026-11-29 実物）
    if (around && !siteLines.length) {
      const m = SITE_LINE_MARGIN - 500;
      const raw: { a: Vec2; b: Vec2 }[] = [];
      for (const g of page.segs) {
        const a = { x: toWorldX(t, g.x1), y: toWorldY(t, g.y1) }, c = { x: toWorldX(t, g.x2), y: toWorldY(t, g.y2) };
        if (Math.hypot(c.x - a.x, c.y - a.y) < 50 || (Math.abs(a.x - c.x) > 1 && Math.abs(a.y - c.y) > 1)) continue;
        if ([a, c].every((p) => p.x >= around.x0 + m && p.x <= around.x1 - m && p.y >= around.y0 + m && p.y <= around.y1 - m)) raw.push({ a, b: c });
      }
      siteLines.push(...mergeGuides(raw));
    }
    // 1 階の床より高い高さは、隣地・擁壁の高さとみて使わない（家のすぐ横の地面が床より高いことはまず無い）
    const floorGL = gl ?? DEFAULT_GL_TO_FL;
    const levels = sr.levels.filter((l) => l.gl < floorGL).map((l) => ({ ...at(l.p), gl: l.gl }));
    const dropped = [...new Set(sr.levels.filter((l) => l.gl >= floorGL).map((l) => l.gl))];
    // 配置図が 2 枚あるとき（配置図＋平均GL算定図など）は上書きせず合わせる: items・levels は連結、bm・sewerOut・road は先に読めた値を使う
    const read1: SiteResult = { items: sr.items.map((i) => ({ type: i.type, ...at(i.p) })), levels, ...(sr.bm !== undefined ? { bm: sr.bm } : {}), ...(sr.sewerOut ? { sewerOut: at(sr.sewerOut) } : {}), ...(sr.road ? { road: { ...at(sr.road.p), ...(sr.road.width ? { width: sr.road.width } : {}) } } : {}), ...(sr.north !== undefined ? { north: sr.north } : {}) };
    // 真北は先に読めた配置図のものを使う（2 枚目で同じ知らせを重ねない）
    const northNew = sr.north !== undefined && site?.north === undefined;
    const dup = (i: SiteResult['items'][number]) => site!.items.some((e) => e.type === i.type && Math.hypot(e.x - i.x, e.y - i.y) < 800);
    site = site ? { items: [...site.items, ...read1.items.filter((i) => !dup(i))], levels: [...site.levels, ...read1.levels], ...(site.bm !== undefined ? { bm: site.bm } : read1.bm !== undefined ? { bm: read1.bm } : {}), ...(site.sewerOut ? { sewerOut: site.sewerOut } : read1.sewerOut ? { sewerOut: read1.sewerOut } : {}), ...(site.road ? { road: site.road } : read1.road ? { road: read1.road } : {}), ...(site.boundary ? { boundary: site.boundary } : {}), ...(site.north !== undefined ? { north: site.north } : read1.north !== undefined ? { north: read1.north } : {}) } : read1;
    placements.push({ index: r.index, floorId: floor1, toWorld: t, scale, ...(r.scale ? { scaleLabel: scaleText(r.scale) } : {}), site: true, ...(turn ? { turn } : {}) });
    // 敷地境界・道路（先に読めた配置図のものを使う）
    if (!site.boundary) {
      const bd = boundaryFrom(page, t);
      if (bd) site = { ...site, boundary: bd };
      else ask('配置図から敷地境界を読み取れませんでした。「建物 ▸ 敷地」で描けます（建物のまわりの四角から始めて点を動かす・指でなぞる）', 'low');
    }
    const n = (type: SiteItem['type']) => site!.items.filter((x) => x.type === type).length;
    const parts = ([['publicSewage', '汚水公共ます'], ['manholeSewage', '汚水ます'], ['manholeRain', '雨水ます'], ['outdoorFaucet', '立水栓'], ['waterMeter', '水道メーター']] as const).filter(([k]) => n(k)).map(([k, l]) => `${l} ${n(k)}`);
    const gls = levels.map((l) => l.gl);
    const sgl = (v: number) => `GL${v === 0 ? '±0' : v > 0 ? `+${v}` : `−${-v}`}`;
    note(r, true, parts.length ? parts.join('・') : how);
    found.push(`配置図: ${parts.join('・') || 'ますの記号なし'}${levels.length ? `、敷地の高さ ${levels.length} か所（${sgl(Math.min(...gls))}〜${sgl(Math.max(...gls))}）` : ''}（${how}）`);
    if (northNew) found.push(`配置図: 真北の矢印から方位を読みました（${sr.north === 0 ? '紙の真上（0°）' : `紙の上から時計回りに約 ${sr.north}°`}）。申請の平面図に方位記号を描きます（「建物 ▸ 敷地」で方位をもう入れてあれば、そちらを使います）。「建物 ▸ 敷地」で確かめられます`);
    if (sr.bm !== undefined) {
      const used = sr.levels.filter((l) => l.kbm && l.gl < floorGL).length;
      found.push(`配置図: BM は ${sr.bm === 0 ? 'GL±0（設計 GL と同じ高さ）' : `GL${sr.bm > 0 ? '−' : '+'}${mm(Math.abs(sr.bm))}（図面の高さの基準。設計 GL より ${mm(Math.abs(sr.bm))}mm ${sr.bm > 0 ? '低い' : '高い'}）`}${used ? `。BM 基準で書かれた敷地の高さ ${used} か所を設計 GL 基準に直して使います` : ''}`);
    }
    if (sr.kbmUnused) ask(`配置図の BM 基準の高さ（「KBM+300」など）${sr.kbmUnused} か所は、設計 GL との関係（「設計GL:KBM+150」など）が見つからないので使っていません`, 'low');
    // 建物と道路の関係: 「前面道路」の文字が家（1 階の壁の範囲の中心）から見てどちらにあるか（図面の向きで）
    if (site.road && cs.length) {
      const dx = site.road.x - (Math.min(...cs.map((c) => c.x)) + Math.max(...cs.map((c) => c.x))) / 2, dy = site.road.y - (Math.min(...cs.map((c) => c.y)) + Math.max(...cs.map((c) => c.y))) / 2;
      const side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? '右' : '左') : dy > 0 ? '上' : '下';
      found.push(`配置図: 前面道路${site.road.width ? `（幅員 ${(site.road.width / 1000).toFixed(1)}m）` : ''}は家の${side}側（図面の向き）`);
    }
    if (!sr.legend && sr.items.length) ask('配置図に凡例が無いので、ます・メーターは図面の文字（「汚」「量水器」）から置きました。位置を確かめてください');
    else if (!sr.legend) ask('配置図に凡例（汚水桝・雨水桝の記号）が見つからなかったので、ますは読んでいません', 'low');
    if (!n('publicSewage')) ask(`配置図に汚水公共ますの記号はありませんでした${sr.sewerOut ? '（「下水引込へ」の向きにあるはずです。その近くの汚水ますを下流端にしてつなぎます）' : ''}。公共ますは「器具」から置いてください`, 'low');
    if (dropped.length) ask(`配置図の ${dropped.sort((p, q) => p - q).map(sgl).join('・')} は 1 階の床より高いので、隣地・擁壁の高さとみて敷地の高さに使っていません`);
  }
  // まだ外周がつながっていなければ、合わせた配置図の家の外形（縦横の線）に沿ってつなぐ
  if (closed === false && siteLines.length) closed = closeFloor1(siteLines, '配置図の家の外形に沿って', { near: SITE_OUTLINE_NEAR, maxLeg: SITE_OUTLINE_LEG, demoteOff: true });
  if (closed === false) ask('1 階の外壁が 1 周つながっていません（窓・出入口の所で切れています）。外壁をつなぐと、床下の排水を本管にまとめて外へ出せます', 'low');
  // 配置図が無いとき: 1 階の平面図（申請図など）に書かれた「量水器」「公共桝」「NO.1小口径桝」の文字の位置に置く（建物の周り SITE_LABEL_MARGIN まで）
  if (!site && Object.keys(b.walls).length) {
    const cs = wallsOnFloor(b, floor1).flatMap((w) => [b.corners[w.a], b.corners[w.b]]);
    const M = SITE_LABEL_MARGIN;
    const box = { x0: Math.min(...cs.map((c) => c.x)) - M, x1: Math.max(...cs.map((c) => c.x)) + M, y0: Math.min(...cs.map((c) => c.y)) - M, y1: Math.max(...cs.map((c) => c.y)) + M };
    // 同じ階の別の平面図（給水平面図と排水平面図のように同じ下図の申請図）も、紙の上の壁が 1 階の壁と重なれば同じ位置として文字を使う
    const refLen = refWalls.reduce((sum, w) => sum + len(w), 0);
    // 壁を読むのは重いので、配置図の物の文字があるときだけ
    const hasLabel = (r: Read) => siteLabelItems(r.page.texts.map((x) => ({ x: 0, y: 0, s: x.s })), { x0: -1, x1: 1, y0: -1, y1: 1 }).length > 0;
    const same = plans.filter((r) => r !== first && r.floor === floors[0] && vector(r) && !r.grid && !r.page.truncated && r.page.widthPt === first.page.widthPt && r.page.heightPt === first.page.heightPt
      && hasLabel(r) && overlapLength(readWalls(r.page, firstT, null, strip), refWalls) >= refLen * 0.5);
    const texts = [first, ...same].flatMap((r) => r.page.texts.map((x) => ({ x: toWorldX(firstT, x.x), y: toWorldY(firstT, x.y), s: x.s })));
    const items = siteLabelItems(texts, box).map((i) => ({ ...i, x: Math.round(i.x), y: Math.round(i.y) }));
    if (items.length) {
      site = { items, levels: [] };
      const c = (t: string) => items.filter((i) => i.type === t).length;
      found.push(`平面図の文字から: ${[['waterMeter', '水道メーター'], ['publicSewage', '汚水公共ます'], ['manholeSewage', '汚水ます']].filter(([k]) => c(k)).map(([k, l]) => `${l} ${c(k)}`).join('・')}`);
      ask(`水道メーター・公共ます・ますは、平面図${same.length ? `（${[first, ...same].map((r) => r.name).join('・')}）` : ''}の文字の位置に置きました（記号の位置と少しずれます。動かして合わせてください）`);
    }
  }
  // 配置図から読めなければ、敷地の描かれた 1 階平面図（「隣地境界線」などの文字がある）から敷地境界・道路を読む
  if (!site?.boundary && first.page.texts.some((x) => /境界/.test(x.s.normalize('NFKC')))) {
    const bd = boundaryFrom(first.page, firstT);
    // 平面図は寸法の枠・通り芯などの線が多いので、境界の文字の付いた辺が 2 辺以上あるときだけ使う
    if (bd && bd.labeledEdges >= 2) site = { ...(site ?? { items: [], levels: [] }), boundary: bd };
  }
  if (site?.boundary) {
    const bd = site.boundary;
    const a = Math.round(Math.abs(bd.pts.reduce((s, p, i) => { const q = bd.pts[(i + 1) % bd.pts.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2) / 1e4) / 100;
    const rw = (w?: number) => (w ? `幅員 ${(w / 1000).toFixed(2)}m` : '幅員は不明');
    found.push(`敷地境界 ${bd.pts.length} 辺（約 ${a}㎡）${bd.roads.length ? `・道路に面する辺 ${bd.roads.length}（${bd.roads.map((x) => [rw(x.width), x.kind, x.name].filter(Boolean).join('・')).join('／')}）` : ''}`);
    if (bd.byText) ask('敷地境界・道路は図面の線から読みました。図面と合っているか確かめてください（「建物 ▸ 敷地」で点を動かす・道路の辺や幅員を直せます）', 'info');
    else ask('配置図に「隣地境界線」などの文字が無いので、敷地境界は家を囲む線から読みました。図面の敷地境界と合っているか必ず確かめてください（「建物 ▸ 敷地」で直せます）');
    if (bd.areaRead && Math.abs(a - bd.areaRead) / bd.areaRead > 0.05) ask(`図面の敷地面積（${bd.areaRead}㎡）と、読んだ敷地境界の面積（約 ${a}㎡）が合いません。境界の点を確かめてください`, 'low');
    if (!bd.roads.length) ask('道路に面する辺が分かりませんでした。「建物 ▸ 敷地」で道路の辺を選んでください', 'low');
    else if (bd.roads.some((x) => !x.width && !x.widthGuess)) ask('道路の幅員が読めませんでした。「建物 ▸ 敷地」で道路の辺を選んで幅員を入れてください', 'low');
    if (bd.widthFromLines) ask(`道路の幅員の数字が読めなかったので、図面の線の間隔から目安（${bd.roads.filter((x) => x.widthGuess).map((x) => `${(x.widthGuess! / 1000).toFixed(2)}m`).join('・')}）だけ測りました。図面には書いていません。「建物 ▸ 敷地」で道路の辺を選んで確かめてください`);
  }
  if (!reads.some((r) => r.kind === 'foundation')) ask('基礎伏図が無いので、基礎は入っていません', 'low');
  if (!hasElevation) ask(`立面図が無いので、高さは標準値です（${b.floors.map((_, i) => `${i + 1}階`).join('・')}${b.floors.length > 1 ? 'とも' : ''} ${mm(DEFAULT_FLOOR_HEIGHT)}mm。「階の設定」で直せます）`);
  // 基礎を置いたときは、同じことを基礎の所で書いている
  if (gl === undefined && !membersOf(b).length) ask(`GL の高さが図面から読めなかったので、1階の床を GL+${DEFAULT_GL_TO_FL}mm と仮定しています（「申請図面」の「設計GL」で直せます）`);
  for (const r of reads) if (r.page.truncated) ask(`${r.name} は線が多すぎて途中までしか読んでいません。壁が欠けていないか確かめてください`, 'low');
  for (const r of reads) {
    if (sheets[r.index].note) continue;
    if (r.kind === 'detail') note(r, false, '展開図は読み取りません（器具の高さは標準値です）');
    else if (r.kind === 'other') note(r, false, '図面リスト・仕様書・法規などは読み取りません');
    else if (r.kind === 'unknown') note(r, false, '図面の種類が分かりませんでした（図面名の文字が読めない PDF）');
  }
  const kept = dropSiteDuplicates(fixtures, site);
  if (countAt >= 0) {
    if (kept.length) found[countAt] = countLine(kept);
    else found.splice(countAt, 1);
  }
  if (hatches.length) found.push(`床下点検口 ${hatches.length} か所（給水・給湯のヘッダーをその周りに置きます。メモ「床下点検口」を動かすと置く場所が変わります）`);
  if (shafts.length) found.push(`パイプスペース（PS）${shafts.length} か所（2 階から下りる管をそこへ集めます。メモ「パイプスペース」を動かすと通す場所が変わります）`);
  return { building: b, designGL: gl === undefined ? undefined : -gl, plans: placements, fixtures: kept, report: { sheets, found, check, levels }, ...(site ? { site } : {}), ...(hatches.length ? { hatches } : {}), ...(shafts.length ? { shafts } : {}) };
}
