/**
 * 「図面から自動で3Dにする」: 選んだ PDF（平面図・基礎伏図・立面図…）を読み、建物と下敷きを作る。
 * 読み取りは端末の中だけで行う（通信しない）。
 */
import type { Building, Vec2 } from '../model/building';
import { newId } from '../model/id';
import type { FloorArt } from '../model/floorArt';
import { MAX_UNDERLAYS_TOTAL, type Underlay } from '../model/underlay';
import { buildFromSheets, PlanReadError, type ImportReport, type PlacedCandidate, type PlanPlacement, type SheetInput, type SiteResult } from '../model/planRead/assemble';
import { floorArtFor } from '../model/planRead/floorArt';
import { classifySheet, toWorldX, toWorldY } from '../model/planRead/sheet';
import { openPdf } from './pdf';
import { MAX_TEXT_PAGES, readVectorPages } from './pdfVector';

/**
 * 図面 1 枚を下に敷く中心と回転。配置図を回して合わせたとき（turn）は、回した紙の中心（元の紙の中心と同じ点）に置き、
 * 図面の画像を逆向き（world は y が上なので、紙の時計回り q° は反時計回りの −q°）に回す
 */
export function sheetPlacement(p: Pick<PlanPlacement, 'toWorld' | 'turn'>, widthPt: number, heightPt: number): { center: Vec2; rotation: number } {
  const [w, h] = p.turn === 90 || p.turn === 270 ? [heightPt, widthPt] : [widthPt, heightPt];
  return { center: { x: toWorldX(p.toWorld, w / 2), y: toWorldY(p.toWorld, h / 2) }, rotation: p.turn ? 360 - p.turn : 0 };
}

export type PlanSetImport = { building: Building; designGL?: number; underlays: Record<string, Underlay>; fixtures: PlacedCandidate[]; report: ImportReport; site?: SiteResult; hatches?: Vec2[]; shafts?: Vec2[] };
/** 配置図の下敷きの濃さ。平面図と乗算で重ねるので、道路・敷地境界が読める濃さにする（2026-11-29、以前は 0.3） */
const SITE_UNDERLAY_OPACITY = 0.45;
/** 一度に読む枚数の上限（ページ数の合計） */
export const MAX_PLAN_PAGES = 40;

const baseName = (n: string) => n.replace(/\.[^.]+$/, '');

/** PDF の中身（名前とバイト列）→ 読み取りに渡す図面。精度の測定（src/bench）でも同じ読み方をするため分けてある。lib: pdf.js（Node で使うとき） */
export async function readPlanInputs(files: { name: string; data: ArrayBuffer }[], lib?: unknown) {
  const inputs: SheetInput[] = [];
  const source: { data: ArrayBuffer; page: number }[] = [];
  const failed: string[] = [], skipped: string[] = [], textOnly: string[] = [], unread: string[] = [];
  for (const f of files) {
    try {
      const data = f.data;
      const info: { total?: number } = {};
      const room = MAX_PLAN_PAGES - inputs.length;
      if (room <= 0) { skipped.push(f.name); continue; }
      // 図面一式の PDF: 平面図・基礎伏図・立面図・断面図・配置図だけ線を読む（図面リスト・仕様書・日影図などは文字だけ）
      const pages = await readVectorPages(data, lib, room, (texts) => ['plan', 'foundation', 'elevation', 'section', 'site', 'unknown'].includes(classifySheet(texts, f.name).kind), info);
      // 文字も読まなかったページ（多すぎる分）は知らせる
      if (info.total && info.total > pages.length) unread.push(`${f.name} の p${pages.length + 1}〜p${info.total}（${info.total - pages.length} ページ）`);
      const off = pages.map((p, i) => (p.skipped ? i + 1 : 0)).filter(Boolean);
      if (off.length) textOnly.push(`${f.name} の ${off.length} ページ（p${off.join('・')}）`);
      pages.forEach((page, i) => {
        if (page.skipped) return; // 線を読まなかったページ（図面リスト・仕様書・日影図など）は渡さない
        inputs.push({ name: pages.length > 1 ? `${baseName(f.name)} p${i + 1}` : baseName(f.name), page });
        source.push({ data, page: i + 1 });
      });
    } catch {
      failed.push(f.name);
    }
  }
  return { inputs, source, failed, skipped, textOnly, unread };
}

export async function importPlanSet(files: File[]): Promise<PlanSetImport> {
  const read: { name: string; data: ArrayBuffer }[] = [];
  const unreadable: string[] = [];
  for (const f of files) {
    try { read.push({ name: f.name, data: await f.arrayBuffer() }); } catch { unreadable.push(f.name); }
  }
  const { inputs, source, failed: notPdf, skipped, textOnly, unread } = await readPlanInputs(read);
  const failed = [...unreadable, ...notPdf];
  if (!inputs.length) throw new PlanReadError(failed.length ? `PDF を開けませんでした（${failed.join('、')}）。PDF のファイルを選んでください` : '図面の PDF を選んでください');
  const r = buildFromSheets(inputs);
  const report: ImportReport = { ...r.report, check: [...r.report.check, ...failed.map((n) => `${n} は PDF として開けなかったので使っていません`), ...(skipped.length ? [`一度に読めるのは ${MAX_PLAN_PAGES} ページまでです。${skipped.join('、')} は読んでいません`] : []),
    ...(textOnly.length ? [`図面リスト・仕様書・日影図・展開図など、壁を読まない図面は飛ばしました: ${textOnly.join('、')}`] : []),
    ...(unread.length ? [`ページが多いため ${MAX_TEXT_PAGES} ページ目までしか読んでいません: ${unread.join('、')}。平面図などが後ろにあれば、その PDF を分けて選んでください`] : [])],
    // 確からしさ: 開けなかった・読まなかった PDF は「読めなかった」、飛ばした図面はお知らせ
    levels: [...r.report.check.map((_, i) => r.report.levels?.[i] ?? 'mid'), ...failed.map(() => 'low' as const), ...(skipped.length ? ['low' as const] : []), ...(textOnly.length ? ['info' as const] : []), ...(unread.length ? ['low' as const] : [])] };

  // 読み取った平面図を下に敷く（読み違いを見比べて直せるように、器具の位置も見えるように）
  const underlays: Record<string, Underlay> = {};
  let total = 0;
  for (const p of r.plans) {
    try {
      const doc = await openPdf(source[p.index].data.slice(0));
      try {
        const raster = await doc.render(source[p.index].page, undefined, inputs[p.index].page.turn ?? 0);
        if (total + raster.src.length > MAX_UNDERLAYS_TOTAL) throw new Error('too big');
        total += raster.src.length;
        const { widthPt, heightPt, texts } = inputs[p.index].page;
        // 建物の中の線（壁・建具・階段・設備）。読めなくても下敷きは敷く
        let art: FloorArt | undefined;
        if (r.report.sheets[p.index]?.kind === 'plan' && !p.site) {
          try { art = floorArtFor(await doc.strokes(source[p.index].page, inputs[p.index].page.turn ?? 0), texts, p, r.building, r.fixtures, raster.widthPx / widthPt); } catch { /* 線が無ければ壁と器具の形を描く */ }
        }
        const id = newId('u');
        underlays[id] = {
          id, floorId: p.floorId, kind: 'pdf', label: `${inputs[p.index].name}（${p.scaleLabel ?? `1/${p.scale}`}）`,
          src: raster.src, widthPx: raster.widthPx, heightPx: raster.heightPx,
          ...sheetPlacement(p, widthPt, heightPt),
          mmPerPx: (p.toWorld.k * widthPt) / raster.widthPx, opacity: p.site ? SITE_UNDERLAY_OPACITY : 0.5, scaled: true, paperMmPerPx: raster.paperMmPerPx,
          // 建物の中は隠し、道路・敷地だけ見せる（壁・器具は読み取ったものを描くので、図面の中身は要らない）
          ...(/基礎/.test(inputs[p.index].name) ? {} : { hideInside: true }), ...(art ? { art } : {}), // 基礎伏図は床下で中の立上りを見るので隠さない
        };
      } finally {
        doc.destroy();
      }
    } catch {
      report.check.push(`${inputs[p.index].name} を下に敷けませんでした（壁は読み取れています）`);
      report.levels?.push('mid');
    }
  }
  return { building: r.building, designGL: r.designGL, underlays, fixtures: r.fixtures, report, ...(r.site ? { site: r.site } : {}), ...(r.hatches ? { hatches: r.hatches } : {}), ...(r.shafts ? { shafts: r.shafts } : {}) };
}
