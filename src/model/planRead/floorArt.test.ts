import { describe, expect, it } from 'vitest';
import { addFloor, addWall, emptyBuilding } from '../building';
import { decodeLine } from '../floorArt';
import { floorArtFor, inkOnly, keptTexts, pickFloorArt, type PStroke } from './floorArt';
import type { PText } from './sheet';

// 作り物の図面: 1/100。紙の 1pt = 35.28mm。残す範囲は紙の (0,0)〜(300,200)
const K = (25.4 / 72) * 100, t = { ox: 0, oy: 200, k: K }, keep = { x1: 0, y1: 0, x2: 300, y2: 200 };
const s = (pts: [number, number][], w = 0.3, color = '#000000'): PStroke => ({ pts, w, color });
const line = (x1: number, y1: number, x2: number, y2: number, w?: number, c?: string) => s([[x1, y1], [x2, y2]], w, c);
const circle = (cx: number, cy: number, r: number, w?: number) => s(Array.from({ length: 25 }, (_, i): [number, number] => [cx + r * Math.cos((i / 24) * 2 * Math.PI), cy + r * Math.sin((i / 24) * 2 * Math.PI)]), w);
const box = (x: number, y: number, w: number, h: number) => s([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
const text = (str: string, x: number, y: number, h = 6): PText => ({ s: str, x, y, h });
const pick = (art: PStroke[], texts: PText[] = [], taps?: { x: number; y: number }[]) => pickFloorArt(art, texts, t, keep, taps);
const has = (out: PStroke[], x: PStroke) => out.some((o) => o.pts.length === x.pts.length && o.pts.every((p, i) => p[0] === x.pts[i][0] && p[1] === x.pts[i][1]));
/** 破線（一直線の短い線の列） */
const dashes = (x1: number, y1: number, x2: number, y2: number, on = 2, off = 1) => {
  const L = Math.hypot(x2 - x1, y2 - y1), u = [(x2 - x1) / L, (y2 - y1) / L], out: PStroke[] = [];
  for (let d = 0; d < L; d += on + off) { const e = Math.min(L, d + on); out.push(line(x1 + u[0] * d, y1 + u[1] * d, x1 + u[0] * e, y1 + u[1] * e)); }
  return out;
};
const wall = line(20, 20, 280, 20, 0.6);

describe('建築の平面図から、下図に残す線を選ぶ（受理された実物の消し方）', () => {
  it('色の付いた線と、黒い図の中の薄い灰の線は消す。全部が灰の図面は灰を残す', () => {
    const red = line(0, 50, 100, 50, 0.3, '#ff0000'), gray = line(0, 60, 100, 60, 0.3, '#a0a0a0'), dark = line(0, 70, 100, 70, 0.3, '#303030');
    expect(inkOnly([wall, dark, red, gray])).toEqual([wall, dark]);
    expect(inkOnly([gray, gray, red])).toEqual([gray, gray]);
    const white = line(0, 80, 100, 80, 0.3, '#ffffff'); // 下の線を隠す白い線を黒で描かない・灰の数に入れない
    expect(inkOnly([gray, white])).toEqual([gray]);
    expect(inkOnly([wall, gray, white, white, white])).toEqual([wall]);
  });
  it('壁・建具の開き・器具の線は残し、建物の外へ出る線（通り芯・寸法線）は消す', () => {
    const arc = s(Array.from({ length: 12 }, (_, i): [number, number] => [100 + 20 * Math.cos((i / 11) * 1.57), 100 + 20 * Math.sin((i / 11) * 1.57)]));
    const bowl = circle(150, 100, 6), grid = line(120, -40, 120, 240, 0.1);
    const out = pick([wall, arc, bowl, grid]);
    for (const x of [wall, arc, bowl]) expect(has(out, x)).toBe(true);
    expect(has(out, grid)).toBe(false);
  });
  it('部屋の名前の枠は消し、文字の無い同じ大きさの四角（物入れ・洗濯機）は残す', () => {
    const named = box(60, 60, 30, 9), plain = box(60, 120, 30, 9);
    const out = pick([wall, named, plain], [text('洋室', 75, 64.5)]);
    expect(has(out, named)).toBe(false);
    expect(has(out, plain)).toBe(true);
  });
  it('建具の番号の丸は、番号と仕切りの線ごと消す。文字の無い丸（排水口など）は残す', () => {
    const mark = circle(60, 60, 7), chord = line(53, 60, 67, 60), drain = circle(120, 60, 7);
    const out = pick([wall, mark, chord, drain], [text('AW', 60, 57, 4), text('3', 60, 63, 4)]);
    expect(has(out, mark)).toBe(false);
    expect(has(out, chord)).toBe(false);
    expect(has(out, drain)).toBe(true);
  });
  it('黒丸の付いた引出線は消す', () => {
    const dot = circle(80, 80, 0.6), leader = s([[80, 80], [100, 60], [130, 60]]);
    const out = pick([wall, dot, leader]);
    expect(out).toHaveLength(1);
  });
  it('文字の下を通る引出線（黒丸なし）と、開く向きの矢印は消す。階段の上がる矢印は残す', () => {
    const leader = s([[80, 80], [95, 66], [120, 66]]), slide = s([[60, 120], [90, 120], [86, 118]]);
    const up = line(200, 100, 200, 60), barbs = [line(200, 60, 198, 64), line(200, 60, 202, 64)];
    const out = pick([wall, leader, slide, up, ...barbs], [text('床下点検口', 108, 62)]);
    expect(has(out, leader)).toBe(false);
    expect(has(out, slide)).toBe(false);
    expect(out).toHaveLength(1 + 2); // 壁と、階段の矢印（続けて描かれた軸と片方の矢じりは 1 本につながる）
    expect(out.flatMap((o) => o.pts).filter(([x, y]) => y === 64 && (x === 198 || x === 202))).toHaveLength(2);
  });
  it('換気扇（丸の中に羽根の丸が 2 つ）と、天井の換気口（200mm の破線の四角）は消す', () => {
    const fan = [circle(100, 100, 4), circle(98.2, 100, 1.8), circle(101.8, 100, 1.8)];
    const z = 200 / K, vent = [...dashes(150, 100, 150 + z, 100, 1.2, 0.6), ...dashes(150 + z, 100, 150 + z, 100 + z, 1.2, 0.6), ...dashes(150 + z, 100 + z, 150, 100 + z, 1.2, 0.6), ...dashes(150, 100 + z, 150, 100, 1.2, 0.6)];
    expect(pick([wall, ...fan, ...vent])).toHaveLength(1);
  });
  it('床のタイルの目地は消し、階段の段（1 列だけの並び）と畳は残す', () => {
    const tile: PStroke[] = [];
    // 300 角の目地: 横は通しの線、縦は 1 枚ごとに切れた線
    const z = 300 / K, x0 = 40, y0 = 60;
    for (let r = 0; r <= 6; r++) tile.push(line(x0, y0 + r * z, x0 + 8 * z, y0 + r * z, 0.1));
    for (let r = 0; r < 6; r++) for (let c = 1; c < 8; c++) tile.push(line(x0 + c * z, y0 + r * z, x0 + c * z, y0 + (r + 1) * z, 0.1));
    const steps = Array.from({ length: 13 }, (_, i) => line(160 + i * 7, 100, 160 + i * 7, 125, 0.1));
    const tatami = [line(160, 40, 212, 40, 0.1), line(160, 66, 212, 66, 0.1), line(186, 40, 186, 66, 0.1)];
    // 目地の端から隣の部屋へ伸びる、同じ太さの台の線
    const counter = line(x0 + 8 * z, y0 + 2 * z, x0 + 8 * z + 45, y0 + 2 * z, 0.1), counter2 = line(x0 + 8 * z + 45, y0 + 2 * z, x0 + 8 * z + 45, y0 + 6 * z, 0.1);
    const out = pick([wall, counter2, ...tile, ...steps, ...tatami, counter]);
    expect(tile.filter((l) => has(out, l))).toHaveLength(0);
    for (const l of [...steps, ...tatami, counter2]) expect(has(out, l)).toBe(true);
  });
  it('点検口（破線の四角と斜めの破線）は消し、破線の家具（斜めの無い四角）は残す', () => {
    const rect = (x: number, y: number, w: number, h: number) => [...dashes(x, y, x + w, y), ...dashes(x + w, y, x + w, y + h), ...dashes(x + w, y + h, x, y + h), ...dashes(x, y + h, x, y)];
    const hatch = [...rect(60, 60, 17, 17), ...dashes(60, 60, 77, 77)], bed = rect(140, 60, 28, 56);
    const out = pick([wall, ...hatch, ...bed]);
    const inside = (o: PStroke, x1: number, y1: number, x2: number, y2: number) => o.pts.every(([x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2);
    expect(out.filter((o) => inside(o, 59, 59, 78, 78))).toHaveLength(0);
    expect(out.filter((o) => inside(o, 139, 59, 169, 117))).toHaveLength(bed.length);
  });
  it('水栓柱の丸は、水栓のある所だけ消す（配管の記号で描き直すため）', () => {
    const a = circle(60, 100, 2), b = circle(200, 100, 2);
    const out = pick([wall, a, b], [], [{ x: 61, y: 101 }]);
    expect(has(out, a)).toBe(false);
    expect(has(out, b)).toBe(true);
  });
  it('文字は UP・DN・PS と、続いて並ぶ階段の番号だけ残す。離れた所の建具の番号は残さない', () => {
    const steps = [3, 4, 5].map((n, i) => text(String(n), 100 + i * 7, 100));
    const out = keptTexts([text('ＵＰ', 90, 100), ...steps, text('PS', 200, 50), text('10', 120, 60), text('LDK', 150, 150), text('4', 400, 100)], K, keep).map((q) => q.s);
    expect(out).toEqual(['UP', '3', '4', '5', 'PS']);
  });
  it('階段の無い図面の数字は残さない', () => {
    expect(keptTexts([text('1', 100, 100), text('2', 107, 100)], K, keep)).toEqual([]);
  });
});

describe('線の多い図面', () => {
  it('折れ線が 4 万本あっても固まらない', () => {
    const many = Array.from({ length: 40_000 }, (_, i) => { const x = (i % 200) * 1.4 + 5, y = Math.floor(i / 200) * 0.9 + 5; return s([[x, y], [x + 1, y + 0.3], [x + 0.6, y + 0.8]], 0.1); });
    const at = performance.now();
    expect(pick([wall, ...many]).length).toBeGreaterThan(0);
    expect(performance.now() - at).toBeLessThan(5000);
  }, 60_000);
});

describe('階の下図の線を作る（floorArtFor）', () => {
  const house = () => {
    let b = addFloor(emptyBuilding(), { height: 3000 }).b;
    const f = b.floors[0].id, c = [{ x: 1000, y: 1000 }, { x: 9000, y: 1000 }, { x: 9000, y: 6000 }, { x: 1000, y: 6000 }];
    for (let i = 0; i < 4; i++) b = addWall(b, f, c[i], c[(i + 1) % 4], { kind: 'exterior' }).b;
    return { b, f };
  };
  const px = (x: number) => x / K, py = (y: number) => 200 - y / K;
  it('線が少ない図面（スキャン）は作らない。太い線と細い線に分け、下敷きの画素の座標で持つ', () => {
    const { b, f } = house(), place = { floorId: f, toWorld: t };
    const thick = line(px(1000), py(1000), px(9000), py(1000), 0.6);
    expect(floorArtFor([thick], [], place, b, [], 2)).toBeUndefined();
    const thin = Array.from({ length: 80 }, (_, i) => line(px(2000 + i * 50), py(2000 + (i % 7) * 97), px(2000 + i * 50), py(4500 - (i % 5) * 83), 0.1));
    const art = floorArtFor([thick, ...thin], [], place, b, [], 2)!;
    expect(art.bold).toHaveLength(1);
    expect(art.thin).toHaveLength(80);
    const [p, q] = decodeLine(art.bold[0]);
    expect(p.x).toBeCloseTo(px(1000) * 2, 1);
    expect(q.x).toBeCloseTo(px(9000) * 2, 1);
    expect(p.y).toBeCloseTo(py(1000) * 2, 1);
  });
  it('壁が読めていない階は作らない', () => {
    const b = addFloor(emptyBuilding(), { height: 3000 }).b;
    expect(floorArtFor([], [], { floorId: b.floors[0].id, toWorld: t }, b, [], 2)).toBeUndefined();
  });
});
