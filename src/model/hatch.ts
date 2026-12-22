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

/** 図面の文字（図面座標 mm）から点検口の位置。area があればその中だけ。同じ所（1m 以内）の重複は 1 つに */
export function readHatches(texts: { x: number; y: number; s: string }[], area?: { x0: number; x1: number; y0: number; y1: number }): Vec2[] {
  const out: Vec2[] = [];
  for (const t of texts) {
    if (!isHatchText(t.s)) continue;
    if (area && (t.x < area.x0 || t.x > area.x1 || t.y < area.y0 || t.y > area.y1)) continue;
    if (out.some((p) => Math.hypot(p.x - t.x, p.y - t.y) < 1000)) continue;
    out.push({ x: Math.round(t.x), y: Math.round(t.y) });
  }
  return out;
}

/** 点検口のメモを置く（同じ階のすぐ近く 1m 以内にもうあれば置かない） */
export function addHatchNotes(doc: Doc, floorId: string, pts: Vec2[]): Doc {
  let cur = doc;
  for (const p of pts) {
    if (hatchesOn(cur, floorId).some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1000)) continue;
    cur = addNote(cur, { floorId, x: p.x, y: p.y, text: HATCH_TEXT, under: true }).doc;
  }
  return cur;
}

/** その階の点検口（メモの文字が点検口のもの） */
export function hatchesOn(doc: Pick<Doc, 'notes'>, floorId: string): Vec2[] {
  return Object.values(doc.notes ?? {}).filter((n) => n.floorId === floorId && isHatchText(n.text)).map((n) => ({ x: n.x, y: n.y }));
}
