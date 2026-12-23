/**
 * 床下点検口（2026-12-22 ユーザー: 「給水のヘッダーは大抵、床下点検口と書かれている部分の周りに置く」）。
 * 点検口は図面・3D のメモ（文字が「床下点検口」）として持つ。メモなので画面で動かせ、申請図面には出ない。
 * 図面の取込で 1 階平面図の「床下点検口」「点検口」「床下収納」の文字から置き、まとめて自動でつなぐときはその周りにヘッダーを置く。
 */
import type { Vec2 } from './building';
import type { Doc } from './doc';
import { addNote } from './notes';

export const HATCH_TEXT = '床下点検口';
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
/** 点検口の文字か（「天井点検口」は床下ではないので除く） */
export const isHatchText = (s: string) => { const t = norm(s); return /床下点検口|床下収納|^点検口$|^床点検口$/.test(t) && !/天井/.test(t); };

type Area = { x0: number; x1: number; y0: number; y1: number };
type At = { x: number; y: number; s: string };
/** 同じ物とみなす距離(mm) */
const SAME_MM = 1000;

/** 図面の文字（図面座標 mm）のうち is に合うものの位置。area があればその中だけ。同じ所（1m 以内）の重複は 1 つに */
export function readPoints(texts: At[], is: (s: string) => boolean, area?: Area): Vec2[] {
  const out: Vec2[] = [];
  for (const t of texts) {
    if (!is(t.s)) continue;
    if (area && (t.x < area.x0 || t.x > area.x1 || t.y < area.y0 || t.y > area.y1)) continue;
    if (out.some((p) => Math.hypot(p.x - t.x, p.y - t.y) < SAME_MM)) continue;
    out.push({ x: Math.round(t.x), y: Math.round(t.y) });
  }
  return out;
}

/** 位置を示すメモ（文字が is に合うもの）を置く（同じ階のすぐ近く 1m 以内にもうあれば置かない） */
export function addPointNotes(doc: Doc, floorId: string, pts: Vec2[], o: { text: string; is: (s: string) => boolean }): Doc {
  let cur = doc;
  for (const p of pts) {
    if (pointNotesOn(cur, floorId, o.is).some((q) => Math.hypot(q.x - p.x, q.y - p.y) < SAME_MM)) continue;
    cur = addNote(cur, { floorId, x: p.x, y: p.y, text: o.text, under: true }).doc;
  }
  return cur;
}

/** その階の、文字が is に合うメモの位置 */
export function pointNotesOn(doc: Pick<Doc, 'notes'>, floorId: string, is: (s: string) => boolean): Vec2[] {
  return Object.values(doc.notes ?? {}).filter((n) => n.floorId === floorId && is(n.text)).map((n) => ({ x: n.x, y: n.y }));
}

/** 図面の文字（図面座標 mm）から点検口の位置 */
export const readHatches = (texts: At[], area?: Area): Vec2[] => readPoints(texts, isHatchText, area);
/** 点検口のメモを置く */
export const addHatchNotes = (doc: Doc, floorId: string, pts: Vec2[]): Doc => addPointNotes(doc, floorId, pts, { text: HATCH_TEXT, is: isHatchText });
/** その階の点検口（メモの文字が点検口のもの） */
export const hatchesOn = (doc: Pick<Doc, 'notes'>, floorId: string): Vec2[] => pointNotesOn(doc, floorId, isHatchText);
