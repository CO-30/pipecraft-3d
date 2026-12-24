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
import { alongLine, around, LabelPlacer, textWidth, type LabelLine } from './labelLayout';
import { drawMeterBox, drawSaddle, elbowLabel, meterBoxRect } from './intakeSymbols';
import { drawGroundMarks, drawNorthArrow, drawSiteLines, NORTH_REACH, SITE, sitePoints } from './planSite';
import { chainLine, drawFrame, drawSymbol, drawTitleBlock, GRAY, PAPER_MM, titleWidth, WARN, type Sheet } from './sheet';
import type { SheetMeta } from './profileSheet';

export type WaterPlanMeta = SheetMeta & {
  /** 管の長さ(mm)。竣工図では実測長（無ければ図面の 3D の長さ） */
  lengthOf?: (segId: string) => number;
  title?: string;
  /** 建物の中の描き方。walls（既定）: 壁と器具の外形も描く（受理された大底邸・南風原の実物）。blank: 外壁の線と器具の名前・口だけ。
   * どちらも、横に並べたときと同じ縮尺で収まれば 2 階は 1 階のすぐ下（大底邸の実物の並び）、収まらなければ上の階を左に */
  inside?: 'blank' | 'walls';
};

const WALL = '#6b7280';
const FIX = '#9ca3af';
const isSupply = (s: string) => s === 'water' || s === 'hotWater';
/** 給水・給湯の口がある器具だけ描く */
const hasSupplyPort = (t: Fixture['type']) => !isManhole(t) && FIXTURE_CATALOG[t].ports.some((p) => isSupply(p.system));
/** 管の階: 横の管・縦の管とも下の端の階（縦の管はつながる階すべてに点を描く） */
const onFloor = (b: Doc['building'], f: Floor, n: PipeNode) => !b.floors.length || nodeFloor(b.floors, n).id === f.id; // 階が無い工事は全部を 1 枚に
type Box = { minX: number; minY: number; maxX: number; maxY: number };

/** 1 つの旗にまとめる立て管どうしの離れ(mm)。パイプスペースを通る管は 1 つの旗（受理図: PS ごとに「2階／PB13」を 1 つ） */
const RISER_GROUP = 500;
function groupRisers(list: WaterRiser[]): WaterRiser[] {
  const out: WaterRiser[] = [];
  for (const r of list) if (!out.some((o) => o.bottom.id === r.bottom.id && o.top.id === r.top.id && o.spec === r.spec && !o.existing === !r.existing && Math.hypot(o.x - r.x, o.y - r.y) <= RISER_GROUP)) out.push(r);
  return out;
}

/** 旗記号（実物: 他の階への立て管の位置に赤い三角）。竿の根元が (x, y)。塗りの三角なので白黒でも見える。占める範囲を返す */
function drawFlag(sheet: Sheet, x: number, y: number, color: string): { x1: number; y1: number; x2: number; y2: number } {
  sheet.ops.push({ t: 'line', x1: x, y1: y, x2: x, y2: y - 3.2, w: 0.25, color });
  sheet.ops.push({ t: 'poly', pts: [[x, y - 3.2], [x + 2.4, y - 2.5], [x, y - 1.8]], close: true, color, fill: color });
  return { x1: x - 0.3, y1: y - 3.4, x2: x + 2.6, y2: y + 0.3 };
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

  /** segs: この階に描く管（縦管はつながる階すべてに点を描く）。own: この階で長さを数える管（下の端がある階だけ。階をまたぐ縦管を 2 回数えない） */
  type FloorPlan = { f: Floor; box: Box; segs: Segment[]; own: Segment[] };
  // 他の階への立て管（旗記号）。通る階の平面の範囲に入れる（端の無い間の階でも旗が平面の外に出ない）
  const risers = groupRisers(waterRisers(doc));
  const plans: FloorPlan[] = [];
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
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    plans.push({ f, box: { minX: Math.min(...xs) - 1200, minY: Math.min(...ys) - 1200, maxX: Math.max(...xs) + 1200, maxY: Math.max(...ys) + 1200 }, segs: fs, own });
  }
  if (!plans.length) return undefined;
  // 2026-12-22 ユーザー: 取り込んだ図面の中身は空にし、2 階は 1 階のすぐ下に（道路から入った給水が各階の器具へつながる様子を見る）
  const blank = meta.inside === 'blank';

  // 取出し（配水管・サドル分水栓・引込）: 量水器・境界・道路の幅員が揃うときだけ（作り物を書かない）
  const intakeR = resolveIntake(doc, profile);
  const intake: Intake | undefined = 'reason' in intakeR ? undefined : intakeR;
  /** 南部水道企業団の書き方（受理された実物。2026-12-24 ユーザーが丸を付けた 5 か所） */
  const nanbu = !!intake && profile.water?.intakeStyle === 'nanbu';
  // メーター部材の注記枠（自治体の文言。実物どおり 1 行ずつ罫線の箱）。枠があるときは「量水器20mm」の単独行は出さない
  const meterLines = intake ? meterNoteLines(profile, intake.service.diameter) : [];
  // 図の上の枠（ヘッダー・量水器）。右上に置き、その下から図を描く
  const notes = waterCallouts(doc).filter((s) => !(meterLines.length && /^量水器\d+mm$/.test(s)));
  const ROW = 5.2, NOTE = 3.2;
  const noteW = notes.length ? Math.max(...notes.map((s) => textWidth(s, NOTE))) + 6 : 0;
  const noteBottom = 12 + ROW * notes.length;
  notes.forEach((s, i) => {
    const x = W - 12 - noteW, y = 12 + ROW * i;
    sheet.ops.push({ t: 'rect', x, y, w: noteW, h: ROW, lw: 0.25 });
    sheet.ops.push({ t: 'text', x: x + noteW / 2, y: y + ROW * 0.72, s, size: NOTE, anchor: 'middle' });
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
  const VGAP = GAP + 4;
  // 縦に並べるときは各階の左右の範囲をそろえるので、幅は全部の階を合わせた幅
  const unionW = Math.max(...plans.map((p) => p.box.maxX)) - Math.min(...plans.map((p) => p.box.minX));
  // 縦に並べるときは、右上の枠（ヘッダー・注記枠）の左だけを使えば、上の余白（枠の高さ）まで使える
  const boxLeft = W - 12 - Math.max(noteW, meterW) - 6;
  const colArea = { x: area.x, y: 30, w: (notes.length || meterLines.length ? boxLeft : W - 20) - area.x, h: area.y + area.h - 30 };
  const colScale = SCALES.find((n) => n >= 50 && totalH / n + VGAP * (plans.length - 1) <= colArea.h && unionW / n <= colArea.w) ?? SCALES[SCALES.length - 1];
  // 縦に並べるのは、横に並べたときと同じ縮尺で収まるときだけ（大底邸で 1 段小さい 1/200 にすると文字が混み合って読めなかった）
  const column = plans.length > 1 && colScale <= rowScale;
  if (!column) plans.reverse(); // 横に並べるときは上の階を左に（南風原の実物の並び）
  const scale = column ? colScale : rowScale;
  /** 各階の図の左上（用紙 mm） */
  const origin: { x: number; y: number }[] = [];
  if (column) {
    // 各階の左右の範囲をそろえる（同じ x が紙の上でも同じ横位置。1 階から上がる立て管が 2 階の同じ位置に来る）
    const x0 = Math.min(...plans.map((p) => p.box.minX)), x1 = Math.max(...plans.map((p) => p.box.maxX));
    for (const p of plans) { p.box.minX = x0; p.box.maxX = x1; }
    const usedH = totalH / scale + VGAP * (plans.length - 1);
    let cy = colArea.y + Math.max(0, (colArea.h - usedH) / 2);
    const cx = colArea.x + Math.max(0, (colArea.w - unionW / scale) / 2);
    for (const p of plans) { origin.push({ x: cx, y: cy }); cy += hOf(p) / scale + VGAP; }
    sheet.content = { x: cx - 8, y: origin[0].y - 10, w: unionW / scale + 16, h: usedH + 20 };
  } else {
    const used = totalW / scale + GAP * (plans.length - 1);
    let cursor = area.x + Math.max(0, (area.w - used) / 2);
    sheet.content = { x: cursor - 8, y: area.y + (area.h - maxH / scale) / 2 - 10, w: used + 16, h: maxH / scale + 20 };
    for (const p of plans) { origin.push({ x: cursor, y: area.y + (area.h - hOf(p) / scale) / 2 }); cursor += wOf(p) / scale + GAP; }
  }

  sheet.ops.push({ t: 'text', x: 25, y: 22, s: title, size: 6, bold: true });
  sheet.ops.push({ t: 'text', x: 25 + textWidth(title, 6) + 4, y: 22, s: `S=1/${scale}`, size: 3, color: GRAY });

  // 文字を管の線に載せるより、少し離して引出線で書く。引出線も管をなるべくまたがない
  const placer = new LabelPlacer(sheet, { x1: 11, y1: top - 4, x2: W - 11, y2: H - 11 }, { textOnSeg: 150, leaderCross: 12, softCap: 900, hardCost: 5000 });
  // 方位記号（敷地で北の向きを入れたときだけ）: 右上の余白（ヘッダー・量水器の枠があればその左）
  const boxW = Math.max(notes.length ? noteW : 0, meterLines.length ? meterW : 0); // 右上の枠（ヘッダー・注記枠）の広い方を方位記号が避ける
  drawNorthArrow(sheet, placer, doc.site?.north, Math.max(25 + textWidth(title, 6) + 4 + textWidth(`S=1/${scale}`, 3) + 6 + NORTH_REACH, (boxW ? W - 12 - boxW - 6 : W - 16) - NORTH_REACH), 21);
  const later: (() => void)[] = [], last: (() => void)[] = [];
  const len3d = meta.lengthOf ?? ((id: string) => { const s = net.segments[id], A = net.nodes[s.a].pos, B = net.nodes[s.b].pos; return Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z); });
  const lineColor = (s: Segment) => (s.existing ? colors.existing : colors.newWork);
  let hasValve = false;
  /** 部品の記号の箱で描いた量水器（名前・外形・口の点は書かない） */
  let boxedMeter: string | undefined;
  plans.forEach((p, pi) => {
    const { x: ox, y: oy } = origin[pi];
    const X = (x: number) => ox + (x - p.box.minX) / scale, Y = (y: number) => oy + (p.box.maxY - y) / scale; // 北（y が大きい方）が紙の上（画面の平面図と同じ向き）
    const ctx = { sheet, placer, later, X, Y };
    const first = p.f.id === floors[0].id;
    later.push(() => placer.place(around((X(p.box.minX) + X(p.box.maxX)) / 2, Y(p.box.minY) - 2, [{ s: p.f.name, size: 3.2 }], { gap: 0, prefer: [90, -90] })));
    if (first) drawSiteLines(ctx, doc);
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
      sheet.ops.push({ t: 'line', x1: tx, y1: ty, x2: ex, y2: ey, w: 0.4, color: colors.newWork });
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
          sheet.ops.push({ t: 'line', x1: mx, y1: my, x2: qx, y2: qy, w: 0.4, color: colors.newWork });
          placer.block({ x1: qx - 0.9, y1: qy - 0.9, x2: qx + 0.9, y2: qy + 0.9 });
        }
      }
      const sMid = { x: (tx + ex) / 2, y: (ty + ey) / 2 };
      const sPrefer = Math.abs(my - ty) > Math.abs(mx - tx) ? [0, 180, -45, 135] : [-90, 90, -45, 135];
      const sName = `${intake.service.material}${intake.service.diameter}`;
      const sLines: LabelLine[] = nanbu
        ? [{ s: sName, size: 2.4, color: colors.newWork }, { s: (intake.serviceLenMm / 1000).toFixed(1), size: 2.4, color: colors.newWork }]
        : [{ s: `${sName}×${serviceLenText(intake.serviceLenMm)}`, size: 2.4, color: colors.newWork }];
      later.push(() => placer.place(around(sMid.x, sMid.y, sLines, { gap: 1.2, prefer: sPrefer })));
    }
    // 壁（空白にするときは外壁だけ）
    for (const w of Object.values(b.walls)) {
      if (w.floorId !== p.f.id || (blank && w.kind !== 'exterior')) continue;
      const A = b.corners[w.a], B = b.corners[w.b];
      sheet.ops.push({ t: 'line', x1: X(A.x), y1: Y(A.y), x2: X(B.x), y2: Y(B.y), w: Math.max(0.25, Math.min(0.7, (w.thickness / scale) * 0.5)), color: WALL });
      placer.blockSeg(X(A.x), Y(A.y), X(B.x), Y(B.y));
    }
    // 器具の外形と名前（ヘッダーは上の枠に書くので名前を書かない。メーターは「量水器」）
    for (const x of Object.values(doc.fixtures)) {
      if (x.floorId !== p.f.id || !hasSupplyPort(x.type) || x.id === boxedMeter) continue;
      const cs = fixtureCorners(x).map((c) => [X(c.x), Y(c.y)] as [number, number]);
      // 空白にするときは器具の外形を描かない（ヘッダー・量水器は配管の部材なので描く）
      if (!blank || isHeader(x.type) || x.type === 'waterMeter') sheet.ops.push({ t: 'poly', pts: [...cs, cs[0]], w: isHeader(x.type) ? 0.3 : 0.15, color: isHeader(x.type) ? (x.params?.existing ? colors.existing : colors.newWork) : FIX });
      if (isHeader(x.type)) continue;
      const cx = cs.reduce((t, c) => t + c[0], 0) / cs.length, cy = cs.reduce((t, c) => t + c[1], 0) / cs.length;
      const name = x.type === 'waterMeter' ? '量水器' : waterSheetName(x);
      later.push(() => placer.place(around(cx, cy, [{ s: name, size: 2, color: GRAY }], { gap: 0.5, maxDist: 10 })));
    }
    // 給水（実線）・給湯（一点鎖線）
    for (const s of p.segs) {
      const A = net.nodes[s.a].pos, B = net.nodes[s.b].pos;
      const c = lineColor(s);
      if (Math.hypot(B.x - A.x, B.y - A.y) < 1) {
        // 縦管: 点（立ち上がり・立ち下がり）
        sheet.ops.push({ t: 'circle', cx: X(A.x), cy: Y(A.y), r: 0.6, stroke: c, fill: '#ffffff', lw: 0.25 });
        continue;
      }
      if (s.system === 'hotWater') chainLine(sheet, X(A.x), Y(A.y), X(B.x), Y(B.y), { w: 0.4, color: c, dash: 2.4 });
      else sheet.ops.push({ t: 'line', x1: X(A.x), y1: Y(A.y), x2: X(B.x), y2: Y(B.y), w: 0.4, color: c });
      placer.blockSeg(X(A.x), Y(A.y), X(B.x), Y(B.y), s.id);
    }
    if (first) drawGroundMarks(ctx, doc);
    for (const r of risers) {
      if (!r.floors.some((f) => f.id === p.f.id)) continue;
      const fx = X(r.x), fy = Y(r.y);
      // 下の階の平面に上の階の名前、上の階の平面に下の階の名前と管種口径。間の階は旗だけ
      const fc = r.existing ? colors.existing : colors.newWork;
      placer.block(drawFlag(sheet, fx, fy, fc));
      const other = p.f.id === r.bottom.id ? r.top : p.f.id === r.top.id ? r.bottom : undefined;
      if (other) later.push(() => placer.place(around(fx + 1.2, fy - 2.5, [{ s: other.name, size: 2.4, color: fc }, { s: r.spec, size: 2.4, color: fc }], { gap: 1.8, prefer: [0, 180, -90, 90], leaderColor: GRAY })));
    }
    // 器具の口（赤い点）とバルブ（記号）
    for (const n of Object.values(net.nodes)) {
      if (!p.segs.some((s) => s.a === n.id || s.b === n.id)) continue;
      const x = X(n.pos.x), y = Y(n.pos.y);
      const fx = n.fixtureId ? doc.fixtures[n.fixtureId] : undefined;
      if (n.kind === 'valve') {
        hasValve = true;
        drawSymbol(sheet, 'triangle', x, y, 1, colors.newWork);
        placer.block({ x1: x - 1.3, y1: y - 1.3, x2: x + 1.3, y2: y + 1.3 });
      } else if (fx && !isHeader(fx.type) && fx.id !== boxedMeter) {
        sheet.ops.push({ t: 'circle', cx: x, cy: y, r: 0.55, stroke: colors.newWork, fill: colors.newWork, lw: 0.2 });
        placer.block({ x1: x - 0.8, y1: y - 0.8, x2: x + 0.8, y2: y + 0.8 });
      }
    }
    // 管の文字（曲がりは 1 本にまとめる。器具・バルブ・分かれ目で切る）
    const degree = new Map<string, number>();
    for (const s of p.own) for (const n of [s.a, s.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
    const stops = new Set(Object.values(net.nodes).filter((n) => n.fixtureId || n.kind === 'valve').map((n) => n.id));
    const spec = (s: Segment) => `${drawingMaterial(s.material) || 'HI'}${s.diameter}`;
    const runs = groupRuns(p.own.map((s) => ({ id: s.id, a: s.a, b: s.b, key: `${s.system}|${s.existing ? 'e' : 'n'}|${spec(s)}`, lengthMm: len3d(s.id) })), degree, stops);
    const segById = new Map(p.own.map((s) => [s.id, s]));
    for (const r of runs) {
      const ss = r.ids.map((id) => segById.get(id)!).filter((s) => planLength(net, s) >= 1);
      // 縦管だけ・全長 0.3m に満たない管（器具への立ち上がりなど）は立面図に書く
      if (!ss.length || r.lengthMm < 300) continue;
      const rep = ss.reduce((a, s) => (planLength(net, s) > planLength(net, a) ? s : a));
      const m = { x: (X(net.nodes[rep.a].pos.x) + X(net.nodes[rep.b].pos.x)) / 2, y: (Y(net.nodes[rep.a].pos.y) + Y(net.nodes[rep.b].pos.y)) / 2 };
      const c = lineColor(rep), len = (r.lengthMm / 1000).toFixed(1);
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
        ...spots.flatMap((q, i) => around(q.x, q.y, lines, { gap: 1.2, prefer, leaderColor: GRAY }).map((cd) => ({ ...cd, penalty: cd.penalty + 3 + i * 6 }))),
        ...around(m.x, m.y, lines, { gap: 3, leaderAlways: true, leaderColor: GRAY }).map((cd) => ({ ...cd, penalty: cd.penalty + 50 })),
      ]));
    }
  });
  // 凡例（図に出ているものだけ）
  const hasHot = segs.some((s) => s.system === 'hotWater'), hasWater = segs.some((s) => s.system === 'water'), hasExisting = segs.some((s) => s.existing);
  const rows: { label: string; draw: (x1: number, x2: number, y: number) => void }[] = [];
  if (hasWater) rows.push({ label: '給水', draw: (x1, x2, y) => { sheet.ops.push({ t: 'line', x1, y1: y, x2, y2: y, color: colors.newWork, w: 0.5 }); } });
  if (hasHot) rows.push({ label: '給湯', draw: (x1, x2, y) => chainLine(sheet, x1, y, x2, y, { w: 0.5, color: colors.newWork, dash: 2.4 }) });
  if (hasExisting) rows.push({ label: '既設', draw: (x1, x2, y) => { sheet.ops.push({ t: 'line', x1, y1: y, x2, y2: y, color: colors.existing, w: 0.5 }); } });
  if (intake) rows.push({ label: waterOf(profile).publicPipeLabel, draw: (x1, x2, y) => { if (nanbu) chainLine(sheet, x1, y, x2, y, { w: 0.35 }); else sheet.ops.push({ t: 'line', x1, y1: y, x2, y2: y, w: 0.5 }); } });
  if (hasValve) rows.push({ label: 'バルブ（止水栓）', draw: (x1, x2, y) => drawSymbol(sheet, 'triangle', (x1 + x2) / 2, y, 1.2, colors.newWork) });
  if (risers.length) rows.push({ label: '他の階への立て管', draw: (x1, x2, y) => { drawFlag(sheet, (x1 + x2) / 2 - 1, y + 1.6, colors.newWork); } });
  // 箱の幅は、いちばん長い名前が枠に触れない幅（既定 40mm）
  const legendW = Math.max(40, 22 + Math.max(0, ...rows.map((r) => textWidth(r.label, 2.4))));
  const lx = W - 10 - titleWidth(W) - 10 - legendW, ly = H - 10 - 4 * rows.length - 10;
  placer.block({ x1: lx - 1, y1: ly - 4, x2: lx + legendW + 2, y2: H - 10 }); // 管の文字を凡例に重ねない
  sheet.ops.push({ t: 'text', x: lx, y: ly - 1, s: '凡例', size: 2.4 });
  sheet.ops.push({ t: 'rect', x: lx, y: ly, w: legendW, h: 4 * rows.length + 2, lw: 0.3 });
  rows.forEach((r, i) => {
    const yy = ly + 3 + 4 * i;
    r.draw(lx + 2, lx + 18, yy);
    sheet.ops.push({ t: 'text', x: lx + 20, y: yy + 0.9, s: r.label, size: 2.4 });
  });
  sheet.ops.push({ t: 'text', x: lx, y: ly + 4 * rows.length + 5.5, s: '※単位はmm　管長はm', size: 2.4 });
  // 文字は図形を全部描いてから
  for (const f of [...later, ...last]) f();

  if (placer.collisions > 0) sheet.ops.push({ t: 'text', x: 25, y: H - 14, s: '※ 文字が混み合っています。必要なら手で位置を直してください', size: 2.6, color: WARN });
  const values: Record<string, string> = { '工事名': meta.siteName, '申請地': meta.siteName, '図面名': '給水装置 平面図', '縮尺': `1/${scale}`, '作成日': dateJa(meta.date), ...(meta.titleValues ?? {}) };
  drawTitleBlock(sheet, profile.paper.titleBlockFields.map((f) => ({ label: f, value: values[f] ?? '' })));
  return sheet;
}
