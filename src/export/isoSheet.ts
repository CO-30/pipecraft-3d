/**
 * アイソメ図（立面図・展開図）の描画。配管の等角投影を枠に収め（NO SCALE）、
 * 区間に「管種口径×長さ」、器具に名前と高さ、マスに名前を書く。
 * 給水＝赤の実線、給湯＝赤の一点鎖線（受理された実物の凡例どおり。白黒で刷っても見分けられる）、既設＝青。
 * 排水は 新設＝赤、既設＝青、公共＝黒。
 */
import type { IsoModel } from '../model/isometric';
import { meterNoteLines, waterOf, type MunicipalityProfile } from '../model/municipality';
import { dateJa } from './report';
import { chainLine, drawFrame, drawHeaderBlock, drawSymbol, drawTitleBlock, GRAY, INK, paperSize, sheetToSvg, titleWidth, type Sheet } from './sheet';
import type { SheetMeta } from './profileSheet';
import { alongLine, anywhere, around, LabelPlacer, type LabelLine } from './labelLayout';
import { groupRuns } from '../model/drainRuns';

export type IsoMeta = SheetMeta & { title: string };
export type Box = { x: number; y: number; w: number; h: number };
const NEAR = 16 * 7; // around() の候補のうち 30mm 以内のもの（16 方向 × 距離 7 段）。
// 線にかかる減点の合計は softCap まで。文字どうしの重なり（hardCost）より必ず軽くする
const TALL = 1.5; // 給水の図を縦に伸ばす上限（倍）
const HEADER_HALF = 1.2 * 2.5 + 0.3; // ヘッダー記号（drawSymbol('header')、r=1.2 → 横幅 r×5）の半分＋余白(mm)
/** 床貫通の黒い楕円（実物: 2 階への立ち上がりが床を貫く所）。横長＝床の面を斜めから見た形 */
const SLAB_RX = 1.6, SLAB_RY = 0.8;
function slabEllipse(sheet: Sheet, cx: number, cy: number): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8; pts.push([cx + Math.cos(a) * SLAB_RX, cy + Math.sin(a) * SLAB_RY]); }
  sheet.ops.push({ t: 'poly', pts, close: true, color: INK, fill: INK });
}
/** 給湯器の箱（実物: 機器は立体の箱）。前の下辺は接続口の左右（1 つなら既定の幅）。奥行き・高さは紙の mm */
const BOX_D: [number, number] = [1.3, -0.75], BOX_H = 4, BOX_HALF = 1.6;
export function heaterBox(sheet: Sheet, ports: { x: number; y: number }[], x: number, y: number, color: string): { x1: number; y1: number; x2: number; y2: number } {
  const ps = [...ports].sort((a, b) => a.x - b.x);
  // 接続口が離れていれば、その左右を前の下辺に。近すぎる（箱が細くなる）ときは 2 つの中点を中心に既定の幅
  // 上下に並んだ接続口（前の下辺が縦向き）では箱がつぶれるので、横に離れているときだけ
  const ddx = ps.length >= 2 ? ps.at(-1)!.x - ps[0].x : 0, ddy = ps.length >= 2 ? ps.at(-1)!.y - ps[0].y : 0;
  const wide = ps.length >= 2 && Math.abs(ddx) >= BOX_HALF * 2 && Math.abs(ddy) < Math.abs(ddx);
  const cx = ps.length ? (ps[0].x + ps.at(-1)!.x) / 2 : x, cy = ps.length ? (ps[0].y + ps.at(-1)!.y) / 2 : y;
  const ux = Math.cos(Math.PI / 6), uy = 0.5;
  const P1: [number, number] = wide ? [ps[0].x, ps[0].y] : [cx - ux * BOX_HALF, cy - uy * BOX_HALF];
  const P2: [number, number] = wide ? [ps.at(-1)!.x, ps.at(-1)!.y] : [cx + ux * BOX_HALF, cy + uy * BOX_HALF];
  const up = (q: [number, number]): [number, number] => [q[0], q[1] - BOX_H];
  const back = (q: [number, number]): [number, number] => [q[0] + BOX_D[0], q[1] + BOX_D[1]];
  const faces: [number, number][][] = [
    [P1, P2, up(P2), up(P1)], // 前
    [up(P1), up(P2), back(up(P2)), back(up(P1))], // 上
    [P2, back(P2), back(up(P2)), up(P2)], // 横
  ];
  for (const f of faces) sheet.ops.push({ t: 'poly', pts: f, close: true, color, w: 0.3 });
  const all = faces.flat();
  return { x1: Math.min(...all.map((q) => q[0])) - 0.3, y1: Math.min(...all.map((q) => q[1])) - 0.3, x2: Math.max(...all.map((q) => q[0])) + 0.3, y2: Math.max(...all.map((q) => q[1])) + 0.3 };
}

/** 枠 box に収まるように縮めて描く。戻り値は使った縮尺（mm/mm） */
export function drawIsometric(sheet: Sheet, iso: IsoModel, profile: MunicipalityProfile, box: Box): number {
  const { bounds } = iso;
  const w = Math.max(1, bounds.maxX - bounds.minX), h = Math.max(1, bounds.maxY - bounds.minY);
  const pad = 14; // ラベルの余白(mm)
  const k = Math.max(0.001, Math.min((box.w - pad * 2) / w, (box.h - pad * 2) / h));
  // 給水の図は、縦に余った用紙を使って縦方向だけ伸ばす（NO SCALE。最大 TALL 倍。立ち上がりが長くなり文字を置きやすい）
  const ky = iso.kind === 'water' ? Math.max(k, Math.min(k * TALL, (box.h - pad * 2) / h)) : k;
  const ox = box.x + pad + ((box.w - pad * 2) - w * k) / 2, oy = box.y + pad + ((box.h - pad * 2) - h * ky) / 2;
  const X = (x: number) => ox + (x - bounds.minX) * k, Y = (y: number) => oy + (y - bounds.minY) * ky;
  const colors = profile.colors;
  const lineColor = (l: IsoModel['lines'][number]) => (l.publicMain ? INK : l.existing ? colors.existing : colors.newWork);
  const isHot = (l: IsoModel['lines'][number]) => iso.kind === 'water' && l.system === 'hotWater';
  // 文字は「線・記号を全部描いてから」空いている場所に置く（重なり回避。labelLayout.ts）
  // 給水の図は文字が多いので、引出線が配管・ほかの引出線をまたがない置き方を優先する
  const water = iso.kind === 'water';
  const placer = new LabelPlacer(sheet, { x1: box.x, y1: box.y, x2: box.x + box.w, y2: box.y + box.h }, water ? { leaderCross: 45, textOnSeg: 150, softCap: 20000, hardCost: 100000 } : {});
  const lines = iso.lines.map((l) => ({ l, x1: X(l.x1), y1: Y(l.y1), x2: X(l.x2), y2: Y(l.y2), c: lineColor(l) }));
  for (const q of lines) {
    if (isHot(q.l)) chainLine(sheet, q.x1, q.y1, q.x2, q.y2, { w: 0.5, color: q.c, dash: 2.4 });
    else sheet.ops.push({ t: 'line', x1: q.x1, y1: q.y1, x2: q.x2, y2: q.y2, w: 0.5, color: q.c });
    if (q.l.publicMain) {
      // 配水管の端の切断記号（進行方向に 45° の短い線。実物どおり）
      const L = Math.hypot(q.x2 - q.x1, q.y2 - q.y1) || 1, ux = (q.x2 - q.x1) / L, uy = (q.y2 - q.y1) / L;
      for (const [ex, ey] of [[q.x1, q.y1], [q.x2, q.y2]] as const)
        sheet.ops.push({ t: 'line', x1: ex - (ux - uy) * 0.9, y1: ey - (uy + ux) * 0.9, x2: ex + (ux - uy) * 0.9, y2: ey + (uy + ux) * 0.9, w: 0.35 });
    }
    placer.blockSeg(q.x1, q.y1, q.x2, q.y2, q.l.segId);
  }
  const points = iso.points.map((p) => ({ p, x: X(p.x), y: Y(p.y), c: p.existing ? colors.existing : colors.newWork }));
  for (const { p, x, y, c } of points) {
    if (p.tapping) {
      // サドル分水栓: 丸＋斜線（給水平面図と同じ）
      sheet.ops.push({ t: 'circle', cx: x, cy: y, r: 0.9, stroke: colors.newWork, fill: '#ffffff', lw: 0.3 });
      sheet.ops.push({ t: 'line', x1: x - 0.9, y1: y + 0.9, x2: x + 0.9, y2: y - 0.9, w: 0.3, color: colors.newWork });
    } else if (p.isManhole) sheet.ops.push({ t: 'circle', cx: x, cy: y, r: 1.4, stroke: c, fill: '#ffffff', lw: 0.3 });
    else if (water && p.type === 'waterHeater') {
      placer.block(heaterBox(sheet, (p.ports ?? []).map((q) => ({ x: X(q.x), y: Y(q.y) })), x, y, c));
      continue;
    } else {
      // 記号は器具の種類で選ぶ（ヘッダーは太い横棒）
      const sym = p.type === 'waterHeader' || p.type === 'hotWaterHeader' ? 'header' : (p.type && profile.symbols[p.type]) || 'triangle';
      drawSymbol(sheet, sym, x, y, 1.2, c);
    }
    // ヘッダーの記号は横に長い（太い横棒）ので、その幅ぶん文字を避ける
    const hw = !p.isManhole && (p.type === 'waterHeader' || p.type === 'hotWaterHeader') ? HEADER_HALF : 1.7;
    placer.block({ x1: x - hw, y1: y - 1.7, x2: x + hw, y2: y + 1.7 });
  }
  // 床貫通の黒い楕円（文字を置く前に描いて、文字が載らないようにする）
  for (const m of iso.slabMarks ?? []) {
    const x = X(m.x), y = Y(m.y);
    slabEllipse(sheet, x, y);
    placer.block({ x1: x - SLAB_RX - 0.2, y1: y - SLAB_RY - 0.2, x2: x + SLAB_RX + 0.2, y2: y + SLAB_RY + 0.2 });
  }
  // 器具・マスの名前（高さは名前の下の行）。記号のすぐ横が空いていなければ離して引出線
  for (const { p, x, y, c } of points) {
    if (water && p.valve) continue; // バルブは記号と凡例で示す（1 個ごとに文字を書かない）
    // 器具英字（糸満市・八重瀬町）は名前の上の行に太字で（水理計算書の器具の記号と同じ）
    const label: LabelLine[] = p.isManhole ? [{ s: p.label, size: 2.2, color: profile.paper.acceptedStyle && iso.kind === 'drain' ? INK : c }] : [...(p.letter ? [{ s: p.letter, size: 2.6, color: INK, bold: true }] : []), { s: p.label, size: 2.2, color: INK }, ...(p.sub ? [{ s: p.sub, size: 2.2, color: INK }] : []), ...(p.height !== undefined && !(profile.paper.acceptedStyle && iso.kind === 'drain') ? [{ s: p.height, size: 2, color: GRAY }] : [])];
    placer.place(around(x, y, label, { gap: 2, prefer: p.isManhole ? [45, 0, -45] : [0, -45, 45], leaderColor: GRAY }));
  }
  // 管種口径×長さ: 長い線から順に、線に沿って書く。文字より短い線は横に出して引出線
  // 南風原町の書き方: 桝どうしの本管は「VU100×1.6」、器具からの枝は 長さ／口径 の 2 段（線の横）
  const stacked = iso.kind === 'drain' && profile.profileTable.manholeText === 'naikeiFuka';
  // 枝は、器具・桝の無い曲がり（2 本だけがつながる点）で続く同じ口径の管を 1 本として、長さの合計を 1 か所に書く
  // 給水は全部の管を同じようにまとめる（分岐・器具・バルブ・口径や管種が変わる所で切る）
  const runLen = new Map<string, number>(), skip = new Set<string>();
  if (stacked || water) {
    const branch = lines.filter((q) => (water || !q.l.main) && q.l.spec && q.l.a && q.l.b);
    const degree = new Map<string, number>();
    for (const q of iso.lines) for (const n of [q.a, q.b]) if (n) degree.set(n, (degree.get(n) ?? 0) + 1);
    const runs = groupRuns(branch.map((q) => ({ id: q.l.segId, a: q.l.a!, b: q.l.b!, key: water ? `${q.l.spec}|${q.l.system}|${q.l.existing ? 1 : 0}` : q.l.spec!, lengthMm: q.l.lenMm ?? 0 })), degree, new Set([...iso.points.map((p) => p.nodeId), ...(water ? iso.fixed ?? [] : [])]));
    const bySeg = new Map(lines.map((q) => [q.l.segId, q]));
    for (const r of runs) {
      // 長さの合計は、いちばん長く描かれる線の横に 1 回だけ
      const rep = r.ids.map((id) => bySeg.get(id)!).reduce((m, q) => (Math.hypot(q.x2 - q.x1, q.y2 - q.y1) > Math.hypot(m.x2 - m.x1, m.y2 - m.y1) ? q : m));
      runLen.set(rep.l.segId, r.lengthMm);
      for (const id of r.ids) if (id !== rep.l.segId) skip.add(id);
    }
  }
  for (const q of [...lines].sort((a, b) => Math.hypot(b.x2 - b.x1, b.y2 - b.y1) - Math.hypot(a.x2 - a.x1, a.y2 - a.y1))) {
    if (skip.has(q.l.segId)) continue;
    if (q.l.publicMain) {
      // 配水管の名前は大きめの 2 行（実物: 「市配水管」「HIVPφ50」）
      const two: LabelLine[] = [{ s: waterOf(profile).publicPipeLabel, size: 3 }, { s: q.l.spec ?? '', size: 3 }];
      const mx = (q.x1 + q.x2) / 2, my = (q.y1 + q.y2) / 2;
      placer.place(around(mx, my, two, { gap: 2.5, prefer: [-90, 90, -45, 45, 0, 180] }), { ignoreSeg: q.l.segId });
      continue;
    }
    if (stacked && !q.l.main && q.l.spec && q.l.len) {
      const len = runLen.has(q.l.segId) ? (runLen.get(q.l.segId)! / 1000).toFixed(1) : q.l.len;
      const two: LabelLine[] = [{ s: len, size: 2.2, color: INK }, { s: q.l.spec, size: 2.2, color: INK }];
      const mx = (q.x1 + q.x2) / 2, my = (q.y1 + q.y2) / 2;
      placer.place(around(mx, my, two, { gap: 1.5, prefer: [-90, 90, -45, 45, 0, 180] }).concat(around(mx, my, two, { gap: 4, prefer: [-90, 90, -45, 45], leaderAlways: true, leaderColor: GRAY }).map((c) => ({ ...c, penalty: c.penalty + 100 }))), { ignoreSeg: q.l.segId });
      continue;
    }
    // まとめた管は長さの合計を書く。0.05m に満たない（「×0.0」になる）管には書かない
    const sum = water && q.l.spec ? runLen.get(q.l.segId) : undefined;
    if (sum !== undefined && sum < 50) continue;
    const label: LabelLine = { s: sum !== undefined ? `${q.l.spec}×${(sum / 1000).toFixed(1)}` : q.l.label, size: 2.2, color: profile.paper.acceptedStyle && iso.kind === 'drain' ? INK : q.c };
    const mx = (q.x1 + q.x2) / 2, my = (q.y1 + q.y2) / 2;
    placer.place([
      ...alongLine(q.x1, q.y1, q.x2, q.y2, label),
      // 給水の図は引出線をなるべく遠くまで伸ばさない（遠い文字はどの管のものか追えない）。30mm より先は、近くに置けないときだけ
      ...around(mx, my, [label], { gap: 2.5, prefer: [-90, 90, -45, 45], leaderAlways: true }).map((c, i) => ({ ...c, penalty: c.penalty + 100 + (water && i >= NEAR ? 200 : 0) })),
    ], { ignoreSeg: q.l.segId, ...(water ? { fallback: () => anywhere(mx, my, label, { x1: box.x, y1: box.y, x2: box.x + box.w, y2: box.y + box.h }) } : {}) });
  }
  return k;
}

function legend(sheet: Sheet, iso: IsoModel, profile: MunicipalityProfile, x: number, y: number) {
  // 図に出ている色だけ
  const hasExisting = iso.lines.some((l) => l.existing) || iso.points.some((p) => p.existing);
  const hasHot = iso.lines.some((l) => l.system === 'hotWater');
  const items: [string, string][] = iso.kind === 'water'
    ? [['給水', profile.colors.newWork] as [string, string], ...(hasHot ? [['給湯', profile.colors.newWork] as [string, string]] : []), ...(hasExisting ? [['既設', profile.colors.existing] as [string, string]] : []), ...(iso.lines.some((l) => l.publicMain) ? [[waterOf(profile).publicPipeLabel, INK] as [string, string]] : [])]
    : [['新設', profile.colors.newWork], ...(hasExisting ? [['既設', profile.colors.existing] as [string, string]] : [])];
  // 給水の図はバルブを記号だけで描くので、凡例で説明する
  const valve = iso.kind === 'water' ? iso.points.find((p) => p.valve) : undefined;
  const slab = iso.kind === 'water' && !!iso.slabMarks?.length;
  const rows = items.length + (valve ? 1 : 0) + (slab ? 1 : 0);
  sheet.ops.push({ t: 'rect', x, y, w: 40, h: 4 * rows + 5, lw: 0.3 });
  sheet.ops.push({ t: 'text', x: x + 1, y: y + 3, s: '凡例', size: 2.2, color: GRAY });
  items.forEach(([label, color], i) => {
    const yy = y + 6 + 4 * i;
    if (label === '給湯') chainLine(sheet, x + 2, yy, x + 12, yy, { w: 0.5, color, dash: 2.4 });
    else sheet.ops.push({ t: 'line', x1: x + 2, y1: yy, x2: x + 12, y2: yy, color, w: 0.5 });
    if (color === INK && iso.kind === 'water') for (const ex of [x + 2, x + 12]) sheet.ops.push({ t: 'line', x1: ex - 0.7, y1: yy + 0.7, x2: ex + 0.7, y2: yy - 0.7, w: 0.35 }); // 配水管: 端の切断記号（白黒でも給水と見分く）
    sheet.ops.push({ t: 'text', x: x + 14, y: yy + 0.9, s: label, size: 2.2 });
  });
  if (valve) {
    const yy = y + 6 + 4 * items.length;
    drawSymbol(sheet, 'triangle', x + 7, yy, 1.2, valve.existing ? profile.colors.existing : profile.colors.newWork);
    sheet.ops.push({ t: 'text', x: x + 14, y: yy + 0.9, s: 'バルブ（止水栓）', size: 2.2 });
  }
  if (slab) {
    const yy = y + 6 + 4 * (items.length + (valve ? 1 : 0));
    slabEllipse(sheet, x + 7, yy);
    sheet.ops.push({ t: 'text', x: x + 14, y: yy + 0.9, s: '床貫通', size: 2.2 });
  }
  sheet.ops.push({ t: 'text', x, y: y + 4 * rows + 8.5, s: '※単位はmm 管長はm', size: 2, color: GRAY });
  // 器具英字の説明（図に出ている記号だけ。2 行に分けて表題欄へはみ出さない）
  const has = (f: (l: string) => boolean) => iso.points.some((p) => p.letter !== undefined && f(p.letter));
  const parts = [has((l) => !['W', 'X', 'Z'].includes(l)) && 'A,B,C…:器具', has((l) => l === 'W') && 'W:量水器', has((l) => l === 'X') && 'X:ヘッダー', has((l) => l === 'Z') && 'Z:分水栓'].filter((t): t is string => !!t);
  if (parts.length) {
    parts[0] = `※${parts[0]}`;
    [parts.slice(0, 2), parts.slice(2)].filter((r) => r.length).forEach((r, i) => sheet.ops.push({ t: 'text', x, y: y + 4 * rows + 11.5 + 3 * i, s: r.join(' '), size: 2, color: GRAY }));
  }
}

/** 1 枚もの（給水の立面図（展開図）など） */
export function renderIsoSheet(iso: IsoModel, profile: MunicipalityProfile, meta: IsoMeta): Sheet {
  const sheet: Sheet = { ...paperSize(profile.paper), ops: [] };
  drawFrame(sheet);
  sheet.ops.push({ t: 'text', x: 25, y: 27, s: meta.title, size: 6, bold: true });
  const headerBottom = drawHeaderBlock(sheet, profile.paper.headerFields, { '縮尺': 'NO SCALE' }, 22);
  if (!profile.paper.headerFields.length) sheet.ops.push({ t: 'text', x: sheet.width - 25, y: 27, s: 'NO SCALE', size: 3, anchor: 'end', color: GRAY });
  const titleH = 7 * profile.paper.titleBlockFields.length + 6;
  // メーター部材の注記枠（自治体の文言。実物どおり 1 行ずつ罫線の箱。右上）
  const meterLines = iso.intake ? meterNoteLines(profile, iso.intake.serviceDiameter) : [];
  let noteBottom = headerBottom;
  if (meterLines.length) {
    const ROW = 5.2, NOTE = 3.2;
    const noteTop = Math.max(headerBottom + 4, 30); // 受付番号の帯が無い様式では右上の「NO SCALE」の下から
    const boxW = Math.max(...meterLines.map((s) => s.length)) * NOTE + 6; // 等幅近似で十分（右寄せの箱）
    meterLines.forEach((s, i) => {
      const x = sheet.width - 25 - boxW, y = noteTop + ROW * i;
      sheet.ops.push({ t: 'rect', x, y, w: boxW, h: ROW, lw: 0.25 });
      sheet.ops.push({ t: 'text', x: x + boxW / 2, y: y + ROW * 0.72, s, size: NOTE, anchor: 'middle' });
    });
    noteBottom = noteTop + ROW * meterLines.length;
  }
  const top = Math.max(32, noteBottom + 4);
  const box = { x: 25, y: top, w: sheet.width - 50, h: sheet.height - top - titleH - 30 };
  drawIsometric(sheet, iso, profile, box);
  sheet.content = box;
  legend(sheet, iso, profile, sheet.width - 10 - titleWidth(sheet.width) - 45, sheet.height - 10 - titleH - 20);
  const values: Record<string, string> = { '工事名': meta.siteName, '申請地': meta.siteName, '図面名': meta.title, '縮尺': 'NO SCALE', '作成日': dateJa(meta.date), ...(meta.titleValues ?? {}) };
  drawTitleBlock(sheet, profile.paper.titleBlockFields.map((f) => ({ label: f, value: values[f] ?? '' })));
  return sheet;
}

export const renderIsoSvg = (iso: IsoModel, profile: MunicipalityProfile, meta: IsoMeta): string => sheetToSvg(renderIsoSheet(iso, profile, meta));
export { legend as drawIsoLegend };
