import { describe, expect, it } from 'vitest';
import { detectStrips, WALL_STRIP, type WSeg } from './strips';
import { dropRuled, dropStrayWalls, wallsFromStrips, type WallSpec } from './walls';

describe('dropStrayWalls（家の外の小さな帯の塊）', () => {
  const w = (ax: number, ay: number, bx: number, by: number): WallSpec => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 120, kind: 'interior', openings: [] });
  const house = [w(0, 0, 7280, 0), w(7280, 0, 7280, 5460), w(7280, 5460, 0, 5460), w(0, 5460, 0, 0)];
  it('家の中の短い独立の壁（腰壁など）は残し、家の外 900mm の小さな塊は除く', () => {
    const koshi = w(3000, 2500, 3900, 2500);
    const tag = [w(2000, -900, 2700, -900), w(2000, -1060, 2700, -1060), w(2700, -1060, 2700, -900)];
    const out = dropStrayWalls([...house, koshi, ...tag]);
    expect(out).toContain(koshi);
    expect(out.filter((x) => x.a.y < -500)).toHaveLength(0);
  });
});

/** 壁の両面の線（芯 c、lo〜hi、厚さ 105） */
const hWall = (c: number, lo: number, hi: number): WSeg[] => [-52.5, 52.5].map((d) => ({ x1: lo, y1: c + d, x2: hi, y2: c + d, w: 0.5 }));
const vWall = (c: number, lo: number, hi: number): WSeg[] => [-52.5, 52.5].map((d) => ({ x1: c + d, y1: lo, x2: c + d, y2: hi, w: 0.5 }));
/** 窓（ガラスと枠の 3 本線） */
const sash = (c: number, lo: number, hi: number): WSeg[] => [-50, 0, 30].map((d) => ({ x1: lo, y1: c + d, x2: hi, y2: c + d, w: 0.2 }));

describe('dropRuled（表の罫線）', () => {
  it('同じ幅で 3 段以上積み重なった帯（窓の記号の表の行・階段）は壁にしない', () => {
    const table = [0, 120, 240, 360].map((y) => ({ dir: 'h' as const, c: y, lo: 11080, hi: 11891, t: 120 }));
    const real = { dir: 'h' as const, c: 5000, lo: 0, hi: 7280, t: 105 };
    expect(dropRuled([...table, real])).toEqual([real]);
  });
  it('仕上げの線で厚さがちがう帯が重なった壁は残す', () => {
    let c = 0;
    const layers = [200, 105, 150].map((t) => { c += t / 2; const s = { dir: 'v' as const, c, lo: 0, hi: 2731, t }; c += t / 2; return s; });
    expect(dropRuled(layers)).toHaveLength(3);
  });
  it('2 段まで・幅のちがう帯・離れた帯は残す', () => {
    const two = [0, 120].map((y) => ({ dir: 'h' as const, c: y, lo: 0, hi: 800, t: 120 }));
    const steps = [0, 120, 240].map((y, i) => ({ dir: 'h' as const, c: y + 5000, lo: 0, hi: 800 + i * 300, t: 120 }));
    const apart = [0, 910, 1820].map((x) => ({ dir: 'v' as const, c: x, lo: 0, hi: 800, t: 120 }));
    expect(dropRuled([...two, ...steps, ...apart])).toHaveLength(8);
  });
});

describe('窓と窓の間・角の短い壁（180mm 以下）', () => {
  const read = (segs: WSeg[]) => wallsFromStrips(detectStrips(segs), segs, { stubs: detectStrips(segs, { ...WALL_STRIP, minLen: 90 }) });
  const frame = [...vWall(0, 0, 4000), ...vWall(9000, 0, 4000)];
  it('並んだ 2 つの窓の間の短い壁を挟んで、外壁が 1 本につながり窓が 2 つになる', () => {
    const north = read([...frame, ...hWall(0, 0, 9000), ...hWall(4000, 0, 3000), ...sash(4000, 3000, 4600), ...hWall(4000, 4600, 4770), ...sash(4000, 4770, 6400), ...hWall(4000, 6400, 9000)]).filter((w) => w.a.y === 4000 && w.b.y === 4000);
    expect(north).toHaveLength(1);
    expect(north[0].openings.map((o) => Math.round(o.width))).toEqual([1600, 1630]);
  });
  it('窓が建物の角の柱まで続くとき、外壁は角まで届く', () => {
    const south = read([...frame, ...hWall(0, 0, 8000), ...sash(0, 8000, 8900), ...hWall(0, 8900, 9050)]).filter((w) => w.a.y === 0 && w.b.y === 0);
    expect(south).toHaveLength(1);
    expect(south[0].b.x).toBe(9000);
    expect(south[0].openings).toHaveLength(1);
  });
  it('床の段差・仕上げの境の線（1〜2 本）しか無い所は、短い壁（独立柱）があってもつながない', () => {
    const step = (lo: number, hi: number): WSeg[] => [-60, 60].map((d) => ({ x1: lo, y1: 2000 + d, x2: hi, y2: 2000 + d, w: 0.2 }));
    const mid = read([...frame, ...hWall(0, 0, 9000), ...hWall(4000, 0, 9000), ...hWall(2000, 0, 3000), ...step(3000, 5000), ...hWall(2000, 5000, 5120)]).filter((w) => w.a.y === 2000 && w.b.y === 2000);
    expect(mid.map((w) => [w.a.x, w.b.x])).toEqual([[0, 3000]]);
  });
  it('厚さのちがう短い帯（枠・仕上げの線）は壁の続きにしない', () => {
    const thick = (lo: number, hi: number): WSeg[] => [-90, 90].map((d) => ({ x1: lo, y1: d, x2: hi, y2: d, w: 0.5 }));
    const south = read([...frame, ...hWall(4000, 0, 9000), ...hWall(0, 0, 3000), ...sash(0, 3000, 4600), ...thick(4600, 4750)]).filter((w) => w.a.y === 0 && w.b.y === 0);
    expect(south.map((w) => [w.a.x, w.b.x])).toEqual([[0, 3000]]);
  });
  it('建具の無い所の短い帯（柱の記号など）は壁にもつなぎにも使わない', () => {
    const north = read([...frame, ...hWall(0, 0, 9000), ...hWall(4000, 0, 3000), ...hWall(4000, 4600, 4770), ...hWall(4000, 6400, 9000)]).filter((w) => w.a.y === 4000 && w.b.y === 4000);
    expect(north.map((w) => [w.a.x, w.b.x]).sort((a, b) => a[0] - b[0])).toEqual([[0, 3000], [6400, 9000]]);
  });
});
