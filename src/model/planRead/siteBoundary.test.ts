import { describe, expect, it } from 'vitest';
import { joinCharRuns, readBoundary, type WSeg, type WText } from './siteBoundary';
import { siteArea } from '../site';

/** 作り物の配置図（図面座標 mm）。家は 0〜8000 × 0〜6000 */
const HW = 8000, HD = 6000;
const houseWalls = [[0, 0, HW, 0], [HW, 0, HW, HD], [HW, HD, 0, HD], [0, HD, 0, 0]].map(([x1, y1, x2, y2]) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }));
const seg = (x1: number, y1: number, x2: number, y2: number): WSeg => ({ x1, y1, x2, y2 });
/** 家・軒・屋根・ます・寸法線（境界と取り違えやすい線） */
function houseClutter(): WSeg[] {
  const s: WSeg[] = [];
  for (const o of [-60, 60]) s.push(seg(-o, -o, HW + o, -o), seg(HW + o, -o, HW + o, HD + o), seg(HW + o, HD + o, -o, HD + o), seg(-o, HD + o, -o, -o));
  // 軒の線（家から 600 外。破線）
  for (const [x1, y1, x2, y2] of [[-600, -600, HW + 600, -600], [HW + 600, -600, HW + 600, HD + 600], [HW + 600, HD + 600, -600, HD + 600], [-600, HD + 600, -600, -600]]) s.push(...dashed(x1, y1, x2, y2, 300, 150));
  // 屋根の線（家の中）
  for (let y = 600; y < HD; y += 600) s.push(seg(-600, y, HW + 600, y));
  // ます（□ 150）
  for (const x of [1000, 3000, 5000]) { const y = HD + 1000, h = 75; s.push(seg(x - h, y - h, x + h, y - h), seg(x + h, y - h, x + h, y + h), seg(x + h, y + h, x - h, y + h), seg(x - h, y + h, x - h, y - h)); }
  // 家から境界までの離れの寸法線（境界に直角）
  s.push(seg(HW, 3000, HW + 2000, 3000), seg(4000, 0, 4000, -2500));
  return s;
}
/** 破線（dash の長さ、gap のすき間） */
function dashed(x1: number, y1: number, x2: number, y2: number, dash: number, gap: number): WSeg[] {
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, out: WSeg[] = [];
  for (let t = 0; t < L; t += dash + gap) out.push(seg(x1 + ux * t, y1 + uy * t, x1 + ux * Math.min(L, t + dash), y1 + uy * Math.min(L, t + dash)));
  return out;
}
/** 一点鎖線（長 1200・すき間 200・点 40・すき間 200） */
function chain(x1: number, y1: number, x2: number, y2: number): WSeg[] {
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, out: WSeg[] = [];
  for (let t = 0; t < L; t += 1640) {
    out.push(seg(x1 + ux * t, y1 + uy * t, x1 + ux * Math.min(L, t + 1200), y1 + uy * Math.min(L, t + 1200)));
    if (t + 1400 < L) out.push(seg(x1 + ux * (t + 1400), y1 + uy * (t + 1400), x1 + ux * (t + 1440), y1 + uy * (t + 1440)));
  }
  return out;
}
const ring = (pts: number[][]): WSeg[] => pts.map((p, i) => seg(p[0], p[1], pts[(i + 1) % pts.length][0], pts[(i + 1) % pts.length][1]));
const near = (pts: { x: number; y: number }[], want: number[][], tol = 30) =>
  want.every(([x, y]) => pts.some((p) => Math.abs(p.x - x) < tol && Math.abs(p.y - y) < tol)) && pts.length === want.length;

describe('配置図から敷地境界・道路を読む（readBoundary）', () => {
  it('文字が無くても、家のまわりを囲む長い線を境界にする（軒の線・家の外形・ます・寸法線は使わない）', () => {
    const lot = [[-4000, -2500], [HW + 2000, -2500], [HW + 2000, HD + 2000], [-4000, HD + 2000]];
    const r = readBoundary([...houseClutter(), ...ring(lot)], [], houseWalls)!;
    expect(r).not.toBeNull();
    expect(near(r.pts, lot)).toBe(true);
    expect(r.roads).toEqual([]);
    expect(r.byText).toBe(false);
  });

  it('一点鎖線の境界と「隣地境界線」「道路境界線」の文字: 道路の辺・幅員（6,070）・道路名・敷地面積を読む', () => {
    const lot = [[-3000, -2000], [HW + 4000, -2000], [HW + 4000, HD + 3000], [-3000, HD + 3000]]; // 15000 × 11000 = 165㎡
    const segs = [...houseClutter(), ...lot.flatMap((p, i) => chain(p[0], p[1], lot[(i + 1) % 4][0], lot[(i + 1) % 4][1]))];
    // 道路の向こう側（北へ 6070）
    segs.push(seg(-8000, HD + 3000 + 6070, HW + 9000, HD + 3000 + 6070));
    const texts: WText[] = [
      { x: 4000, y: -1800, s: '隣地境界線' }, { x: HW + 3800, y: 3000, s: '隣地境界線' }, { x: -2800, y: 3000, s: '隣地境界線' },
      { x: 4000, y: HD + 3200, s: '15.000 道路境界線' }, { x: 4000, y: HD + 6000, s: '道路幅員6,070' }, { x: 9000, y: HD + 6000, s: '町道292号' },
      { x: -20000, y: 0, s: '敷地面積 165.00㎡' },
    ];
    const r = readBoundary(segs, texts, houseWalls)!;
    expect(near(r.pts, lot)).toBe(true);
    expect(r.byText).toBe(true);
    expect(r.roads).toHaveLength(1);
    const e = r.roads[0].edge, a = r.pts[e], b = r.pts[(e + 1) % r.pts.length];
    expect(Math.abs(a.y - (HD + 3000)) < 30 && Math.abs(b.y - (HD + 3000)) < 30).toBe(true);
    expect(r.roads[0].width).toBe(6070);
    expect(r.roads[0].name).toBe('町道292号');
    expect(r.areaRead).toBe(165);
    expect(siteArea(r.pts) / 1e6).toBeCloseTo(165, 0);
  });

  it('外壁が窓・出入口で分かれていても、家の幅に収まる軒の線・家の外形を境界にしない', () => {
    const split = [[0, 0, 3000, 0], [3000, 0, HW, 0], [HW, 0, HW, HD], [HW, HD, 4000, HD], [4000, HD, 0, HD], [0, HD, 0, 0]].map(([x1, y1, x2, y2]) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } }));
    const lot = [[-4000, -2500], [HW + 1500, -2500], [HW + 1500, HD + 1200], [-4000, HD + 1200]];
    const r = readBoundary([...houseClutter(), ...ring(lot)], [], split)!;
    expect(near(r.pts, lot)).toBe(true);
  });

  it('斜めの辺のある敷地（角が切れた 5 角形）', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 500], [HW - 1000, HD + 3000], [-3000, HD + 3000]];
    const r = readBoundary([...houseClutter(), ...ring(lot)], [], houseWalls)!;
    expect(near(r.pts, lot)).toBe(true);
  });

  it('境界の文字がある線を、すぐ内側のフェンスの線より優先する', () => {
    const lot = [[-3000, -3000], [HW + 3000, -3000], [HW + 3000, HD + 3000], [-3000, HD + 3000]];
    const fence = seg(-2700, -2700, HW + 2700, -2700);
    const texts: WText[] = [{ x: 4000, y: -3200, s: '隣地境界線' }, { x: HW + 3200, y: 3000, s: '隣地境界線' }, { x: 4000, y: HD + 3200, s: '道路境界線' }, { x: -3200, y: 3000, s: '隣地境界線' }];
    const r = readBoundary([...houseClutter(), ...ring(lot), fence], texts, houseWalls)!;
    expect(near(r.pts, lot)).toBe(true);
  });

  it('境界の文字の付いた線が家から離れていても、手前の文字の無い線（塀・駐車場の線）より優先する（2026-12-23 大底邸: 家の 2m 横の線、境界は 6m 先）', () => {
    const lot = [[-5500, -1000], [HW + 1000, -1000], [HW + 1000, HD + 1000], [-5500, HD + 1000], [-7000, 3000]];
    const fence = seg(-2000, 1000, -2000, HD - 300);
    const texts: WText[] = [{ x: 4000, y: -1200, s: '隣地境界線' }, { x: HW + 1200, y: 3000, s: '隣地境界線' }, { x: 2000, y: HD + 1200, s: '道路境界線' }, { x: -6450, y: 5000, s: '道路境界線' }, { x: -6450, y: 1000, s: '道路境界線' }];
    const r = readBoundary([...houseClutter(), ...ring(lot), fence], texts, houseWalls)!;
    expect(near(r.pts, lot)).toBe(true);
  });

  it('文字の無い自分の敷地の線の先に、道路の向こう側の「道路境界線」があっても、道路を越えて取らない（道路中心線・幅員の文字が間にある）', () => {
    const lot = [[-3000, -3000], [HW + 3000, -3000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const far = seg(-6000, HD + 6000, HW + 6000, HD + 6000); // 道路（幅 4m）の向こう側
    const texts: WText[] = [{ x: 4000, y: -3200, s: '隣地境界線' }, { x: HW + 3200, y: 3000, s: '隣地境界線' }, { x: -3200, y: 3000, s: '隣地境界線' },
      { x: 4000, y: HD + 6200, s: '道路境界線' }, { x: 4000, y: HD + 4000, s: '道路中心線' }, { x: 2000, y: HD + 3500, s: '幅員4.0m' }];
    const r = readBoundary([...houseClutter(), ...ring(lot), far], texts, houseWalls)!;
    expect(near(r.pts, lot)).toBe(true);
  });

  it('幅員の文字が無いとき: 「前面道路」の側の辺を道路にし、道路の向こう側の平行な線（中心線の 2 倍の所）から幅員の目安を測る', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const segs = [...houseClutter(), ...ring(lot), ...chain(-9000, HD + 2000 + 2500, HW + 9000, HD + 2000 + 2500), seg(-9000, HD + 2000 + 5000, HW + 9000, HD + 2000 + 5000)];
    const r = readBoundary(segs, [{ x: 4000, y: HD + 3500, s: '前面道路' }], houseWalls)!;
    expect(r.roads).toHaveLength(1);
    // 線の間隔からは目安だけ（確定の幅員にはしない）
    expect(r.roads[0].width).toBeUndefined();
    expect(r.roads[0].widthGuess).toBe(5000);
    expect(r.widthFromLines).toBe(true);
  });

  it('幅員が文字でも線でも分からなければ、幅員は入れない（仮の値を書かない）', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const r = readBoundary([...houseClutter(), ...ring(lot)], [{ x: 4000, y: HD + 2300, s: '道路境界線' }], houseWalls)!;
    expect(r.roads).toHaveLength(1);
    expect(r.roads[0].width).toBeUndefined();
  });

  it('境界の線が無ければ null（家・軒の線だけで多角形を作らない）', () => {
    expect(readBoundary(houseClutter(), [], houseWalls)).toBeNull();
    expect(readBoundary([], [], houseWalls)).toBeNull();
  });

  it('円や曲線（ドアの開き・文字の線）がたくさんあっても境界を読む（線のまとめが連鎖しない）', () => {
    const lot = [[-4000, -2500], [HW + 2000, -2500], [HW + 2000, HD + 2000], [-4000, HD + 2000]];
    const noise: WSeg[] = [];
    for (let k = 0; k < 200; k++) {
      const cx = -3500 + (k % 20) * 900, cy = -2000 + Math.floor(k / 20) * 900, r = 300;
      // 円ごとに少しずつ回す（いろいろな向きの短い線が混ざる。実物の図面の円弧・文字と同じ）
      const rot = k * 0.00523;
      for (let i = 0; i < 60; i++) { const a = rot + (2 * Math.PI * i) / 60, b = rot + (2 * Math.PI * (i + 1)) / 60; noise.push(seg(cx + r * Math.cos(a), cy + r * Math.sin(a), cx + r * Math.cos(b), cy + r * Math.sin(b))); }
    }
    const r = readBoundary([...houseClutter(), ...ring(lot), ...noise], [], houseWalls)!;
    expect(r).not.toBeNull();
    expect(near(r.pts, lot)).toBe(true);
  });

  it('幅員を線の間隔からしか測れないときは、確定の幅員にせず「線からの目安」として返す（図面に書かない）', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const segs = [...houseClutter(), ...ring(lot), seg(-9000, HD + 2000 + 5000, HW + 9000, HD + 2000 + 5000)];
    const r = readBoundary(segs, [{ x: 4000, y: HD + 2300, s: '道路境界線' }], houseWalls)!;
    expect(r.roads[0].width).toBeUndefined();
    expect(r.roads[0].widthGuess).toBe(5000);
  });

  it('角地: 幅員・道路名の文字は、いちばん近い道路の辺にだけ付ける（もう一方の道路に流用しない）', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const texts: WText[] = [{ x: 4000, y: HD + 2300, s: '道路境界線' }, { x: HW + 3300, y: 3000, s: '道路境界線' }, { x: 4000, y: HD + 4500, s: '道路幅員6,000' }, { x: 2000, y: HD + 4500, s: '市道1号' }];
    const r = readBoundary([...houseClutter(), ...ring(lot)], texts, houseWalls)!;
    expect(r.roads).toHaveLength(2);
    const north = r.roads.find((x) => Math.abs(r.pts[x.edge].y - (HD + 2000)) < 30 && Math.abs(r.pts[(x.edge + 1) % 4].y - (HD + 2000)) < 30)!;
    const east = r.roads.find((x) => x !== north)!;
    expect(north.width).toBe(6000);
    expect(north.name).toBe('市道1号');
    expect(east.width).toBeUndefined();
    expect(east.name).toBeUndefined();
  });

  it('境界の文字の付いた辺の数を返す（平面図から読むときは 2 辺以上の文字を条件にする）', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const r = readBoundary([...houseClutter(), ...ring(lot)], [{ x: 4000, y: HD + 2300, s: '隣地境界線から1m' }], houseWalls)!;
    expect(r.labeledEdges).toBe(1);
  });
  it('実物の配置図（2026-12-22）の書き方: 縦書きで 1 文字ずつの「道路幅員」と離れた数字「6,000」、「区8-1号線」、「建築基準法42条1項1号」', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    // 北の道路: 幅員の文字は縦書き 1 文字ずつ（上から 道・路・幅・員）、数字はその左に縦の寸法として
    const vert = ['道', '路', '幅', '員'].map((c, i) => ({ x: 2000, y: HD + 5200 - i * 300, s: c }));
    const texts: WText[] = [{ x: 4000, y: HD + 2300, s: '道路境界線' }, { x: HW + 3300, y: 3000, s: '道路境界線' },
      ...vert, { x: 1700, y: HD + 4800, s: '6,000' },
      { x: 5000, y: HD + 5000, s: '建築基準法42条1項1号' }, { x: 5000, y: HD + 4600, s: '区8-1号線' },
      // 東の道路: 1 つの文字で「建築基準法42条1項1号区6-2号線」、幅員は「5960」と「道路幅員」が別
      { x: HW + 6000, y: 3000, s: '建築基準法42条1項1号 区6-2号線' }, { x: HW + 6000, y: 1000, s: '道路幅員' }, { x: HW + 6000, y: 1300, s: '5960' }];
    const r = readBoundary([...houseClutter(), ...ring(lot)], texts, houseWalls)!;
    expect(r.roads).toHaveLength(2);
    const north = r.roads.find((x) => Math.abs(r.pts[x.edge].y - (HD + 2000)) < 30 && Math.abs(r.pts[(x.edge + 1) % 4].y - (HD + 2000)) < 30)!;
    const east = r.roads.find((x) => x !== north)!;
    expect(north).toMatchObject({ width: 6000, name: '区8-1号線', kind: '法42条1項1号' });
    expect(east).toMatchObject({ width: 5960, name: '区6-2号線', kind: '法42条1項1号' });
  });

  it('ほかの数字（境界の長さ・GL）を幅員と取り違えない: 「道路幅員」の文字から離れた数字は使わない', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const texts: WText[] = [{ x: 4000, y: HD + 2300, s: '道路境界線' }, { x: 4000, y: HD + 5000, s: '道路幅員' }, { x: 9000, y: HD + 5000, s: '17,448' }];
    const r = readBoundary([...houseClutter(), ...ring(lot)], texts, houseWalls)!;
    expect(r.roads[0].width).toBeUndefined();
  });
  it('離れた 1 文字どうし（9m 離れた数字・通り芯の記号）はつながない。「道路幅員」の近くの境界の長さ（17.448）や小さすぎる数字は幅員にしない', () => {
    const j = joinCharRuns([{ x: 0, y: 0, s: '6' }, { x: 0, y: 9000, s: '7' }, { x: 0, y: 20000, s: 'X' }, { x: 910, y: 20000, s: '1' }]);
    expect(j.map((t) => t.s).sort()).toEqual(['1', '6', '7', 'X']);
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const texts: WText[] = [{ x: 4000, y: HD + 2300, s: '道路境界線' }, { x: 4000, y: HD + 5000, s: '道路幅員' }, { x: 4300, y: HD + 5000, s: '450' }, { x: 3700, y: HD + 4800, s: '17.448' }, { x: 4000, y: HD + 5700, s: '6,000' }];
    const r = readBoundary([...houseClutter(), ...ring(lot)], texts, houseWalls)!;
    expect(r.roads[0].width).toBe(6000);
  });
  it('「隣地境界線」の付いた長い辺に、角の短い段の「道路境界線 0.95」が寄っても、その辺は道路にしない（2026-12-25 実物）', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const texts: WText[] = [{ x: HW + 3300, y: 3000, s: '隣地境界線' }, { x: HW + 3300, y: 2700, s: '10.500' }, { x: HW + 3300, y: -1500, s: '道路境界線' }, { x: HW + 3300, y: -1800, s: '0.950' },
      { x: 6000, y: -2300, s: '道路境界線' }, { x: 6000, y: -2600, s: '13.000' }];
    const r = readBoundary([...houseClutter(), ...ring(lot)], texts, houseWalls)!;
    expect(r.roads).toHaveLength(1);
    expect(r.pts[r.roads[0].edge].y).toBe(-2000);
  });
  it('幅員が小数 3 桁（m）で「道路幅員」と別の文字でも、ほかに数字が無く境界の文字から遠ければ幅員。「42条1項1号道路」は種類（2026-12-25 実物）', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const texts: WText[] = [{ x: 4000, y: HD + 2300, s: '道路境界線' }, { x: 4000, y: HD + 2000, s: '8.300' }, { x: 4000, y: HD + 5000, s: '道路幅員' }, { x: 4000, y: HD + 4600, s: '6.800' },
      { x: 4000, y: HD + 3500, s: '区7号線' }, { x: 4000, y: HD + 3200, s: '42条1項1号道路' }];
    const r = readBoundary([...houseClutter(), ...ring(lot)], texts, houseWalls)!;
    expect(r.roads[0]).toMatchObject({ width: 6800, name: '区7号線', kind: '法42条1項1号' });
  });

  it('道路の反対側（隣地の辺の外）の幅員の文字は、その道路の幅員にしない', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const texts: WText[] = [{ x: 6000, y: HD + 2300, s: '道路境界線' }, { x: 6000, y: -3500, s: '通路幅員2,000' }];
    const r = readBoundary([...houseClutter(), ...ring(lot)], texts, houseWalls)!;
    expect(r.roads[0].width).toBeUndefined();
  });

  it('「前面道路区8-1号線」は道路名「区8-1号線」', () => {
    const lot = [[-3000, -2000], [HW + 3000, -2000], [HW + 3000, HD + 2000], [-3000, HD + 2000]];
    const r = readBoundary([...houseClutter(), ...ring(lot)], [{ x: 4000, y: HD + 2300, s: '道路境界線' }, { x: 4000, y: HD + 5000, s: '前面道路区8-1号線' }], houseWalls)!;
    expect(r.roads[0].name).toBe('区8-1号線');
  });
});
