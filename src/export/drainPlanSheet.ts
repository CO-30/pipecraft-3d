/**
 * 排水設備 平面図（申請用、A3 横）。南風原町で受理された実物（2026-11-18 入手）の書き方に合わせる:
 * - 各階の平面（壁・器具）を並べ（上の階を左）、排水を 新設＝赤・既設＝青 で重ねる
 * - 桝は ○ に「① H=410」（縦断図の NO.n と同じ番号。落差は H=600-1280）、公共は「既設公共汚水桝 H=1100」
 * - 桝どうしの本管は「VU100×1.6」（長さは縦断図と同じ水平の長さ）、器具からの枝は「VU50」「1.2」の 2 段（曲がりは 1 本にまとめる）
 * - 敷地の高さの点は「GL±0」「GL−900」を □ で囲む。凡例の箱と「※単位はmm 管長はm」、表題欄は 申請地・申請者・指定工事店
 * 建物の平面の下敷き（取り込んだ図面）は描かない（縮尺・向きの合わない画像を申請図面に混ぜないため）。壁と器具の外形を描く。
 */
import type { Doc } from '../model/doc';
import type { Floor } from '../model/building';
import { FIXTURE_CATALOG, fixtureCorners, isManhole, type Fixture } from '../model/fixtures';
import type { MunicipalityProfile } from '../model/municipality';
import { isDrain, planLength } from '../model/slope';
import { drawingMaterial } from '../model/materials';
import { groupRuns } from '../model/drainRuns';
import { dateJa } from './report';
import { SCALES } from './drawingPdf';
import { around, LabelPlacer, textWidth, type LabelLine } from './labelLayout';
import { drawGroundMarks, drawNorthArrow, drawSiteLines, NORTH_REACH, sitePoints, siteShapes } from './planSite';
import { drawFrame, drawTitleBlock, GRAY, INK, PAPER_MM, titleWidth, WARN, type Sheet } from './sheet';
import { drawLegendBox, type SheetMeta } from './profileSheet';
import { fitColumn, type FloorArrange } from './planFloors';
import { fixtureShape, SHAPE_W, WALL_W, wallOutline } from './waterSymbols';
import { floorArtOf } from '../model/floorArt';
import { drawFloorArt, fixtureDrawn, wallDrawn } from './floorArtDraw';

export type DrainPlanMeta = SheetMeta & {
  /** 1 階と 2 階の並び（doc.site.planFloors。給水平面図と同じ）。受理図の書き方のときだけ使う。省略＝自動（縦に収まれば縦） */
  floors?: FloorArrange;
  /** 建物の中（doc.site.waterPlanInside。給水平面図と同じ設定）。受理図の書き方のときだけ使う */
  inside?: 'drawing' | 'walls' | 'blank';
  /** 桝の点の ID → 図に書く文字（isoManholeLabels。縦断図と同じ番号）。無ければ桝の種類名と深さ */
  manholeLabels?: Record<string, string>;
};

const WALL = '#6b7280';
/** 自動の並びで縦にするのは、この縮尺まで（給水平面図と同じ） */
const COLUMN_MAX = 150;
/** 排水の口がある器具だけ描く（メーター・タンク・電気などは排水の平面図に要らない） */
const hasDrainPort = (t: Fixture['type']) => !isManhole(t) && FIXTURE_CATALOG[t].ports.some((p) => isDrain(p.system));
const FIX = '#9ca3af';
/** 受理図の平面図の器具の呼び方（手で付けた名前が先） */
const SHEET_NAME: Partial<Record<Fixture['type'], string>> = { kitchen: '流し台', bathtub: 'UB', washbasin: '洗面台' };
export const drainSheetName = (f: Fixture) => f.params?.label?.trim() || SHEET_NAME[f.type] || FIXTURE_CATALOG[f.type].label;
/** z がこの階か（最下階より下＝床下・地中は最下階に含める） */
const onFloor = (b: Doc['building'], f: Floor, z: number) => {
  if (!b.floors.length) return true; // 階が無い工事は全部を 1 枚に
  const first = b.floors[0]?.id === f.id, last = b.floors.at(-1)?.id === f.id;
  return (first || z >= f.elevation - 1) && (last || z < f.elevation + f.height - 1);
};

type Box = { minX: number; minY: number; maxX: number; maxY: number };

/** 図に何も無ければ undefined（排水の配管が無い） */
export function renderDrainPlanSheet(doc: Doc, profile: MunicipalityProfile, meta: DrainPlanMeta): Sheet | undefined {
  const b = doc.building, net = doc.network;
  const segs = Object.values(net.segments).filter((s) => isDrain(s.system) && net.nodes[s.a] && net.nodes[s.b]);
  if (!segs.length) return undefined;
  const [W, H] = PAPER_MM.A3;
  const sheet: Sheet = { width: W, height: H, ops: [] };
  drawFrame(sheet);
  const colors = profile.colors;
  const floors = b.floors.length ? b.floors : [{ id: '_', name: '1階', elevation: 0, height: 3000 } as Floor];

  // 階ごとの範囲（壁・器具・排水）。1 階は外の桝・公共桝・敷地の高さの点を含む
  type FloorPlan = { f: Floor; box: Box; segs: typeof segs; shapes: { x: number; y: number }[][] };
  const plans: FloorPlan[] = [];
  // 受理図（夢設備）の平面図は図名・縮尺を書かない（表題欄と凡例だけ）。文字は黒で、線だけ色分け
  const accepted = !!profile.paper.acceptedStyle;
  // 受理図の書き方: 建物の中は給水平面図と同じ（取り込んだ図面の線を下図に。図面に無い壁・器具だけ 2 本線と形で補う）
  const inside = accepted ? meta.inside ?? doc.site?.waterPlanInside ?? 'drawing' : 'walls', blank = inside === 'blank';
  const artOf = (floorId: string) => (inside === 'drawing' ? floorArtOf(doc.underlays, floorId) : undefined);
  for (const f of floors) {
    const pts: { x: number; y: number }[] = [];
    for (const w of Object.values(b.walls)) if (w.floorId === f.id) pts.push(b.corners[w.a], b.corners[w.b]);
    for (const x of Object.values(doc.fixtures)) if (x.floorId === f.id && hasDrainPort(x.type)) pts.push(...fixtureCorners(x));
    const fs = segs.filter((s) => onFloor(b, f, net.nodes[s.a].pos.z) || onFloor(b, f, net.nodes[s.b].pos.z));
    for (const s of fs) pts.push(net.nodes[s.a].pos, net.nodes[s.b].pos);
    if (f.id === floors[0].id) for (const g of doc.site?.groundPoints ?? []) pts.push(g);
    // 敷地境界と道路（道路の向こう側まで）も 1 階の図に入れる
    if (f.id === floors[0].id) pts.push(...sitePoints(doc));
    if (!pts.length) continue;
    const reach = [...(artOf(f.id)?.thin ?? []), ...(artOf(f.id)?.bold ?? [])].flat();
    let drawnBox: { x: number; y: number }[] | undefined;
    if (reach.length) {
      const rx = reach.map((q) => q.x), ry = reach.map((q) => q.y), [x1, y1, x2, y2] = [Math.min(...rx), Math.min(...ry), Math.max(...rx), Math.max(...ry)];
      drawnBox = [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }, { x: x1, y: y1 }];
      pts.push(...drawnBox);
    }
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    plans.push({ f, box: { minX: Math.min(...xs) - 1200, minY: Math.min(...ys) - 1200, maxX: Math.max(...xs) + 1200, maxY: Math.max(...ys) + 1200 }, segs: fs, shapes: [
      ...Object.values(b.walls).filter((w) => w.floorId === f.id).map((w) => [b.corners[w.a], b.corners[w.b]]),
      ...fs.map((s) => [net.nodes[s.a].pos, net.nodes[s.b].pos]),
      ...(f.id === floors[0].id ? siteShapes(doc) : []),
      ...(drawnBox ? [drawnBox] : []),
    ] });
  }
  if (!plans.length) return undefined;
  const titleH = 7 * profile.paper.titleBlockFields.length + 6;
  const area = { x: 20, y: 30, w: W - 40, h: H - 30 - 12 - titleH - 4 };
  const GAP = 12;
  const totalW = plans.reduce((t, p) => t + (p.box.maxX - p.box.minX), 0);
  const maxH = Math.max(...plans.map((p) => p.box.maxY - p.box.minY));
  const rowScale = SCALES.find((n) => n >= 50 && totalW / n + GAP * (plans.length - 1) <= area.w && maxH / n <= area.h) ?? SCALES[SCALES.length - 1];
  // 受理図の書き方: 1 階と 2 階の並びを選べる（給水平面図と同じ設定 doc.site.planFloors）。縦は 2 階を 1 階のすぐ下に
  const legendW = 50, legendH = 26, titleTop = H - 10 - 7 * profile.paper.titleBlockFields.length;
  const legendCol = { x: W - 14 - legendW, y: titleTop - legendH - 6 };
  const reserved = [{ x1: legendCol.x - 3, y1: legendCol.y - 3, x2: W, y2: H }, { x1: W - 10 - titleWidth(W) - 3, y1: titleTop - 3, x2: W, y2: H }];
  const VGAP = 6;
  const colFit = (n: number) => fitColumn(plans.map((p) => p.box), n, { x1: 12, y1: 12, x2: W - 12, y2: H - 12 }, reserved, VGAP, plans.map((p) => p.shapes));
  const colScale = accepted && plans.length > 1 && meta.floors !== 'row' ? SCALES.find((n) => n >= 50 && colFit(n)) : undefined;
  const column = colScale !== undefined && (meta.floors === 'column' || colScale <= Math.max(COLUMN_MAX, rowScale));
  const scale = column ? colScale : rowScale;
  const origin: { x: number; y: number }[] = [];
  if (column) {
    origin.push(...colFit(scale)!);
    // fitColumn は各階の左端を実寸の x のまま並べる（同じ x が紙の上でも同じ横位置。1 階からの立て管が 2 階の同じ位置）
    const x0 = Math.min(...plans.map((p) => p.box.minX)), x1 = Math.max(...plans.map((p) => p.box.maxX));
    const hs = plans.reduce((t, p) => t + (p.box.maxY - p.box.minY) / scale, 0) + VGAP * (plans.length - 1);
    sheet.content = { x: Math.min(...origin.map((o) => o.x)) - 8, y: origin[0].y - 10, w: (x1 - x0) / scale + 16, h: hs + 20 };
  } else {
    // 上の階を左に（南風原町の実物の並び）
    plans.reverse();
    const used = totalW / scale + GAP * (plans.length - 1);
    let cursor = area.x + Math.max(0, (area.w - used) / 2);
    sheet.content = { x: cursor - 8, y: area.y + (area.h - maxH / scale) / 2 - 10, w: used + 16, h: maxH / scale + 20 };
    for (const p of plans) { origin.push({ x: cursor, y: area.y + (area.h - (p.box.maxY - p.box.minY) / scale) / 2 }); cursor += (p.box.maxX - p.box.minX) / scale + GAP; }
  }

  if (!accepted) {
    sheet.ops.push({ t: 'text', x: 25, y: 22, s: '平面図', size: 6, bold: true });
    sheet.ops.push({ t: 'text', x: 25 + textWidth('平面図', 6) + 4, y: 22, s: `S=1/${scale}`, size: 3, color: GRAY });
  }
  const ink = (c: string) => (accepted ? INK : c);

  // 受理図の書き方: 文字を管の線に載せない（給水平面図と同じ重み）
  const placer = new LabelPlacer(sheet, { x1: 11, y1: 26, x2: W - 11, y2: H - 11 }, profile.paper.acceptedStyle ? { textOnSeg: 150, leaderCross: 12, softCap: 900, hardCost: 5000 } : undefined);
  // 方位記号（敷地で北の向きを入れたときだけ）: 右上の余白
  drawNorthArrow(sheet, placer, doc.site?.north, W - 16 - NORTH_REACH, 21);
  if (column) for (const r of reserved) placer.block(r);
  const later: (() => void)[] = [];
  for (const [pi, p] of plans.entries()) {
    const { x: ox, y: oy } = origin[pi];
    const X = (x: number) => ox + (x - p.box.minX) / scale, Y = (y: number) => oy + (p.box.maxY - y) / scale; // 北（y が大きい方）が紙の上（画面の平面図と同じ向き）
    // 階の名前（図の下）
    later.push(() => placer.place(around((X(p.box.minX) + X(p.box.maxX)) / 2, Y(p.box.minY) - 2, [{ s: p.f.name, size: 3.2 }], { gap: 0, prefer: [90, -90] })));
    // 敷地境界（一点鎖線）と道路（1 階の図だけ。planSite.ts）
    const ctx = { sheet, placer, later, X, Y };
    if (p.f.id === floors[0].id) drawSiteLines(ctx, doc);
    // 受理図の書き方: 壁は実際の厚みの 2 本線（給水平面図と同じ）
    const art = accepted ? artOf(p.f.id) : undefined;
    if (accepted) {
      const walls = Object.values(b.walls).filter((w) => w.floorId === p.f.id && (!blank || w.kind === 'exterior')).map((w) => ({ a: b.corners[w.a], b: b.corners[w.b], t: w.thickness }));
      if (art) drawFloorArt(sheet, placer, art, X, Y, scale);
      for (const [A, B] of wallOutline(walls)) placer.blockSeg(X(A.x), Y(A.y), X(B.x), Y(B.y));
      for (const [A, B] of wallOutline(art ? walls.filter((w) => !wallDrawn(art, w)) : walls)) sheet.ops.push({ t: 'line', x1: X(A.x), y1: Y(A.y), x2: X(B.x), y2: Y(B.y), w: WALL_W, color: INK });
    }
    // 壁（芯の線を厚さの分だけ太く）
    for (const w of Object.values(b.walls)) {
      if (accepted || w.floorId !== p.f.id) continue;
      const A = b.corners[w.a], B = b.corners[w.b];
      sheet.ops.push({ t: 'line', x1: X(A.x), y1: Y(A.y), x2: X(B.x), y2: Y(B.y), w: Math.max(0.25, Math.min(0.7, (w.thickness / scale) * 0.5)), color: WALL });
      placer.blockSeg(X(A.x), Y(A.y), X(B.x), Y(B.y));
    }
    // 器具の外形と名前（小さく灰色）
    for (const x of Object.values(doc.fixtures)) {
      if (x.floorId !== p.f.id || !hasDrainPort(x.type)) continue;
      const cs = fixtureCorners(x).map((c) => [X(c.x), Y(c.y)] as [number, number]);
      // 空白のときは器具の形を描かない（名前だけ）。下図に描かれている器具は形を重ねない
      const drawn = blank || (!!art && fixtureDrawn(art, fixtureCorners(x), x.type));
      const shape = !accepted ? { outline: true, lines: [] } : drawn ? { outline: false, lines: [] } : fixtureShape(x.type);
      if (shape.outline) sheet.ops.push({ t: 'poly', pts: [...cs, cs[0]], w: accepted ? SHAPE_W : 0.15, color: FIX });
      // 受理図の書き方: 器具の形（便器・流し台など。奥行き 0 が壁の側）
      for (const l of shape.lines) {
        const [c0, c1, , c3] = fixtureCorners(x);
        sheet.ops.push({ t: 'poly', pts: l.map(([u, v]) => { const w = 1 - v; return [X(c0.x + (c1.x - c0.x) * u + (c3.x - c0.x) * w), Y(c0.y + (c1.y - c0.y) * u + (c3.y - c0.y) * w)] as [number, number]; }), w: SHAPE_W, color: FIX });
      }
      const cx = cs.reduce((t, c) => t + c[0], 0) / cs.length, cy = cs.reduce((t, c) => t + c[1], 0) / cs.length;
      later.push(() => placer.place(around(cx, cy, [accepted ? { s: drainSheetName(x), size: 2.4 } : { s: FIXTURE_CATALOG[x.type].label, size: 2, color: GRAY }], { gap: 0.5, maxDist: 10 })));
    }
    // 排水の管
    for (const s of p.segs) {
      const A = net.nodes[s.a].pos, B = net.nodes[s.b].pos;
      const c = s.existing ? colors.existing : colors.newWork;
      if (Math.hypot(B.x - A.x, B.y - A.y) < 1) {
        // 縦管: 点（立ち上がり・立ち下がり）
        sheet.ops.push({ t: 'circle', cx: X(A.x), cy: Y(A.y), r: 0.7, stroke: c, fill: '#ffffff', lw: 0.25 });
        continue;
      }
      sheet.ops.push({ t: 'line', x1: X(A.x), y1: Y(A.y), x2: X(B.x), y2: Y(B.y), w: 0.45, color: c });
      placer.blockSeg(X(A.x), Y(A.y), X(B.x), Y(B.y), s.id);
    }
    // 敷地の高さ（1 階の図だけ）: □ で囲んだ GL±0
    if (p.f.id === floors[0].id) drawGroundMarks(ctx, doc);
    // 桝と器具の口
    for (const n of Object.values(net.nodes)) {
      const fx = n.fixtureId ? doc.fixtures[n.fixtureId] : undefined;
      if (!fx || !p.segs.some((s) => s.a === n.id || s.b === n.id)) continue;
      const x = X(n.pos.x), y = Y(n.pos.y);
      if (isManhole(fx.type)) {
        if (p.f.id !== floors[0].id) continue;
        const c = fx.params?.existing ? colors.existing : colors.newWork;
        const r = Math.max(1.4, (fx.params?.diameter ?? (fx.type.startsWith('public') ? undefined : profile.drainDesign?.manholeDiameter) ?? 300) / scale / 2 + 0.6);
        sheet.ops.push({ t: 'circle', cx: x, cy: y, r, stroke: c, fill: '#ffffff', lw: 0.35 });
        // 落差桝: ○ に短い縦棒（実物の記号）
        if ((n.dropIn ?? 0) > 50) sheet.ops.push({ t: 'line', x1: x, y1: y - r - 0.9, x2: x, y2: y + r + 0.9, w: 0.3, color: c });
        placer.block({ x1: x - r - 0.3, y1: y - r - 1, x2: x + r + 0.3, y2: y + r + 1 });
        const label = meta.manholeLabels?.[n.id] ?? `${FIXTURE_CATALOG[fx.type].label}`;
        // 受理図: 番号と深さは 2 段（「①」の下に「H＝410」、公共は「既設公共汚水桝」の下に「H＝1.100」）
        const parts = accepted ? label.split(' ') : [label];
        later.unshift(() => placer.place(around(x, y, parts.map((t) => ({ s: t, size: 2.6, color: ink(c) })), { gap: r + 0.6, prefer: [-90, -45, -135, 45, 135, 90], leaderAlways: false, leaderColor: GRAY })));
      } else {
        sheet.ops.push({ t: 'circle', cx: x, cy: y, r: 0.8, stroke: colors.newWork, fill: '#ffffff', lw: 0.25 });
        placer.block({ x1: x - 1, y1: y - 1, x2: x + 1, y2: y + 1 });
      }
    }
    // 管の文字: 桝どうしは「VU100×1.6」、枝は「VU50」「1.2」の 2 段（曲がりは 1 本にまとめる）
    const isMhNode = (id: string) => { const n = net.nodes[id]; const fx = n?.fixtureId ? doc.fixtures[n.fixtureId] : undefined; return !!fx && isManhole(fx.type); };
    const flat = p.segs.filter((s) => planLength(net, s) >= 1);
    const spec = (s: (typeof segs)[number]) => `${drawingMaterial(s.material) || 'VU'}${s.diameter}`;
    const mains = flat.filter((s) => isMhNode(s.a) && isMhNode(s.b));
    const degree = new Map<string, number>();
    for (const s of p.segs) for (const n of [s.a, s.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
    const stops = new Set(Object.values(net.nodes).filter((n) => n.fixtureId).map((n) => n.id));
    const len3d = (s: (typeof segs)[number]) => { const A = net.nodes[s.a].pos, B = net.nodes[s.b].pos; return Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z); };
    // 縦管（同じ点の上下）も枝の長さに入れる（立面図の長さと合わせる）
    const runs = groupRuns(p.segs.filter((s) => !(isMhNode(s.a) && isMhNode(s.b))).map((s) => ({ id: s.id, a: s.a, b: s.b, key: spec(s), lengthMm: len3d(s) })), degree, stops);
    const segById = new Map(p.segs.map((s) => [s.id, s]));
    const mid = (s: (typeof segs)[number]) => ({ x: (X(net.nodes[s.a].pos.x) + X(net.nodes[s.b].pos.x)) / 2, y: (Y(net.nodes[s.a].pos.y) + Y(net.nodes[s.b].pos.y)) / 2 });
    for (const s of mains) {
      const c = s.existing ? colors.existing : colors.newWork;
      const m = mid(s);
      const l: LabelLine = { s: `${spec(s)}×${(planLength(net, s) / 1000).toFixed(1)}`, size: 2.6, color: ink(c) };
      later.push(() => placer.place([...around(m.x, m.y, [l], { gap: 1.2, prefer: [-90, 90] }), ...around(m.x, m.y, [l], { gap: 3, prefer: [-90, 90, -45, 45], leaderAlways: true, leaderColor: GRAY }).map((cd) => ({ ...cd, penalty: cd.penalty + 50 }))], { ignoreSeg: s.id }));
    }
    for (const r of runs) {
      const ss = r.ids.map((id) => segById.get(id)!).filter((s) => planLength(net, s) >= 1);
      if (!ss.length) continue;
      const rep = ss.reduce((a, s) => (planLength(net, s) > planLength(net, a) ? s : a));
      const m = mid(rep);
      const two: LabelLine[] = [{ s: r.key, size: 2.4 }, { s: (r.lengthMm / 1000).toFixed(1), size: 2.4 }];
      later.push(() => placer.place([...around(m.x, m.y, two, { gap: 1, prefer: [0, 180, -90, 90] }), ...around(m.x, m.y, two, { gap: 3, leaderAlways: true, leaderColor: GRAY }).map((cd) => ({ ...cd, penalty: cd.penalty + 50 }))], { ignoreSeg: rep.id }));
    }
  }
  // 文字は図形を全部描いてから（桝の名前 → 管 → 器具・GL・階の名前の順）
  for (const f of later) f();

  // 凡例・表題欄
  if (profile.paper.legend === 'box') { if (column) drawLegendBox(sheet, profile, legendCol.x, legendCol.y); else drawLegendBox(sheet, profile, W - 10 - titleWidth(W) - 50, H - 10 - 26); }
  else sheet.ops.push({ t: 'text', x: 25, y: H - 10 - titleH, s: '凡例: 赤＝新設・増設　青＝既設　黒＝公共下水道　※単位はmm 管長はm', size: 2.4, color: GRAY });
  if (placer.collisions > 0) sheet.ops.push({ t: 'text', x: 25, y: H - 14, s: '※ 文字が混み合っています。必要なら手で位置を直してください', size: 2.6, color: WARN });
  const values: Record<string, string> = { '工事名': meta.siteName, '図面名': '排水設備 平面図', '縮尺': `1/${scale}`, '作成日': dateJa(meta.date), ...(meta.titleValues ?? {}) };
  drawTitleBlock(sheet, profile.paper.titleBlockFields.map((f) => ({ label: f, value: values[f] ?? '' })));
  return sheet;
}
