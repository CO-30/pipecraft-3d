/**
 * 給水装置 平面図（申請用、A3 横）。南部水道企業団（南風原町）で受理された実物（2026-11-16 入手の給水平面図）の書き方に合わせる:
 * - 各階の平面（壁・器具）を並べ（上の階を左）、給水＝実線・給湯＝一点鎖線（同じ色。白黒で刷っても見分けられる）で重ねる
 * - 管の文字は「HI20×4.3」（管種口径×長さ m）、ポリブテン（PB）は「PB13」「4.1」の 2 段（長い管は管に沿って「PB13×6.9」の 1 行）。曲がりは 1 本にまとめる
 * - ヘッダーは「給水ヘッダー7P」「給湯ヘッダー3P」、メーターは「量水器20mm」を枠で囲んで図の上に書く
 * - 敷地境界・道路・GL は排水平面図と同じ（planSite.ts）。凡例の箱と「※単位はmm 管長はm」、表題欄
 * 取出し（配水管・分水栓・引込・量水器の箱）は、量水器・境界・道路の幅員が揃ったときだけ書く（waterIntake.ts。無いものを作って書かない）。
 */
import type { Doc } from '../model/doc';
import type { Floor } from '../model/building';
import { floorArtOf } from '../model/floorArt';
import { FIXTURE_CATALOG, fixtureCorners, isHeader, isManhole, type Fixture } from '../model/fixtures';
import { meterNoteLines, waterOf, type MunicipalityProfile } from '../model/municipality';
import { resolveIntake, serviceLenText, type Intake } from '../model/waterIntake';
import { resolveTapLocate } from '../model/tapLocate';
import { nodeFloor, waterRisers, type WaterRiser } from '../model/waterRisers';
import type { PipeNode, Segment } from '../model/network';
import { planLength } from '../model/slope';
import { drawingMaterial, isPB } from '../model/materials';
import { groupRuns } from '../model/drainRuns';
import { dateJa } from './report';
import { SCALES } from './drawingPdf';
import { alongLine, around, at as at0, LabelPlacer, textWidth, type LabelLine } from './labelLayout';
import { drawMeterBox, drawSaddle, elbowLabel, meterBoxRect } from './intakeSymbols';
import { drawFloorArt, fixtureDrawn, wallDrawn } from './floorArtDraw';
import { fitColumn, type FloorArrange } from './planFloors';
import { cutAt, drawFloorFlag, drawGate, drawHeaderBar, drawHotLine, drawMixer, drawRise, drawTap, fillet, fixtureShape, flagCands, INK, MARK_W, PIPE_W, SHAPE_W, WALL_W, wallOutline, type P } from './waterSymbols';
import { drawGroundMarks, drawNorthArrow, drawSiteLines, drawSiteSolid, NORTH_REACH, SITE, sitePoints, siteShapes } from './planSite';
import { chainLine, drawFrame, drawTitleBlock, GRAY, PAPER_MM, titleWidth, WARN, type Sheet } from './sheet';
import type { SheetMeta } from './profileSheet';

export type WaterPlanMeta = SheetMeta & {
  /** 管の長さ(mm)。竣工図では実測長（無ければ図面の 3D の長さ） */
  lengthOf?: (segId: string) => number;
  title?: string;
  /** 建物の中の描き方。walls（既定）: 壁と器具の外形も描く（受理された実物）。blank: 外壁の線と器具の名前・口だけ */
  inside?: 'blank' | 'walls' | 'drawing';
  /** 各階の並べ方。column: 2 階を 1 階のすぐ下に（受理された実物）、row: 上の階を左に。
   * 省略＝自動: 縦に並べ、縮尺が COLUMN_MAX より小さくなるときだけ、大きく描ける方にする */
  floors?: FloorArrange;
};

const FIX = '#6b7280';
/** 自動のとき、縦に並べたままにする縮尺の限り（これより小さくなるなら、横に並べて大きく描けるか比べる） */
const COLUMN_MAX = 150;
/** 器具の止水栓とみなす、口からの長さ(mm) */
const FIXTURE_VALVE = 400;
const isSupply = (s: string) => s === 'water' || s === 'hotWater';
/** 給水・給湯の口がある器具だけ描く */
const hasSupplyPort = (t: Fixture['type']) => !isManhole(t) && FIXTURE_CATALOG[t].ports.some((p) => isSupply(p.system));
/** 管の階: 横の管・縦の管とも下の端の階（縦の管はつながる階すべてに点を描く） */
const onFloor = (b: Doc['building'], f: Floor, n: PipeNode) => !b.floors.length || nodeFloor(b.floors, n).id === f.id; // 階が無い工事は全部を 1 枚に
type Box = { minX: number; minY: number; maxX: number; maxY: number };

/** 1 つの旗にまとめる立て管どうしの離れ(mm)。パイプスペースを通る管は 1 つの旗（受理図: PS ごとに「2階／PB13」を 1 つ） */
const RISER_GROUP = 500;
type RiserGroup = WaterRiser & { /** まとめた立て管の位置 */ at: { x: number; y: number }[] };
function groupRisers(list: WaterRiser[]): RiserGroup[] {
  const out: RiserGroup[] = [];
  for (const r of list) {
    const o = out.find((o) => o.bottom.id === r.bottom.id && o.top.id === r.top.id && o.spec === r.spec && !o.existing === !r.existing && Math.hypot(o.x - r.x, o.y - r.y) <= RISER_GROUP);
    if (o) o.at.push({ x: r.x, y: r.y }); else out.push({ ...r, at: [{ x: r.x, y: r.y }] });
  }
  return out;
}

/** 図に描く横の管 1 本: 曲がり・器具に付いた止水栓を通してつないだ折れ線 */
type Chain = { ids: string[]; nodes: string[]; hot: boolean; existing: boolean; pb: boolean };
function chainsOf(net: Doc['network'], segs: Segment[]): Chain[] {
  const flat = segs.filter((s) => planLength(net, s) >= 1);
  const at = new Map<string, Segment[]>();
  for (const s of segs) for (const n of [s.a, s.b]) at.set(n, [...(at.get(n) ?? []), s]);
  const next = (n: string, s: Segment): Segment | undefined => {
    const l = at.get(n)!;
    if (l.length !== 2 || net.nodes[n].fixtureId) return undefined;
    const o = l[0] === s ? l[1] : l[0];
    return o.system === s.system && !o.existing === !s.existing && isPB(o.material) === isPB(s.material) && planLength(net, o) >= 1 ? o : undefined;
  };
  const used = new Set<string>(), out: Chain[] = [];
  for (const s0 of flat) {
    if (used.has(s0.id)) continue;
    used.add(s0.id);
    const ids = [s0.id], nodes = [s0.a, s0.b];
    for (const end of [1, 0]) {
      let s = s0, n = end ? s0.b : s0.a;
      for (let o = next(n, s); o && !used.has(o.id); o = next(n, s)) {
        used.add(o.id);
        n = o.a === n ? o.b : o.a; s = o;
        if (end) { ids.push(o.id); nodes.push(n); } else { ids.unshift(o.id); nodes.unshift(n); }
      }
    }
    out.push({ ids, nodes, hot: s0.system === 'hotWater', existing: !!s0.existing, pb: isPB(s0.material) });
  }
  return out;
}

/** 給水平面図に書く器具の名前: 手で付けた名前（建築図の呼び方）、無ければ実物の申請図面の呼び方（流し台・散水栓・洗面器・UB など） */
const SHEET_NAME: Partial<Record<Fixture['type'], string>> = { kitchen: '流し台', outdoorFaucet: '散水栓', washbasin: '洗面器', bathtub: 'UB', faucet: '水栓', mixFaucet: '混合水栓' };
export const waterSheetName = (f: Fixture) => f.params?.label?.trim() || SHEET_NAME[f.type] || FIXTURE_CATALOG[f.type].label;

/** 図の上の枠に書く行: ヘッダー（つないだ出口の数）と量水器の口径 */
export function waterCallouts(doc: Doc): string[] {
  const net = doc.network;
  const connected = (nodeId: string) => Object.values(net.segments).some((s) => s.a === nodeId || s.b === nodeId);
  const out: string[] = [];
  const fx = Object.values(doc.fixtures);
  for (const type of ['waterHeader', 'hotWaterHeader'] as const) {
    for (const f of fx.filter((x) => x.type === type)) {
      const n = Object.values(net.nodes).filter((m) => m.fixtureId === f.id && m.portId?.startsWith('out') && connected(m.id)).length;
      if (n > 0) out.push(`${FIXTURE_CATALOG[type].label}${n}P`);
    }
  }
  for (const f of fx.filter((x) => x.type === 'waterMeter')) {
    const ids = new Set(Object.values(net.nodes).filter((m) => m.fixtureId === f.id).map((m) => m.id));
    const ds = Object.values(net.segments).filter((s) => isSupply(s.system) && (ids.has(s.a) || ids.has(s.b))).map((s) => s.diameter);
    if (ds.length) out.push(`量水器${Math.max(...ds)}mm`);
  }
  return out;
}

/** 図に何も無ければ undefined（給水・給湯の配管が無い） */
export function renderWaterPlanSheet(doc: Doc, profile: MunicipalityProfile, meta: WaterPlanMeta): Sheet | undefined {
  const b = doc.building, net = doc.network;
  const segs = Object.values(net.segments).filter((s) => isSupply(s.system) && net.nodes[s.a] && net.nodes[s.b]);
  if (!segs.length) return undefined;
  const [W, H] = PAPER_MM.A3;
  const sheet: Sheet = { width: W, height: H, ops: [] };
  drawFrame(sheet);
  const colors = profile.colors;
  const floors = b.floors.length ? b.floors : [{ id: '_', name: '1階', elevation: 0, height: 3000 } as Floor];
  const title = meta.title ?? '給水平面図';
  /** 凡例の行（図に出ているものだけ） */
  const legendRows = () => {
    const rows: { label: string; draw: (x1: number, x2: number, y: number) => void }[] = [];
    if (segs.some((s) => s.system === 'water')) rows.push({ label: '給水', draw: (x1, x2, y) => { sheet.ops.push({ t: 'line', x1, y1: y, x2, y2: y, color: colors.newWork, w: PIPE_W }); } });
    if (segs.some((s) => s.system === 'hotWater')) rows.push({ label: '給湯', draw: (x1, x2, y) => drawHotLine(sheet, [{ x: x1, y }, { x: x2, y }], [[0, x2 - x1]], colors.newWork) });
    if (segs.some((s) => s.existing)) rows.push({ label: '既設', draw: (x1, x2, y) => { sheet.ops.push({ t: 'line', x1, y1: y, x2, y2: y, color: colors.existing, w: PIPE_W }); } });
    if (intake) rows.push({ label: waterOf(profile).publicPipeLabel, draw: (x1, x2, y) => { if (nanbu) chainLine(sheet, x1, y, x2, y, { w: 0.35 }); else sheet.ops.push({ t: 'line', x1, y1: y, x2, y2: y, w: 0.5 }); } });
    if (gates.length) rows.push({ label: 'バルブ（GV）', draw: (x1, x2, y) => drawGate(sheet, { x: (x1 + x2) / 2, y }, { x: 1, y: 0 }, colors.newWork) });
    if (risers.length) rows.push({ label: '他の階への立て管', draw: (x1, x2, y) => drawFloorFlag(sheet, { x: (x1 + x2) / 2 + 1, y: y - 1.4 }, { x: 0, y: -1 }, colors.newWork) });
    return rows;
  };
  /** 図に描くバルブ: 器具・給湯器・量水器の口のすぐ先（FIXTURE_VALVE まで）の止水栓は器具に含めて描かない（受理された実物）。ヘッダーの手前・管の途中のものは描く */
  const besideFixture = (n: PipeNode) => segs.some((s) => {
    if (s.a !== n.id && s.b !== n.id) return false;
    const o = net.nodes[s.a === n.id ? s.b : s.a], f = o.fixtureId ? doc.fixtures[o.fixtureId] : undefined;
    return !!f && !isHeader(f.type) && Math.hypot(o.pos.x - n.pos.x, o.pos.y - n.pos.y, o.pos.z - n.pos.z) <= FIXTURE_VALVE;
  });
  const gates = Object.values(net.nodes).filter((n) => n.kind === 'valve' && segs.some((s) => s.a === n.id || s.b === n.id) && !besideFixture(n));

  /** segs: この階に描く管（縦管はつながる階すべてに点を描く）。own: この階で長さを数える管（下の端がある階だけ。階をまたぐ縦管を 2 回数えない） */
  type FloorPlan = { f: Floor; box: Box; segs: Segment[]; own: Segment[]; /** 壁・管・敷地と道路の線（枠と重ならないかを調べる） */ shapes: P[][] };
  // 他の階への立て管（旗記号）。通る階の平面の範囲に入れる（端の無い間の階でも旗が平面の外に出ない）
  const risers = groupRisers(waterRisers(doc));
  const plans: FloorPlan[] = [];
  const inside = meta.inside ?? doc.site?.waterPlanInside ?? 'drawing', blank = inside === 'blank';
  /** 取り込んだ図面の、建物の中の線 */
  const artOf = (floorId: string) => (inside === 'drawing' ? floorArtOf(doc.underlays, floorId) : undefined);
  const lower = (s: Segment) => (net.nodes[s.a].pos.z <= net.nodes[s.b].pos.z ? net.nodes[s.a] : net.nodes[s.b]);
  for (const f of floors) {
    const pts: { x: number; y: number }[] = [];
    const own = segs.filter((s) => onFloor(b, f, lower(s)));
    const fs = segs.filter((s) => own.includes(s) || (planLength(net, s) < 1 && (onFloor(b, f, net.nodes[s.a]) || onFloor(b, f, net.nodes[s.b]))));
    const first = f.id === floors[0].id;
    // 上の階は、給水・給湯があるときだけ描く
    if (!first && !fs.length) continue;
    for (const w of Object.values(b.walls)) if (w.floorId === f.id) pts.push(b.corners[w.a], b.corners[w.b]);
    for (const x of Object.values(doc.fixtures)) if (x.floorId === f.id && hasSupplyPort(x.type)) pts.push(...fixtureCorners(x));
    for (const s of fs) pts.push(net.nodes[s.a].pos, net.nodes[s.b].pos);
    for (const r of risers) if (r.floors.some((g) => g.id === f.id)) pts.push({ x: r.x, y: r.y });
    if (first) { for (const g of doc.site?.groundPoints ?? []) pts.push(g); pts.push(...sitePoints(doc)); }
    if (!pts.length) continue;
    let drawnBox: P[] | undefined;
    const art = artOf(f.id), reach = art ? [...art.thin, ...art.bold].flat() : [];
    if (reach.length) {
      let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const q of reach) { x1 = Math.min(x1, q.x); y1 = Math.min(y1, q.y); x2 = Math.max(x2, q.x); y2 = Math.max(y2, q.y); }
      drawnBox = [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }, { x: x1, y: y1 }];
      pts.push(...drawnBox);
    }
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    plans.push({ f, box: { minX: Math.min(...xs) - 1200, minY: Math.min(...ys) - 500, maxX: Math.max(...xs) + 1200, maxY: Math.max(...ys) + 500 }, segs: fs, own, shapes: [
      ...Object.values(b.walls).filter((w) => w.floorId === f.id).map((w) => [b.corners[w.a], b.corners[w.b]]),
      ...fs.map((s) => [net.nodes[s.a].pos, net.nodes[s.b].pos]),
      ...(first ? siteShapes(doc) : []),
      ...(drawnBox ? [drawnBox] : []),
    ] });
  }
  if (!plans.length) return undefined;
  // 2026-12-22 ユーザー: 2 階は 1 階のすぐ下に（道路から入った給水が各階の器具へつながる様子を見る）

  // 取出し（配水管・サドル分水栓・引込）: 量水器・境界・道路の幅員が揃うときだけ（作り物を書かない）
  const intakeR = resolveIntake(doc, profile);
  const intake: Intake | undefined = 'reason' in intakeR ? undefined : intakeR;
  /** 南部水道企業団の書き方（受理された実物。2026-12-24 ユーザーが丸を付けた 5 か所） */
  const nanbu = profile.water?.intakeStyle === 'nanbu';
  // メーター部材の注記枠（自治体の文言。実物どおり 1 行ずつ罫線の箱）。枠があるときは「量水器20mm」の単独行は出さない
  const meterLines = intake ? meterNoteLines(profile, intake.service.diameter) : [];
  // 図の上の枠（ヘッダー・量水器）。右上に置き、その下から図を描く
  const notes = waterCallouts(doc).filter((s) => !(meterLines.length && /^量水器\d+mm$/.test(s)));
  // 南部の実物は、ヘッダーの口数を大きな字で書く
  const ROW = 5.2, NOTE = 3.2, HROW = nanbu ? 8 : ROW, HNOTE = nanbu ? 5 : NOTE;
  const noteW = notes.length ? Math.max(...notes.map((s) => textWidth(s, HNOTE))) + 6 : 0;
  const noteBottom = 12 + HROW * notes.length;
  notes.forEach((s, i) => {
    const x = W - 12 - noteW, y = 12 + HROW * i;
    sheet.ops.push({ t: 'rect', x, y, w: noteW, h: HROW, lw: 0.25 });
    sheet.ops.push({ t: 'text', x: x + noteW / 2, y: y + HROW * 0.72, s, size: HNOTE, anchor: 'middle' });
  });
  // 注記枠はヘッダーの枠の下に続ける
  const meterW = meterLines.length ? Math.max(...meterLines.map((s) => textWidth(s, NOTE))) + 6 : 0;
  meterLines.forEach((s, i) => {
    const x = W - 12 - meterW, y = noteBottom + 2 + ROW * i;
    sheet.ops.push({ t: 'rect', x, y, w: meterW, h: ROW, lw: 0.25 });
    // 実物（南部）: 口径のある行は左にそろえ、「壁埋込」は中央
    if (nanbu && /\d/.test(s)) sheet.ops.push({ t: 'text', x: x + 2, y: y + ROW * 0.72, s, size: NOTE });
    else sheet.ops.push({ t: 'text', x: x + meterW / 2, y: y + ROW * 0.72, s, size: NOTE, anchor: 'middle' });
  });
  const meterBottom = meterLines.length ? noteBottom + 2 + ROW * meterLines.length : noteBottom;
  const top = Math.max(30, meterBottom + 4);
  const titleH = 7 * profile.paper.titleBlockFields.length + 6;
  const area = { x: 20, y: top, w: W - 40, h: H - top - 12 - titleH - 4 };
  const GAP = 12;
  const wOf = (p: FloorPlan) => p.box.maxX - p.box.minX, hOf = (p: FloorPlan) => p.box.maxY - p.box.minY;
  const totalW = plans.reduce((t, p) => t + wOf(p), 0), maxH = Math.max(...plans.map(hOf));
  const totalH = plans.reduce((t, p) => t + hOf(p), 0);
  const rowScale = SCALES.find((n) => n >= 50 && totalW / n + GAP * (plans.length - 1) <= area.w && maxH / n <= area.h) ?? SCALES[SCALES.length - 1];
  // 階の名前の文字の分だけ縦の間を広く
  const VGAP = 6;
  // 縦に並べるときは各階の左右の範囲をそろえるので、幅は全部の階を合わせた幅
  const unionW = Math.max(...plans.map((p) => p.box.maxX)) - Math.min(...plans.map((p) => p.box.minX));
  // 凡例: 横に並べるときは表題欄の左、縦に並べるときは表題欄の上（2 階の図の場所を空ける）
  const legend = legendRows();
  const legendW = Math.max(40, 22 + Math.max(0, ...legend.map((r) => textWidth(r.label, 2.4)))), legendH = 4 * legend.length + 10;
  const titleTop = H - 10 - 7 * profile.paper.titleBlockFields.length;
  const legendAt = (col: boolean) => (col ? { x: W - 14 - legendW, y: titleTop - legendH - 2 } : { x: W - 10 - titleWidth(W) - 10 - legendW, y: H - 10 - legendH });
  const MARGIN = 3;
  const reserved = [
    { x1: 10, y1: 10, x2: 25 + textWidth(title, 6) + 20, y2: 25 },
    ...(notes.length ? [{ x1: W - 12 - noteW - MARGIN, y1: 10, x2: W, y2: noteBottom + MARGIN }] : []),
    ...(meterLines.length ? [{ x1: W - 12 - meterW - MARGIN, y1: 10, x2: W, y2: meterBottom + MARGIN }] : []),
    { x1: legendAt(true).x - MARGIN, y1: legendAt(true).y - 4 - MARGIN, x2: W, y2: H },
    { x1: W - 10 - titleWidth(W) - MARGIN, y1: titleTop - MARGIN, x2: W, y2: H },
  ];
  const colFit = (n: number) => fitColumn(plans.map((p) => p.box), n, { x1: 12, y1: 12, x2: W - 12, y2: H - 12 }, reserved, VGAP, plans.map((p) => p.shapes));
  const colScale = plans.length > 1 && meta.floors !== 'row' ? SCALES.find((n) => n >= 50 && colFit(n)) : undefined;
  const column = colScale !== undefined && (meta.floors === 'column' || colScale <= Math.max(COLUMN_MAX, rowScale));
  if (!column) plans.reverse(); // 横に並べるときは上の階を左に（南風原の実物の並び）
  const scale = column ? colScale : rowScale;
  const { x: lx, y: ly } = legendAt(column);
  /** 各階の図の左上（用紙 mm） */
  const origin: { x: number; y: number }[] = [];
  if (column) {
    origin.push(...colFit(scale)!);
    const x = Math.min(...origin.map((o) => o.x)), y = origin[0].y;
    sheet.content = { x: x - 8, y: y - 10, w: unionW / scale + 16, h: totalH / scale + VGAP * (plans.length - 1) + 20 };
  } else {
    const used = totalW / scale + GAP * (plans.length - 1);
    let cursor = area.x + Math.max(0, (area.w - used) / 2);
    sheet.content = { x: cursor - 8, y: area.y + (area.h - maxH / scale) / 2 - 10, w: used + 16, h: maxH / scale + 20 };
    for (const p of plans) { origin.push({ x: cursor, y: area.y + (area.h - hOf(p) / scale) / 2 }); cursor += wOf(p) / scale + GAP; }
  }

  sheet.ops.push({ t: 'text', x: 25, y: 22, s: title, size: 6, bold: true });
  sheet.ops.push({ t: 'text', x: 25 + textWidth(title, 6) + 4, y: 22, s: `S=1/${scale}`, size: 3, color: GRAY });

  // 文字を管の線に載せるより、少し離して引出線で書く。引出線も管をなるべくまたがない
  const placer = new LabelPlacer(sheet, { x1: 11, y1: column ? 12 : top - 4, x2: W - 11, y2: H - 11 }, { textOnSeg: 150, leaderCross: 12, softCap: 900, hardCost: 5000 });
  // 方位記号（敷地で北の向きを入れたときだけ）: 右上の余白（ヘッダー・量水器の枠があればその左）
  const boxW = Math.max(notes.length ? noteW : 0, meterLines.length ? meterW : 0); // 右上の枠（ヘッダー・注記枠）の広い方を方位記号が避ける
  drawNorthArrow(sheet, placer, doc.site?.north, Math.max(25 + textWidth(title, 6) + 4 + textWidth(`S=1/${scale}`, 3) + 6 + NORTH_REACH, (boxW ? W - 12 - boxW - 6 : W - 16) - NORTH_REACH), 21);
  if (column) for (const r of reserved) placer.block(r); // 縦に並べた図は、題名・右上の枠の横まで使う
  const later: (() => void)[] = [], last: (() => void)[] = [], bars: (() => void)[] = [];
  const len3d = meta.lengthOf ?? ((id: string) => { const s = net.segments[id], A = net.nodes[s.a].pos, B = net.nodes[s.b].pos; return Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z); });
  /** 部品の記号の箱で描いた量水器（名前・外形・口の点は書かない） */
  let boxedMeter: string | undefined;
  plans.forEach((p, pi) => {
    const { x: ox, y: oy } = origin[pi];
    const X = (x: number) => ox + (x - p.box.minX) / scale, Y = (y: number) => oy + (p.box.maxY - y) / scale; // 北（y が大きい方）が紙の上（画面の平面図と同じ向き）
    const ctx = { sheet, placer, later, X, Y };
    const first = p.f.id === floors[0].id;
    later.push(() => placer.place(around((X(p.box.minX) + X(p.box.maxX)) / 2, Y(p.box.minY) - 2, [{ s: p.f.name, size: 3.2 }], { gap: 0, prefer: [90, -90] })));
    if (first) (nanbu ? drawSiteSolid : drawSiteLines)(ctx, doc);
    if (first && intake) {
      // 配水管（黒）: 線の端は切断の短い斜線。脇に「市配水管」「HIVPφ50」（実物は大きめの字）
      const [A, B] = intake.mainLine;
      const tx = X(intake.tap.x), ty = Y(intake.tap.y);
      let ax = X(A.x), ay = Y(A.y), bx = X(B.x), by = Y(B.y);
      const L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L;
      if (nanbu) {
        // 分水栓の両側に線が見えるよう、端に近いときは延ばす（記号と切断の斜線を重ねない）
        const END = 7;
        const da = Math.max(0, END - Math.hypot(tx - ax, ty - ay)), db = Math.max(0, END - Math.hypot(bx - tx, by - ty));
        ax -= ux * da; ay -= uy * da; bx += ux * db; by += uy * db;
        chainLine(sheet, ax, ay, bx, by, { w: 0.35 });
      } else sheet.ops.push({ t: 'line', x1: ax, y1: ay, x2: bx, y2: by, w: 0.5 });
      for (const [ex, ey] of [[ax, ay], [bx, by]] as const) {
        // 端の切断記号（進行方向に 45° の短い線。南部の実物は横の線に「／」）
        if (nanbu) { sheet.ops.push({ t: 'line', x1: ex - (ux + uy) * 1.1, y1: ey - (uy - ux) * 1.1, x2: ex + (ux + uy) * 1.1, y2: ey + (uy - ux) * 1.1, w: 0.35 }); continue; }
        sheet.ops.push({ t: 'line', x1: ex - (ux - uy) * 0.9, y1: ey - (uy + ux) * 0.9, x2: ex + (ux - uy) * 0.9, y2: ey + (uy + ux) * 0.9, w: 0.35 });
      }
      placer.blockSeg(ax, ay, bx, by);
      const water = waterOf(profile);
      // 実物（南部）は分水栓のそば（線の長い側）に「配水管」「HIVPφ75」
      const near = Math.hypot(tx - ax, ty - ay) > Math.hypot(bx - tx, by - ty) ? -1 : 1;
      const mq = nanbu ? { x: tx + ux * near * 16, y: ty + uy * near * 16 } : { x: ax + (bx - ax) * 0.22, y: ay + (by - ay) * 0.22 };
      const mainName = nanbu ? '配水管' : water.publicPipeLabel, mainSize = nanbu ? 2.6 : 3.2;
      const mainPrefer = Math.abs(by - ay) > Math.abs(bx - ax) ? [0, 180] : [-90, 90];
      later.push(() => placer.place(around(mq.x, mq.y, [{ s: mainName, size: mainSize }, { s: `${intake.main.material}φ${intake.main.diameter}`, size: mainSize }], { gap: 1.6, prefer: mainPrefer })));
      // サドル分水栓: 記号（丸＋斜線）と引出しラベル「サドル分水栓／HIVP50×20」。南部は管をまたぐ記号と、折れた引出線の「サドル分水栓／75×20」
      const mx = X(intake.meter.x), my = Y(intake.meter.y);
      const D = Math.hypot(mx - tx, my - ty);
      const dir = D > 0.01 ? { x: (mx - tx) / D, y: (my - ty) / D } : { x: -uy, y: ux };
      if (nanbu) {
        placer.block(drawSaddle(sheet, { x: tx, y: ty }, dir, colors.newWork));
        later.unshift(() => placer.place(elbowLabel(tx, ty, { s: 'サドル分水栓', size: 2.4 }, { s: `${intake.main.diameter}×${intake.service.diameter}`, size: 2.4 }, '#1f2328')));
      } else {
        sheet.ops.push({ t: 'circle', cx: tx, cy: ty, r: 0.8, stroke: colors.newWork, fill: '#ffffff', lw: 0.3 });
        sheet.ops.push({ t: 'line', x1: tx - 0.8, y1: ty + 0.8, x2: tx + 0.8, y2: ty - 0.8, w: 0.3, color: colors.newWork });
        placer.block({ x1: tx - 1.1, y1: ty - 1.1, x2: tx + 1.1, y2: ty + 1.1 });
        later.push(() => placer.place(around(tx, ty, [{ s: 'サドル分水栓', size: 2.4 }, { s: `${intake.main.material}${intake.main.diameter}×${intake.service.diameter}`, size: 2.4 }], { gap: 5, leaderAlways: true, leaderColor: GRAY })));
      }
      // 分水栓の位置出し（自治体の実物の書き方があるときだけ描く。値は図形から測る）
      const locMethod = profile.water?.tapLocate;
      const loc = locMethod ? resolveTapLocate(doc, intake, locMethod) : undefined;
      const DIM = 2.2;
      if (loc?.kind === 'offset') {
        // 境界からの寸法: 辺沿い（境界の線と重ねないよう道路側へ 2mm ずらす）と、境界 → 分水栓
        const fx2 = X(loc.foot.x), fy2 = Y(loc.foot.y);
        const nL = Math.hypot(tx - fx2, ty - fy2), nx = nL ? (tx - fx2) / nL : 0, ny = nL ? (ty - fy2) / nL : 0;
        const dim = (x1: number, y1: number, x2: number, y2: number, mm: number) => {
          if (mm < 1) return; // 長さ 0 の寸法は書かない
          const L = Math.hypot(x2 - x1, y2 - y1);
          if (L < 3) return; // 紙の上で短すぎる寸法線は描かない（逆向き・潰れを出さない）
          const ux = (x2 - x1) / L, uy = (y2 - y1) / L;
          sheet.ops.push({ t: 'line', x1, y1, x2, y2, w: 0.15, color: SITE });
          for (const [ex, ey] of [[x1, y1], [x2, y2]] as const) sheet.ops.push({ t: 'line', x1: ex - (ux - uy) * 0.7, y1: ey - (uy + ux) * 0.7, x2: ex + (ux - uy) * 0.7, y2: ey + (uy + ux) * 0.7, w: 0.15, color: SITE });
          placer.blockSeg(x1, y1, x2, y2);
          const prefer = Math.abs(y2 - y1) > Math.abs(x2 - x1) ? [0, 180] : [-90, 90];
          later.push(() => placer.place(around((x1 + x2) / 2, (y1 + y2) / 2, [{ s: Math.round(mm).toLocaleString('en-US'), size: DIM, color: SITE }], { gap: 0.8, prefer })));
        };
        dim(X(loc.corner.x) + nx * 2, Y(loc.corner.y) + ny * 2, fx2 + nx * 2, fy2 + ny * 2, loc.alongMm);
        dim(fx2, fy2, tx - nx * 1.2, ty - ny * 1.2, loc.depthMm);
      } else if (loc?.kind === 'tri') {
        // 汚水枡からの三斜距離。枡は「汚」と書いた円、分水栓の手前に測った弧（実物の書き方）
        for (const ref of loc.refs) {
          const rx = X(ref.p.x), ry = Y(ref.p.y);
          const L = Math.hypot(tx - rx, ty - ry) || 1, ux = (tx - rx) / L, uy = (ty - ry) / L;
          const MR = Math.max(1.3, textWidth(ref.short, 1.8) / 2 + 0.5); // 「公汚」も円に収まる大きさ
          sheet.ops.push({ t: 'circle', cx: rx, cy: ry, r: MR, stroke: SITE, fill: '#ffffff', lw: 0.2 });
          sheet.ops.push({ t: 'text', x: rx, y: ry + 0.65, s: ref.short, size: 1.8, anchor: 'middle', color: SITE });
          placer.block({ x1: rx - MR - 0.2, y1: ry - MR - 0.2, x2: rx + MR + 0.2, y2: ry + MR + 0.2 });
          sheet.ops.push({ t: 'line', x1: rx + ux * MR, y1: ry + uy * MR, x2: tx - ux * 1.2, y2: ty - uy * 1.2, w: 0.15, color: SITE, dash: true });
          placer.blockSeg(rx, ry, tx, ty);
          const R = Math.max(MR, L - 1.2), a0 = Math.atan2(ty - ry, tx - rx);
          const arc: [number, number][] = [];
          for (let i = -2; i <= 2; i++) { const a = a0 + (i * 6 * Math.PI) / 180; arc.push([rx + Math.cos(a) * R, ry + Math.sin(a) * R]); }
          sheet.ops.push({ t: 'poly', pts: arc, w: 0.2, color: SITE });
          placer.block({ x1: Math.min(...arc.map((p) => p[0])), y1: Math.min(...arc.map((p) => p[1])), x2: Math.max(...arc.map((p) => p[0])), y2: Math.max(...arc.map((p) => p[1])) });
          const prefer = Math.abs(ty - ry) > Math.abs(tx - rx) ? [0, 180] : [-90, 90];
          later.push(() => placer.place(around((rx + tx) / 2, (ry + ty) / 2, [{ s: `${serviceLenText(ref.distMm)}m`, size: DIM, color: SITE }], { gap: 0.8, prefer })));
        }
      }
      // 引込（分水栓 → 量水器、赤）とラベル「HI20×3.25」。南部は量水器を部品の記号の箱で描き、ラベルは「PE20」「1.0」の 2 段
      const boxLen = nanbu ? Math.min(7, D - 4.5) : 0;
      const boxed = boxLen >= 4; // 道路に近すぎて箱が入らないときは、名前で書く
      const ex = boxed ? mx - dir.x * boxLen : mx, ey = boxed ? my - dir.y * boxLen : my;
      sheet.ops.push({ t: 'line', x1: tx, y1: ty, x2: ex, y2: ey, w: PIPE_W, color: colors.newWork });
      placer.blockSeg(tx, ty, mx, my);
      if (boxed) {
        boxedMeter = Object.values(doc.fixtures).find((f) => f.type === 'waterMeter')?.id;
        const start = { x: ex, y: ey };
        placer.block(meterBoxRect(start, dir, boxLen));
        // 箱の上を引出線が通っても記号が読めるよう、最後に描く
        last.push(() => drawMeterBox(sheet, start, dir, boxLen, colors.newWork));
        // 量水器の中心と管のつなぎ口がずれているときは、短い線でつなぐ（箱と建物側の管を離さない）
        const port = Object.values(net.nodes).find((n) => n.fixtureId === boxedMeter && p.segs.some((s) => s.a === n.id || s.b === n.id));
        if (port) {
          const qx = X(port.pos.x), qy = Y(port.pos.y);
          sheet.ops.push({ t: 'line', x1: mx, y1: my, x2: qx, y2: qy, w: PIPE_W, color: colors.newWork });
          placer.block({ x1: qx - 0.9, y1: qy - 0.9, x2: qx + 0.9, y2: qy + 0.9 });
        }
      }
      const sMid = { x: (tx + ex) / 2, y: (ty + ey) / 2 };
      const sPrefer = Math.abs(my - ty) > Math.abs(mx - tx) ? [0, 180, -45, 135] : [-90, 90, -45, 135];
      const sName = `${intake.service.material}${intake.service.diameter}`;
      const sLines: LabelLine[] = nanbu
        ? [{ s: sName, size: 2.4, color: INK }, { s: serviceLenText(intake.serviceLenMm), size: 2.4, color: INK }]
        : [{ s: `${sName}×${serviceLenText(intake.serviceLenMm)}`, size: 2.4, color: INK }];
      later.push(() => placer.place(around(sMid.x, sMid.y, sLines, { gap: 1.2, prefer: sPrefer })));
    }
    // 壁（空白にするときは外壁だけ）: 実際の厚みの 2 本線
    const walls = Object.values(b.walls).filter((w) => w.floorId === p.f.id && (!blank || w.kind === 'exterior')).map((w) => ({ a: b.corners[w.a], b: b.corners[w.b], t: w.thickness }));
    // 取り込んだ図面の線があれば、それを下図にする（2026-12-24 ユーザー: 「消す部分も正解を参考に。中身も同じように」）。図面に無い壁だけ 2 本線で足す
    const art = artOf(p.f.id);
    if (art) drawFloorArt(sheet, placer, art, X, Y, scale);
    for (const [A, B] of wallOutline(walls)) placer.blockSeg(X(A.x), Y(A.y), X(B.x), Y(B.y));
    for (const [A, B] of wallOutline(art ? walls.filter((w) => !wallDrawn(art, w)) : walls)) sheet.ops.push({ t: 'line', x1: X(A.x), y1: Y(A.y), x2: X(B.x), y2: Y(B.y), w: WALL_W, color: INK });
    const at = (n: PipeNode): P => ({ x: X(n.pos.x), y: Y(n.pos.y) });
    const touching = (n: PipeNode) => p.segs.filter((s) => s.a === n.id || s.b === n.id);
    /** 点 n から、縦の管をたどって最初の横の管 */
    const flatFrom = (n: PipeNode, l: Segment[]): Segment | undefined => {
      const seen = new Set<string>(), queue = l.map((v) => ({ v, from: n.id }));
      for (let e = queue.shift(); e; e = queue.shift()) {
        if (seen.has(e.v.id)) continue;
        seen.add(e.v.id);
        if (planLength(net, e.v) >= 1) return e.v;
        const to = net.nodes[e.v.a === e.from ? e.v.b : e.v.a];
        if (!to.fixtureId) for (const v of touching(to)) queue.push({ v, from: to.id });
      }
      return undefined;
    };
    // 器具の形と名前（ヘッダーは上の枠に書くので名前を書かない。メーターは「量水器」）
    for (const x of Object.values(doc.fixtures)) {
      if (x.floorId !== p.f.id || !hasSupplyPort(x.type) || x.id === boxedMeter) continue;
      const cs = fixtureCorners(x), paper = cs.map((c) => [X(c.x), Y(c.y)] as [number, number]);
      if (isHeader(x.type)) {
        const [c0, c1, c2, c3] = cs, mid = (q: P, r: P): P => ({ x: X((q.x + r.x) / 2), y: Y((q.y + r.y) / 2) });
        const c = { x: X(x.x), y: Y(x.y) };
        // つないだ口の数だけ山を描く（「7P」と同じ数）。口からすぐ縦に下ろした管は、その先の横の管の向き
        const ports = Object.values(net.nodes).filter((n) => n.fixtureId === x.id && n.portId?.startsWith('out') && touching(n).length > 0).map((n) => {
          const s = flatFrom(n, touching(n)), q = at(n);
          if (!s) return { p: q, dir: { x: 0, y: 0 } };
          const [A, B] = [at(net.nodes[s.a]), at(net.nodes[s.b])], o = Math.hypot(A.x - q.x, A.y - q.y) > Math.hypot(B.x - q.x, B.y - q.y) ? A : B, L = Math.hypot(o.x - q.x, o.y - q.y) || 1;
          return { p: q, dir: { x: (o.x - q.x) / L, y: (o.y - q.y) / L } };
        });
        const u = { x: mid(c1, c2).x - mid(c0, c3).x, y: mid(c1, c2).y - mid(c0, c3).y }, L = Math.hypot(u.x, u.y) || 1;
        // 口は棒の中心線の上にあるので、山は棒の面から出す
        bars.push(() => { drawHeaderBar(sheet, [mid(c0, c3), mid(c1, c2)], ports, x.params?.existing ? colors.existing : colors.newWork); });
        placer.block({ x1: c.x - Math.abs(u.x / L) * L / 2 - 0.6, y1: c.y - Math.abs(u.y / L) * L / 2 - 0.6, x2: c.x + Math.abs(u.x / L) * L / 2 + 0.6, y2: c.y + Math.abs(u.y / L) * L / 2 + 0.6 });
        continue;
      }
      // 空白にするときは器具の外形を描かない（量水器は配管の部材なので描く）
      if (!blank || x.type === 'waterMeter') {
        const shape = fixtureShape(x.type), color = x.type === 'waterHeater' ? INK : FIX;
        // 奥行きの 0 は給水の口のある側（壁の側）。localToPlan は奥行き +d/2 が壁の側
        const Q = (u: number, v: number): [number, number] => { const [c0, c1, , c3] = cs, w = 1 - v; return [X(c0.x + (c1.x - c0.x) * u + (c3.x - c0.x) * w), Y(c0.y + (c1.y - c0.y) * u + (c3.y - c0.y) * w)]; };
        const drawn = !!art && x.type !== 'waterMeter' && fixtureDrawn(art, cs, x.type);
        if (shape.outline && !drawn) sheet.ops.push({ t: 'poly', pts: [...paper, paper[0]], w: SHAPE_W, color });
        for (const l of shape.lines) {
          const q = l.map(([u, v]) => Q(u, v)), xs = q.map((c) => c[0]), ys = q.map((c) => c[1]);
          if (!drawn) sheet.ops.push({ t: 'poly', pts: q, w: SHAPE_W, color });
          // 管の文字は、なるべく器具の形の上にも載せない
          if (x.type !== 'bathtub') placer.blockSeg(Math.min(...xs), (Math.min(...ys) + Math.max(...ys)) / 2, Math.max(...xs), (Math.min(...ys) + Math.max(...ys)) / 2);
        }
      }
      const cx = paper.reduce((t, c) => t + c[0], 0) / 4, cy = paper.reduce((t, c) => t + c[1], 0) / 4;
      const name = x.type === 'waterMeter' ? '量水器' : waterSheetName(x);
      const half = { x: Math.max(...paper.map((c) => Math.abs(c[0] - cx))), y: Math.max(...paper.map((c) => Math.abs(c[1] - cy))) };
      // 名前は器具の形のすぐ外へ（形・記号の上に載せない）
      later.push(() => placer.place([
        // 浴槽は大きいので、名前は形の中に書く（受理された実物）
        ...(x.type === 'bathtub' && !blank ? [at0(cx, cy + 0.8, { s: name, size: 2.2, color: INK }, 'middle', -1)] : []),
        ...around(cx, cy - half.y, [{ s: name, size: 2.2, color: INK }], { gap: 0.6, prefer: [-90], maxDist: 6 }),
        ...around(cx, cy + half.y, [{ s: name, size: 2.2, color: INK }], { gap: 0.6, prefer: [90], maxDist: 6 }),
        // 上下に管が通る小さな水栓は、管の横へ
        ...[-1, 1].flatMap((v) => around(cx, cy + v * (half.y + 2), [{ s: name, size: 2.2, color: INK }], { gap: 1, prefer: [0, 180], maxDist: 0 }).slice(0, 2)).map((c) => ({ ...c, penalty: c.penalty + 3 })),
        ...around(cx, cy, [{ s: name, size: 2.2, color: INK }], { gap: 0.5, maxDist: 22, leaderColor: INK }).map((c) => ({ ...c, penalty: c.penalty + 6 })),
      ]));
    }
    // 給水（実線）・給湯（一点鎖線。給水と交わる所は切る）。ポリブテン管の曲がりは丸める
    const chains = chainsOf(net, p.segs).map((c) => ({ ...c, pts: fillet(c.nodes.map((n) => at(net.nodes[n])), c.pb ? 1 : 0) }));
    const colorOf = (c: Chain) => (c.existing ? colors.existing : colors.newWork);
    const cold = chains.filter((c) => !c.hot);
    for (const c of cold) sheet.ops.push({ t: 'poly', pts: c.pts.map((q): [number, number] => [q.x, q.y]), w: PIPE_W, color: colorOf(c) });
    for (const c of chains) if (c.hot) drawHotLine(sheet, c.pts, cutAt(c.pts, cold.map((x) => x.pts), 0.9), colorOf(c));
    for (const s of p.segs) if (planLength(net, s) >= 1) { const A = at(net.nodes[s.a]), B = at(net.nodes[s.b]); placer.blockSeg(A.x, A.y, B.x, B.y, s.id); }
    for (const f of bars.splice(0)) f();
    if (first) drawGroundMarks(ctx, doc);
    // 他の階への立て管: 黒い ○ から黒い引出線を建物の外へ引き、赤い旗と「2階」「PB13」（どの階の平面でも、行き先の階）
    const cxAll = (X(p.box.minX) + X(p.box.maxX)) / 2, cyAll = walls.length ? walls.reduce((t, w) => t + Y((w.a.y + w.b.y) / 2), 0) / walls.length : (Y(p.box.minY) + Y(p.box.maxY)) / 2;
    /** 旗は建物の外に出す（中は管と器具の文字で混み合う） */
    const wx = walls.flatMap((w) => [X(w.a.x), X(w.b.x)]), wy = walls.flatMap((w) => [Y(w.a.y), Y(w.b.y)]);
    const indoor = (q: P) => wx.length > 0 && q.x > Math.min(...wx) - 1 && q.x < Math.max(...wx) + 1 && q.y > Math.min(...wy) - 1 && q.y < Math.max(...wy) + 1;
    for (const r of risers) {
      if (!r.floors.some((f) => f.id === p.f.id)) continue;
      const ps = r.at.map((q) => ({ x: X(q.x), y: Y(q.y) }));
      const c = { x: ps.reduce((t, q) => t + q.x, 0) / ps.length, y: ps.reduce((t, q) => t + q.y, 0) / ps.length };
      const rad = Math.max(1, ...ps.map((q) => Math.hypot(q.x - c.x, q.y - c.y) + 0.35));
      const fc = r.existing ? colors.existing : colors.newWork;
      sheet.ops.push({ t: 'circle', cx: c.x, cy: c.y, r: rad, stroke: INK, lw: MARK_W });
      // ○ に内接する四角（外接だと、斜めに出る引出線が自分の ○ にぶつかる扱いになる）
      placer.block({ x1: c.x - rad * 0.68, y1: c.y - rad * 0.68, x2: c.x + rad * 0.68, y2: c.y + rad * 0.68 });
      const up = c.y <= cyAll, right = c.x >= cxAll;
      const prefer = [up ? -110 : 110, up ? -70 : 70, up ? -130 : 130, up ? -50 : 50, right ? 0 : 180, right ? -20 : -160, right ? 20 : 160, up ? 110 : -110, up ? 70 : -70];
      // 引出線は長いので、置く場所の多い器具の名前・管の文字より先に決める
      later.unshift(() => {
        const f = placer.place(flagCands(c, rad, [{ s: r.top.name, size: 2.4, color: INK }, { s: r.spec, size: 2.4, color: INK }], prefer).map((k) => (indoor(k.tip) ? { ...k, penalty: k.penalty + 300 } : k)));
        if (f) drawFloorFlag(sheet, f.tip, f.dir, fc);
      });
    }
    // 器具の記号
    for (const x of Object.values(doc.fixtures)) {
      if (isHeader(x.type) || x.type === 'waterMeter' || !hasSupplyPort(x.type)) continue;
      const ends = Object.values(net.nodes).filter((n) => n.fixtureId === x.id && touching(n).length > 0);
      if (!ends.length || x.floorId !== p.f.id) continue;
      const color = touching(ends[0])[0].existing ? colors.existing : colors.newWork;
      if (x.type === 'waterHeater' || x.type === 'pump' || x.type === 'roofTank') {
        // 機器の口は黒い ○
        for (const n of ends) { const q = at(n); sheet.ops.push({ t: 'circle', cx: q.x, cy: q.y, r: 0.6, stroke: INK, fill: '#ffffff', lw: MARK_W }); placer.block({ x1: q.x - 0.8, y1: q.y - 0.8, x2: q.x + 0.8, y2: q.y + 0.8 }); }
        continue;
      }
      // 器具の手前（壁と反対の側）: 奥行きの向き。壁が無い所の水栓は管と反対の側
      const [c0, , , c3] = fixtureCorners(x), L = Math.hypot(c0.x - c3.x, c0.y - c3.y) || 1;
      let dir: P = { x: (c0.x - c3.x) / L, y: -(c0.y - c3.y) / L };
      if (x.type === 'outdoorFaucet') {
        const s = touching(ends[0]).flatMap((v) => [v.a, v.b]).filter((id) => id !== ends[0].id).flatMap((id) => [net.nodes[id], ...touching(net.nodes[id]).map((v) => net.nodes[v.a === id ? v.b : v.a])]).map(at).find((q) => Math.hypot(q.x - at(ends[0]).x, q.y - at(ends[0]).y) > 0.5);
        if (s) { const q = at(ends[0]), dx = q.x - s.x, dy = q.y - s.y; dir = Math.abs(dx) > Math.abs(dy) ? { x: 0, y: -1 } : { x: Math.sign(cxAll - q.x) || 1, y: 0 }; }
      }
      const sys = (n: PipeNode) => FIXTURE_CATALOG[x.type].ports.find((q) => q.id === n.portId)?.system;
      const w = ends.find((n) => sys(n) === 'water'), h = ends.find((n) => sys(n) === 'hotWater');
      const boxes = w && h ? drawMixer(sheet, at(h), at(w), dir, color) : ends.flatMap((n) => (sys(n) === 'hotWater' ? [drawRise(sheet, at(n), dir, color)] : drawTap(sheet, at(n), dir, color)));
      for (const r of boxes) placer.block(r);
    }
    // バルブ ⋈ と「GV」
    for (const n of gates) {
      // 管が縦に上がっている所の弁（ヘッダーの手前など）は、その先の横の管の向きに描く
      const s = flatFrom(n, touching(n));
      if (!s) continue;
      const q = at(n), ends = [at(net.nodes[s.a]), at(net.nodes[s.b])], o = Math.hypot(ends[0].x - q.x, ends[0].y - q.y) > Math.hypot(ends[1].x - q.x, ends[1].y - q.y) ? ends[0] : ends[1], L = Math.hypot(o.x - q.x, o.y - q.y) || 1, dir = { x: (o.x - q.x) / L, y: (o.y - q.y) / L };
      // ヘッダーのすぐ手前のものは、棒と重ならない所まで離して描く
      const head = touching(n).map((v) => net.nodes[v.a === n.id ? v.b : v.a]).find((m) => m.fixtureId && isHeader(doc.fixtures[m.fixtureId].type));
      let c = q;
      if (head) { const e = at(head); if (Math.hypot(q.x - e.x, q.y - e.y) < 1.8) c = { x: e.x + dir.x * 1.8, y: e.y + dir.y * 1.8 }; }
      placer.block(drawGate(sheet, c, dir, s.existing ? colors.existing : colors.newWork));
      later.unshift(() => placer.place(around(c.x, c.y, [{ s: 'GV', size: 2.4, color: INK }], { gap: 1.3, prefer: Math.abs(dir.x) > Math.abs(dir.y) ? [90, -90, 45, -45] : [0, 180], leaderColor: INK, maxDist: 15 })));
    }
    // 管の文字（曲がりは 1 本にまとめる。器具・バルブ・分かれ目で切る）
    const degree = new Map<string, number>();
    for (const s of p.own) for (const n of [s.a, s.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
    // 器具の止水栓は図に描かないので、そこでは切らない
    const drawn = new Set(gates.map((n) => n.id));
    const stops = new Set(Object.values(net.nodes).filter((n) => n.fixtureId || drawn.has(n.id)).map((n) => n.id));
    const spec = (s: Segment) => `${drawingMaterial(s.material) || 'HI'}${s.diameter}`;
    const runs = groupRuns(p.own.map((s) => ({ id: s.id, a: s.a, b: s.b, key: `${s.system}|${s.existing ? 'e' : 'n'}|${spec(s)}`, lengthMm: len3d(s.id) })), degree, stops);
    const segById = new Map(p.own.map((s) => [s.id, s]));
    for (const r of runs) {
      const ss = r.ids.map((id) => segById.get(id)!).filter((s) => planLength(net, s) >= 1);
      // 縦管だけ・全長 0.3m に満たない管（器具への立ち上がりなど）は立面図に書く
      if (!ss.length || r.lengthMm < 300) continue;
      const rep = ss.reduce((a, s) => (planLength(net, s) > planLength(net, a) ? s : a));
      const m = { x: (X(net.nodes[rep.a].pos.x) + X(net.nodes[rep.b].pos.x)) / 2, y: (Y(net.nodes[rep.a].pos.y) + Y(net.nodes[rep.b].pos.y)) / 2 };
      const c = rep.existing ? colors.existing : INK, len = (r.lengthMm / 1000).toFixed(1);
      const lines: LabelLine[] = isPB(rep.material) ? [{ s: spec(rep), size: 2.3, color: c }, { s: len, size: 2.3, color: c }] : [{ s: `${spec(rep)}×${len}`, size: 2.4, color: c }];
      // 文字は管の横（管と直角の側）に置く。自分の管の上には載せない
      const A = net.nodes[rep.a].pos, B = net.nodes[rep.b].pos;
      const prefer = Math.abs(B.y - A.y) > Math.abs(B.x - A.x) ? [0, 180, -45, 135] : [-90, 90, -45, 135];
      // 長い管は、管に沿って 1 行で（受理された実物: 「PB13×6.9」「HI20×3.2」を管と平行に）。同じ向きの管が並ぶ所は、空いている所から引出線
      const one: LabelLine = { s: `${spec(rep)}×${len}`, size: lines[0].size, color: c };
      const [ax, ay, bx, by] = [X(A.x), Y(A.y), X(B.x), Y(B.y)];
      const spots = [0.5, 0.3, 0.7, 0.15, 0.85].map((t) => ({ x: ax + (bx - ax) * t, y: ay + (by - ay) * t }));
      later.push(() => placer.place([
        ...alongLine(ax, ay, bx, by, one),
        ...spots.flatMap((q, i) => around(q.x, q.y, lines, { gap: 1.2, prefer, leaderColor: INK }).map((cd) => ({ ...cd, penalty: cd.penalty + 3 + i * 6 }))),
        ...around(m.x, m.y, lines, { gap: 3, leaderAlways: true, leaderColor: INK }).map((cd) => ({ ...cd, penalty: cd.penalty + 50 })),
      ]));
    }
  });
  placer.block({ x1: lx - 1, y1: ly - 4, x2: lx + legendW + 2, y2: ly + legendH }); // 管の文字を凡例に重ねない
  sheet.ops.push({ t: 'text', x: lx, y: ly - 1, s: '凡例', size: 2.4 });
  sheet.ops.push({ t: 'rect', x: lx, y: ly, w: legendW, h: 4 * legend.length + 2, lw: 0.3 });
  legend.forEach((r, i) => {
    const yy = ly + 3 + 4 * i;
    r.draw(lx + 2, lx + 18, yy);
    sheet.ops.push({ t: 'text', x: lx + 20, y: yy + 0.9, s: r.label, size: 2.4 });
  });
  sheet.ops.push({ t: 'text', x: lx, y: ly + 4 * legend.length + 5.5, s: '※単位はmm　管長はm', size: 2.4 });
  // 文字は図形を全部描いてから
  for (const f of [...later, ...last]) f();

  if (placer.collisions > 0) sheet.ops.push({ t: 'text', x: 25, y: H - 14, s: '※ 文字が混み合っています。必要なら手で位置を直してください', size: 2.6, color: WARN });
  const values: Record<string, string> = { '工事名': meta.siteName, '申請地': meta.siteName, '図面名': '給水装置 平面図', '縮尺': `1/${scale}`, '作成日': dateJa(meta.date), ...(meta.titleValues ?? {}) };
  drawTitleBlock(sheet, profile.paper.titleBlockFields.map((f) => ({ label: f, value: values[f] ?? '' })));
  return sheet;
}
