/**
 * 下敷きの図面から取り出した「建物の中の線」（壁・柱・建具・階段・設備・家具。文字や通り芯などは planRead/floorArt.ts で消してある）。
 * 下敷きの画素の座標で持つので、下敷きを動かす・縮尺を直すと一緒に動く。給水・排水の平面図と画面の平面図の下図に使う。
 */
import type { Vec2 } from './building';
import { pxToWorld, type Underlay } from './underlay';

/** 線 1 本は [x, y, dx, dy, dx, dy, …]（1/10 画素の整数。2 点目からは前の点との差）。保存を軽くするため */
export type FloorArt = { thin: number[][]; bold: number[][]; /** 残した文字（階段の段の番号・UP・PS）。x, y は中心、h は文字の高さ（1/10 画素） */ marks?: { x: number; y: number; h: number; s: string }[]; /** 図面から読んだ器具の種類と位置（1/10 画素）。その場所にある器具は、図面の線がそのまま形になる */ fx?: { t: string; x: number; y: number }[] };
/** 1 枚に残す点の上限（これより多い図面は、線を使わず壁と器具の形を描く） */
export const MAX_ART_POINTS = 80_000;

const U = 10;
export function encodeLine(pts: readonly (readonly number[])[]): number[] {
  const out: number[] = [];
  let px = 0, py = 0;
  for (const [x, y] of pts) { const X = Math.round(x * U), Y = Math.round(y * U); out.push(X - px, Y - py); px = X; py = Y; }
  return out;
}
export function decodeLine(l: readonly number[]): Vec2[] {
  const out: Vec2[] = [];
  let x = 0, y = 0;
  for (let i = 0; i + 1 < l.length; i += 2) { x += l[i]; y += l[i + 1]; out.push({ x: x / U, y: y / U }); }
  return out;
}

export type WorldArt = { thin: Vec2[][]; bold: Vec2[][]; marks: { x: number; y: number; /** 文字の高さ(mm) */ h: number; s: string }[]; fx: { t: string; x: number; y: number }[] };
const worlds = new WeakMap<FloorArt, { key: string; w: WorldArt }>();

/** その階の下図の線（図面座標 mm）。無ければ undefined */
export function floorArtOf(underlays: Record<string, Underlay> | undefined, floorId: string): WorldArt | undefined {
  const u = Object.values(underlays ?? {}).find((v) => v.floorId === floorId && v.art);
  if (!u?.art) return undefined;
  const key = [u.center.x, u.center.y, u.mmPerPx, u.rotation, u.widthPx, u.heightPx].join(), memo = worlds.get(u.art);
  if (memo?.key === key) return memo.w;
  const line = (l: number[]) => decodeLine(l).map((p) => pxToWorld(u, p));
  const w = { thin: u.art.thin.map(line), bold: u.art.bold.map(line), marks: (u.art.marks ?? []).map((m) => ({ ...pxToWorld(u, { x: m.x / U, y: m.y / U }), h: (m.h / U) * u.mmPerPx, s: m.s })), fx: (u.art.fx ?? []).map((f) => ({ t: f.t, ...pxToWorld(u, { x: f.x / U, y: f.y / U }) })) };
  worlds.set(u.art, { key, w });
  return w;
}

const paths = new WeakMap<object, string>();
/** 画面用: 下敷きの画素の座標の SVG の道（1 本にまとめる。描き直しのたびに作らない） */
export function artPath(lines: readonly number[][]): string {
  let d = paths.get(lines);
  if (d === undefined) paths.set(lines, d = lines.map((l) => `M${l[0] / U} ${l[1] / U}l${l.slice(2).map((v) => v / U).join(' ')}`).join(''));
  return d;
}
