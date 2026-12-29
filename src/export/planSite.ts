/**
 * 申請用の平面図（排水平面図・給水平面図）に共通の、敷地まわりの描き方。
 * 実物（南風原町で受理された排水・給水の平面図）の書き方:
 * - 敷地境界は一点鎖線、辺ごとに「隣地境界線／道路境界線 長さ(m・小数 3 桁)」
 * - 道路は向こう側の線・道路中心線（一点鎖線）・「道路幅員 5,000」・道路名。幅員が無ければ幅員・中心線は書かない
 * - 敷地の高さの点は「GL±0」「GL−900」を □ で囲む
 */
import type { Doc } from '../model/doc';
import { edgeLength, roadLines } from '../model/site';
import { alongLine, around, LabelPlacer, textWidth, type LabelLine } from './labelLayout';
import { chainLine, GRAY, type Sheet } from './sheet';

/** 敷地境界・道路の線と文字（白黒でも濃く見える灰） */
export const SITE = '#374151';
export const fmtGL = (gl: number) => (Math.abs(gl) < 1 ? 'GL±0' : `GL${gl > 0 ? '+' : '−'}${Math.abs(Math.round(gl))}`);

/** 図 1 つぶんの描く先（X・Y は 実寸 mm → 用紙 mm。later は「図形を全部描いてから置く文字」） */
export type PlanCtx = { sheet: Sheet; placer: LabelPlacer; later: (() => void)[]; X: (x: number) => number; Y: (y: number) => number };

/** 敷地境界が 3 点以上あればその多角形 */
export const boundaryOf = (doc: Doc) => (doc.site?.boundary && doc.site.boundary.length >= 3 ? doc.site.boundary : undefined);

/** 図の範囲に入れる敷地の点（境界と、道路の向こう側の線） */
export function sitePoints(doc: Doc): { x: number; y: number }[] {
  const bnd = boundaryOf(doc);
  if (!bnd) return [];
  const pts = [...bnd];
  for (const r of doc.site?.roads ?? []) { const g = roadLines(bnd, r); if (g?.far) pts.push(...g.far); }
  return pts;
}

/** 敷地境界と道路の線（折れ線。実寸 mm） */
export function siteShapes(doc: Doc): { x: number; y: number }[][] {
  const bnd = boundaryOf(doc);
  if (!bnd) return [];
  return [[...bnd, bnd[0]], ...(doc.site?.roads ?? []).flatMap((r) => { const g = roadLines(bnd, r); return g?.far ? [g.far, g.center!, [g.edge[0], g.far[0]], [g.edge[1], g.far[1]]] : []; })];
}

/** 道路の名前の行: 「法42条1項1号道路 区8-1号線」（実物の書き方）。種類だけ・名前だけのときはそれだけ */
export function roadTitle(r: { name?: string; kind?: string }): string | undefined {
  const t = [r.kind ? `${r.kind}道路` : '', r.name ?? ''].filter(Boolean).join(' ');
  return t || undefined;
}

/**
 * 敷地境界と道路（南部水道企業団で受理された給水平面図の書き方）: 細い黒の実線と角の点、
 * 線に沿って片側に「道路境界線」、反対側に長さ。道路は中心線も実線で、幅の寸法線に「道路幅員」と幅、中心線に沿って道路の種類と名前
 */
export function drawSiteSolid({ sheet, placer, later, X, Y }: PlanCtx, doc: Doc): void {
  const bnd = boundaryOf(doc);
  if (!bnd) return;
  const roads = doc.site?.roads ?? [], INK = '#1f2328', size = 2.2;
  type Line = [number, number, number, number];
  const seg = (a: { x: number; y: number }, b: { x: number; y: number }): Line => [X(a.x), Y(a.y), X(b.x), Y(b.y)];
  // 自分の線に沿って書く文字は、斜めの線でもその線を避けない（id で見分ける）
  const id = (l: Line) => `site:${l.join()}`;
  const line = (l: Line) => { sheet.ops.push({ t: 'line', x1: l[0], y1: l[1], x2: l[2], y2: l[3], w: 0.18, color: INK }); placer.blockSeg(...l, id(l)); };
  const dot = (x: number, y: number) => sheet.ops.push({ t: 'circle', cx: x, cy: y, r: 0.4, fill: INK, stroke: INK, lw: 0.1 });
  /** 線に沿って書く。線が短ければ横に出す */
  const label = (l: Line, s: string) => {
    const t: LabelLine = { s, size, color: INK };
    later.push(() => placer.place([...alongLine(...l, t), ...around((l[0] + l[2]) / 2, (l[1] + l[3]) / 2, [t], { gap: 0.8, maxDist: 25 }).map((c) => ({ ...c, penalty: c.penalty + 200 }))], { ignoreSeg: id(l) }));
  };
  bnd.forEach((A, i) => {
    const l = seg(A, bnd[(i + 1) % bnd.length]);
    line(l);
    dot(l[0], l[1]);
    label(l, roads.some((r) => r.edge === i) ? '道路境界線' : '隣地境界線');
    label(l, (edgeLength(bnd, i) / 1000).toFixed(3));
  });
  for (const r of roads) {
    const g = roadLines(bnd, r);
    if (!g) continue;
    if (!g.far) {
      const nm = roadTitle(r), m = { x: (g.edge[0].x + g.edge[1].x) / 2 + g.out.x * 1500, y: (g.edge[0].y + g.edge[1].y) / 2 + g.out.y * 1500 };
      if (nm) later.push(() => placer.place(around(X(m.x), Y(m.y), [{ s: nm, size, color: INK }], { gap: 0.6, maxDist: 25 })));
      continue;
    }
    const far = seg(...g.far), center = seg(...g.center!);
    line(far);
    line(center);
    // 幅の寸法線は道路の片方の端に 1 本（読み取った幅は 1 つなので、反対の端には書かない）
    const width = seg(g.edge[0], g.far[0]);
    line(width);
    dot(width[2], width[3]);
    label(width, '道路幅員');
    label(width, r.width!.toLocaleString('en-US'));
    if (r.kind) label(center, `${r.kind}道路`);
    if (r.name) label(center, r.name);
    label(center, '道路中心線');
  }
}

/** 敷地境界（一点鎖線）と道路 */
export function drawSiteLines({ sheet, placer, later, X, Y }: PlanCtx, doc: Doc): void {
  const bnd = boundaryOf(doc);
  if (!bnd) return;
  const roads = doc.site?.roads ?? [];
  bnd.forEach((A, i) => {
    const B = bnd[(i + 1) % bnd.length];
    chainLine(sheet, X(A.x), Y(A.y), X(B.x), Y(B.y), { w: 0.25, color: SITE });
    placer.blockSeg(X(A.x), Y(A.y), X(B.x), Y(B.y));
    const mx = (X(A.x) + X(B.x)) / 2, my = (Y(A.y) + Y(B.y)) / 2;
    const l: LabelLine = { s: `${roads.some((r) => r.edge === i) ? '道路境界線' : '隣地境界線'} ${(edgeLength(bnd, i) / 1000).toFixed(3)}`, size: 2.2, color: SITE };
    later.push(() => placer.place(around(mx, my, [l], { gap: 0.8, maxDist: 25, prefer: [-90, 90, 0, 180] })));
  });
  for (const r of roads) {
    const g = roadLines(bnd, r);
    if (!g) continue;
    if (g.far) {
      const [f0, f1] = g.far, [c0, c1] = g.center!;
      sheet.ops.push({ t: 'line', x1: X(f0.x), y1: Y(f0.y), x2: X(f1.x), y2: Y(f1.y), w: 0.25, color: SITE });
      placer.blockSeg(X(f0.x), Y(f0.y), X(f1.x), Y(f1.y));
      chainLine(sheet, X(c0.x), Y(c0.y), X(c1.x), Y(c1.y), { w: 0.13, color: GRAY, dash: 6 });
      const cx = (X(c0.x) + X(c1.x)) / 2, cy = (Y(c0.y) + Y(c1.y)) / 2;
      // 中心線の名前は中心線の端寄り、幅員・道路名は道路の真ん中
      later.push(() => placer.place(around(X(c0.x) + (X(c1.x) - X(c0.x)) * 0.15, Y(c0.y) + (Y(c1.y) - Y(c0.y)) * 0.15, [{ s: '道路中心線', size: 2, color: GRAY }], { gap: 0.6, maxDist: 15, prefer: [-90, 90] })));
      const nm = roadTitle(r);
      const lines: LabelLine[] = [{ s: `道路幅員 ${r.width!.toLocaleString('en-US')}`, size: 2.4, color: SITE }, ...(nm ? [{ s: nm, size: 2.4, color: SITE }] : [])];
      later.push(() => placer.place(around(cx, cy, lines, { gap: 0.6, maxDist: 25 })));
    } else if (roadTitle(r)) {
      const m = { x: (g.edge[0].x + g.edge[1].x) / 2 + g.out.x * 1500, y: (g.edge[0].y + g.edge[1].y) / 2 + g.out.y * 1500 };
      later.push(() => placer.place(around(X(m.x), Y(m.y), [{ s: roadTitle(r)!, size: 2.4, color: SITE }], { gap: 0.6, maxDist: 25 })));
    }
  }
}

/** 敷地の高さ: □ で囲んだ GL±0 */
export function drawGroundMarks({ sheet, placer, later, X, Y }: PlanCtx, doc: Doc): void {
  for (const g of doc.site?.groundPoints ?? []) {
    const l: LabelLine = { s: fmtGL(g.gl), size: 2.4 };
    later.push(() => {
      // 置いた文字を □ で囲む
      const t = placer.place(around(X(g.x), Y(g.y), [l], { gap: 0.6, maxDist: 15 }))?.texts[0];
      if (t) {
        const tw = textWidth(t.s, t.size), x0 = t.anchor === 'middle' ? t.x - tw / 2 : t.anchor === 'end' ? t.x - tw : t.x;
        sheet.ops.push({ t: 'rect', x: x0 - 0.8, y: t.y - t.size * 0.95, w: tw + 1.6, h: t.size * 1.3, lw: 0.2 });
        placer.block({ x1: x0 - 0.8, y1: t.y - t.size * 0.95, x2: x0 + tw + 0.8, y2: t.y + t.size * 0.35 });
      }
    });
  }
}

/** 方位記号の大きさ（mm）: 丸の半径と、丸の中心から「N」までの距離。記号が占める範囲は中心から NORTH_REACH まで */
const NORTH_R = 4.5, NORTH_N = 6.8;
export const NORTH_REACH = 9;

/**
 * 方位記号（○ に黒い矢じり、矢の先に「N」）。north: 真北の向き（紙の上から時計回りの度）。
 * 入っていなければ何も描かない（仮の向きを申請図面に書かない）。白黒でも見えるよう黒い塗り。
 * 置いた範囲は placer に伝え、図の文字が重ならないようにする
 */
export function drawNorthArrow(sheet: Sheet, placer: LabelPlacer, north: number | undefined, cx: number, cy: number): void {
  if (north === undefined || !Number.isFinite(north)) return;
  const a = (north * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a), vx = -uy, vy = ux;
  const P = (t: number, s = 0): [number, number] => [cx + ux * t + vx * s, cy + uy * t + vy * s];
  sheet.ops.push({ t: 'circle', cx, cy, r: NORTH_R, stroke: '#111827', fill: '#ffffff', lw: 0.25 });
  // 矢: 尾から先まで細い線、先の半分は黒く塗った矢じり
  sheet.ops.push({ t: 'line', x1: P(-NORTH_R)[0], y1: P(-NORTH_R)[1], x2: P(NORTH_R)[0], y2: P(NORTH_R)[1], w: 0.25, color: '#111827' });
  sheet.ops.push({ t: 'poly', pts: [P(NORTH_R + 0.8), P(-1.2, 1.6), P(0), P(-1.2, -1.6)], close: true, color: '#111827', fill: '#111827' });
  const size = 3, [nx, ny] = P(NORTH_N);
  sheet.ops.push({ t: 'text', x: nx, y: ny + size * 0.35, s: 'N', size, anchor: 'middle', bold: true });
  placer.block({ x1: cx - NORTH_REACH, y1: cy - NORTH_REACH, x2: cx + NORTH_REACH, y2: cy + NORTH_REACH });
}
