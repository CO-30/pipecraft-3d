import { describe, expect, it } from 'vitest';
import { validateBuilding, wallsOnFloor } from '../building';
import { membersOf } from '../members';
import { memberBoxes } from '../members3d';
import { buildingSchema } from '../schema';
import { PlanReadError, buildFromSheets, overlapLength } from './assemble';
import { readHeights, readSlabOffset } from './heights';
import { PT_TO_MM, rotatePage, rotatePoint, type VectorPage, alignTransform, baseTransform, classifySheet, gridWorld, readGrid, sheetScale, toWorldX, toWorldY, type PText } from './sheet';
import { detectStrips, heavyWidth, subtract, type WSeg } from './strips';
import { D, HEAVY, PITCH, THIN, W, elevationSheet, foundationSheet, gridLabels, line, page, planSheet, px, py, siteSheet, sketch, text, wall } from './testHouse';
import { buildingStrips, wallsFromStrips } from './walls';

const t = (s: string, h = 8, x = 0, y = 0): PText => ({ x, y, h, s });
const world = (pg = planSheet()) => {
  const grid = readGrid(pg.texts)!;
  const tr = baseTransform(grid, 100);
  const segs: WSeg[] = pg.segs.map((s) => ({ x1: toWorldX(tr, s.x1), y1: toWorldY(tr, s.y1), x2: toWorldX(tr, s.x2), y2: toWorldY(tr, s.y2), w: s.w }));
  return { grid, tr, segs, gw: gridWorld(grid, tr) };
};

describe('注記の引出線（文字の下線）', () => {
  /** 北の壁の外 240mm に、太い線の下線が付いた注記（下線の端から斜めの引出線） */
  const withNote = (slant: boolean) => {
    const s = sketch(100);
    gridLabels(s, 9, 7);
    wall(s, 0, D, W, D); wall(s, 0, 0, W, 0); wall(s, 0, 0, 0, D); wall(s, W, 0, W, D);
    text(s, 3000, -2600, '1階 平面図 S:1/100', 10);
    const y = D + 60 + 240;
    text(s, 2700, y + 200, '一部壁補強', 5);
    line(s, 2200, y, 3200, y);
    if (slant) line(s, 3200, y, 3400, D - 700);
    return buildFromSheets([{ name: 'a.pdf', page: page(s) }]).building;
  };
  it('下線と外壁の面を壁の両面と取り違えない', () => {
    const b = withNote(true);
    expect(wallsOnFloor(b, b.floors[0].id)).toHaveLength(4);
  });
});

describe('図面の見分け（sheet）', () => {
  it('図面名から種類と階を決める。「展開図参照」の注記は図面名にしない', () => {
    expect(classifySheet([t('展開図参照', 14), t('造作ｶｳﾝﾀｰ展開図参照', 14), t('1階 平面詳細図', 6)])).toMatchObject({ kind: 'plan', floor: 1 });
    expect(classifySheet([t('2階平面図')])).toMatchObject({ kind: 'plan', floor: 2 });
    // 「※展開図参照」が 2 行に分かれた注記「※展開図」「参照」も図面名にしない（2026-12-23 大底邸の 2 階平面詳細図）
    expect(classifySheet([t('※展開図', 14), t('参照', 14), t('2階平面詳細図', 6)])).toMatchObject({ kind: 'plan', floor: 2 });
    expect(classifySheet([t('2F平面図')])).toMatchObject({ kind: 'plan', floor: 2 });
    expect(classifySheet([t('平面図'), t('３Ｆ')])).toMatchObject({ kind: 'plan', floor: 3 });
    expect(classifySheet([t('基 礎 伏 図 S : 1 / 7 5', 12)]).kind).toBe('foundation');
    expect(classifySheet([t('南側 立面図 S:1/100')]).kind).toBe('elevation');
    expect(classifySheet([t('WC展開図')]).kind).toBe('detail');
    expect(classifySheet([t('配置図')]).kind).toBe('site');
  });
  it('大きい文字の図面名を優先する。文字が無ければファイル名を見る', () => {
    expect(classifySheet([t('配置図', 6), t('基礎伏図', 12)]).kind).toBe('foundation');
    expect(classifySheet([t('abc')], '03_1階平面図.pdf')).toMatchObject({ kind: 'plan', floor: 1 });
    expect(classifySheet([t('abc')], 'scan0001.pdf').kind).toBe('unknown');
  });
  it('通り芯: 番号順の位置を読む。凡例に紛れた同じ文字は中央値で外す。向きが逆なら通り芯としない', () => {
    const g = readGrid(planSheet().texts)!;
    expect(g.xs.map((l) => l.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(g.ys).toHaveLength(7);
    expect((g.xs[1].pos - g.xs[0].pos) * PT_TO_MM * 100).toBeCloseTo(PITCH, 3);
    const dup = readGrid([...planSheet().texts, t('X1', 8, 9999, 0), t('X1', 8, g.xs[0].pos, 5)])!;
    expect(dup.xs[0].pos).toBeCloseTo(g.xs[0].pos, 6);
    expect(readGrid([t('X1', 8, 100, 0), t('X2', 8, 50, 0), t('Y1', 8, 0, 100), t('Y2', 8, 0, 50)])).toBeNull();
    expect(readGrid([t('X1'), t('abc')])).toBeNull();
  });
  it('縮尺: 文字 → 表題欄の「1/50」だけの文字 → 通り芯の間隔（910mm）から推定', () => {
    const pg = planSheet();
    const g = readGrid(pg.texts);
    expect(sheetScale(pg.texts, g)).toEqual({ scale: 100, guessed: false });
    const noText = planSheet({ scaleText: false });
    expect(sheetScale(noText.texts, readGrid(noText.texts))).toEqual({ scale: 100, guessed: true });
    expect(sheetScale([...noText.texts, t('1/100')], readGrid(noText.texts))).toEqual({ scale: 100, guessed: false });
    expect(sheetScale([t('1/50')], null)).toEqual({ scale: 50, guessed: false });
    expect(sheetScale([t('1/20,100')], null)).toBeNull();
    expect(sheetScale([t('基礎伏図 S : 1 / 7 5')], null)).toEqual({ scale: 75, guessed: false });
    // 文字の縮尺（詳細図のもの）が通り芯の間隔と合わなければ、通り芯から出した縮尺を採って「推定」と知らせる
    expect(sheetScale([...noText.texts, t('S:1/30')], readGrid(noText.texts))).toEqual({ scale: 100, guessed: true });
    expect(sheetScale([...noText.texts, t('S:1/50')], readGrid(noText.texts))).toEqual({ scale: 50, guessed: false }); // 455mm 間隔としてあり得る
  });
  it('別の縮尺の図面を、同じ番号の通り芯で重ねる。番号をずらして合わせることもできる', () => {
    const { gw } = world();
    const f = readGrid(foundationSheet().texts)!;
    const a = alignTransform(f, gw)!;
    expect(a.k).toBeCloseTo(PT_TO_MM * 50, 6);
    expect(toWorldX(a, f.xs[4].pos)).toBeCloseTo(4 * PITCH, 3);
    expect(toWorldY(a, f.ys[2].pos)).toBeCloseTo(2 * PITCH, 3);
    const shifted = readGrid(foundationSheet({ firstY: 2 }).texts)!; // Y2 が平面図の Y1 の位置
    expect(toWorldY(alignTransform(shifted, gw)!, shifted.ys[0].pos)).toBeCloseTo(PITCH, 3);
    expect(toWorldY(alignTransform(shifted, gw, 0, -1)!, shifted.ys[0].pos)).toBeCloseTo(0, 3);
    expect(alignTransform({ xs: [{ n: 20, pos: 0 }, { n: 21, pos: 9 }], ys: f.ys }, gw)).toBeNull();
  });
});

describe('壁の帯（strips）', () => {
  it('切り口の線の太さ: 数本だけの極太線（枠・印）は採らない', () => {
    const segs: WSeg[] = [{ x1: 0, y1: 0, x2: 1000, y2: 0, w: 2 }];
    for (let i = 0; i < 20; i++) segs.push({ x1: 0, y1: i * 300, x2: 5000, y2: i * 300, w: HEAVY }, { x1: 0, y1: i * 300 + 7, x2: 9000, y2: i * 300 + 7, w: THIN });
    expect(heavyWidth(segs)).toBe(HEAVY);
    expect(heavyWidth([])).toBe(0);
  });
  it('太い 2 本線を帯にする。細い線・厚さの合わない組・短い組は帯にしない', () => {
    const base: WSeg[] = [];
    for (let i = 0; i < 50; i++) base.push({ x1: 20000, y1: i * 50, x2: 20100, y2: i * 50, w: THIN });
    const pair = (y: number, gap: number, w: number, len = 3000): WSeg[] => [{ x1: 0, y1: y, x2: len, y2: y, w }, { x1: 0, y1: y + gap, x2: len, y2: y + gap, w }];
    const s = detectStrips([...base, ...pair(0, 120, HEAVY), ...pair(2000, 120, THIN), ...pair(4000, 600, HEAVY), ...pair(6000, 30, HEAVY), ...pair(8000, 120, HEAVY, 100)]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ dir: 'h', lo: 0, hi: 3000 });
    expect(s[0].c).toBeCloseTo(60);
    expect(s[0].t).toBeCloseTo(120);
  });
  it('柱で途切れた線はつなげ、向かいの線より先にある線とは組にしない', () => {
    const segs: WSeg[] = [
      { x1: 0, y1: 0, x2: 1000, y2: 0, w: HEAVY }, { x1: 1005, y1: 0, x2: 3000, y2: 0, w: HEAVY },
      { x1: 0, y1: 120, x2: 3000, y2: 120, w: HEAVY }, { x1: 0, y1: 240, x2: 3000, y2: 240, w: HEAVY },
    ];
    const s = detectStrips(segs);
    expect(s.map((x) => Math.round(x.c))).toEqual([60, 180]); // 0-120 と 120-240。0-240 は作らない
    expect(s[0]).toMatchObject({ lo: 0, hi: 3000 });
  });
  it('区間の引き算', () => {
    expect(subtract([0, 10], [[2, 4], [8, 20]])).toEqual([[0, 2], [4, 8]]);
    expect(subtract([0, 10], [[-5, 20]])).toEqual([]);
  });
});

describe('壁（walls）', () => {
  it('建物の外にある紛らわしい線（表の枠）を捨てる', () => {
    const { segs } = world();
    const strips = detectStrips(segs);
    expect(strips.some((s) => s.lo > W + 5000)).toBe(true);
    expect(buildingStrips(strips).some((s) => s.lo > W + 5000)).toBe(false);
  });
  it('四角い家: 外壁 4・間仕切り 1、窓とドアは開口部、端は相手の壁芯に届く', () => {
    const { segs, gw } = world();
    const walls = wallsFromStrips(detectStrips(segs), segs, { gridX: [...gw.xs.values()], gridY: [...gw.ys.values()] });
    expect(walls).toHaveLength(5);
    expect(walls.filter((w) => w.kind === 'exterior')).toHaveLength(4);
    const south = walls.find((w) => w.a.y === 0 && w.b.y === 0)!;
    expect([south.a.x, south.b.x]).toEqual([0, W]);
    expect(south.openings).toHaveLength(1);
    expect(south.openings[0].offset).toBeCloseTo(2730, 0);
    expect(south.openings[0].width).toBeCloseTo(1820, 0);
    const mid = walls.find((w) => w.a.x === 3640 && w.b.x === 3640)!;
    expect(mid.kind).toBe('interior');
    expect([mid.a.y, mid.b.y]).toEqual([0, D]);
    expect(mid.openings[0].width).toBeCloseTo(910, 0);
    expect(walls.every((w) => w.thickness === 120)).toBe(true);
  });
  it('建具の線が無い切れ目は開けたままにする（壁を 2 本に分ける）', () => {
    const { segs, gw } = world();
    const noDoor = segs.filter((s) => !(s.w === THIN && Math.abs(s.x1 - 3640) < 1 && Math.abs(s.x2 - 3640) < 1 && Math.abs(s.y2 - s.y1) < 1000));
    const walls = wallsFromStrips(detectStrips(noDoor), noDoor, { gridX: [...gw.xs.values()], gridY: [...gw.ys.values()] });
    expect(walls.filter((w) => w.a.x === 3640 && w.b.x === 3640)).toHaveLength(2);
  });
  it('通り芯が無くても読める（5mm 単位に丸める）', () => {
    const { segs } = world();
    const walls = wallsFromStrips(detectStrips(segs), segs);
    expect(walls).toHaveLength(5);
    expect(walls.every((w) => [w.a.x, w.a.y, w.b.x, w.b.y].every((v) => Math.abs(v % 5) < 1e-6))).toBe(true);
  });
});

describe('高さ（heights）', () => {
  it('文字の上下の間隔から高さを出し、近い寸法数字があればそれを採る', () => {
    const h = readHeights(elevationSheet().texts, PT_TO_MM * 100);
    expect(h).toMatchObject({ glToFl: 550, footingTop: 400, topToEaves: 2700 });
    expect(h.floorToFloor.size).toBe(0);
  });
  it('寸法数字が無ければ 10mm 単位に丸める。2 階建ては階高も読む', () => {
    const k = PT_TO_MM * 100;
    const at = (mm: number, s: string): PText => t(s, 8, 100, 500 - mm / k);
    const h = readHeights([at(0, 'GL'), at(523, '1FL'), at(3323, '2階FL'), at(6000, '軒高')], k);
    expect(h.glToFl).toBe(520);
    expect(h.floorToFloor.get(1)).toBe(2800);
    expect(h.topToEaves).toBe(2680);
    expect(h.topFloor).toBe(2);
    expect(readHeights([t('GL')], k)).toMatchObject({ glToFl: undefined, topToEaves: undefined, topFloor: 1 });
    expect(readHeights([at(0, '▽GL'), at(600, '▽1FL')], k).glToFl).toBe(600);
  });
});

describe('床下の底（基礎伏図のスラブの高さの印）', () => {
  it('区画の「基礎天端」「−350」から、基礎天端からスラブ天端までの差を読む（凡例・記号の違いも同じ）', () => {
    expect(readSlabOffset(foundationSheet({ slab: '-350' }).texts)).toBe(-350);
    expect(readSlabOffset(foundationSheet({ slab: '−300' }).texts)).toBe(-300);
    expect(readSlabOffset([t('基礎天端-350', 8, 10, 10)])).toBe(-350);
    // 印が無い・離れた数字は読まない
    expect(readSlabOffset(foundationSheet().texts)).toBeUndefined();
    expect(readSlabOffset([t('基礎天端', 8, 10, 10), t('-350', 8, 300, 300)])).toBeUndefined();
  });
});

describe('図面一式 → 建物（assemble）', () => {
  const sheets = () => [{ name: 'a', page: planSheet() }, { name: 'b', page: foundationSheet() }, { name: 'c', page: elevationSheet() }];
  it('平面図・基礎伏図・立面図から、壁・開口部・基礎・高さの入った建物を作る', () => {
    const r = buildFromSheets(sheets());
    const b = r.building;
    expect(validateBuilding(b)).toEqual([]);
    expect(buildingSchema.safeParse(b).success).toBe(true);
    expect(b.floors).toHaveLength(1);
    expect(b.floors[0].height).toBe(2700);
    const walls = wallsOnFloor(b, b.floors[0].id);
    // 間仕切りが北・南の壁を T 字で分けるので 4 + 1 + 2
    expect(walls).toHaveLength(7);
    expect(walls.filter((w) => w.kind === 'interior')).toHaveLength(1);
    expect(Object.values(b.openings).map((o) => o.type).sort()).toEqual(['door', 'window']);
    expect(r.designGL).toBe(-550);
    const foot = membersOf(b);
    expect(foot).toHaveLength(6); // 外周 4 + 中央（人通口で 2 つ）
    expect(foot.every((m) => m.kind === 'footing' && m.z0 === -550 && m.z1 === -150 && m.width === 150)).toBe(true);
    expect(memberBoxes(b).filter((x) => x.category === 'member')).toHaveLength(6);
    expect(r.plans).toHaveLength(1);
    expect(r.report.sheets.map((s) => s.used)).toEqual([true, true, true]);
    expect(r.report.found.join()).toContain('基礎の立上り 6 本');
    // 読み取った壁は、まちがって動かさないようロック（2026-11-13）。保存しても残る
    expect(walls.every((w) => w.locked === true)).toBe(true);
    expect(buildingSchema.parse(b).walls[walls[0].id].locked).toBe(true);
  });
  it('床下の底（スラブ天端）を 基礎の高さ + 基礎伏図の印 で決める。印が無ければ標準値にして確かめてもらう', () => {
    const r = buildFromSheets([sheets()[0], { name: 'b', page: foundationSheet({ slab: '-350' }) }, sheets()[2]]);
    // GL = 1階FL−550、基礎天端 GL+400 → スラブ天端 GL+50 = 1階FL−500
    expect(r.building.foundation).toEqual({ slabTop: -500 });
    expect(r.report.found.join()).toContain('床下の底（基礎のスラブの上）は GL+50mm');
    expect(buildingSchema.safeParse(r.building).success).toBe(true);
    const d = buildFromSheets(sheets());
    expect(d.building.foundation).toEqual({ slabTop: -550 + 400 - 350 });
    expect(d.report.check.join()).toContain('床下の底（基礎のスラブの上）は読めなかった');
    // 印の値が区画で違えば、いちばん多い値にして確かめてもらう
    const fs = foundationSheet({ slab: '-350' });
    const two = { ...fs, texts: [...fs.texts, { ...fs.texts.find((x) => x.s === '-350')!, s: '-300', x: 50 }, { ...fs.texts.find((x) => x.s === '基礎天端')!, x: 50 }] };
    const m = buildFromSheets([sheets()[0], { name: 'b', page: two }, sheets()[2]]);
    expect(m.building.foundation).toEqual({ slabTop: -500 });
    expect(m.report.check.join()).toContain('スラブの高さの印が区画で違います（−350・−300）');
    // 基礎伏図が無ければ床下の底も入れない
    expect(buildFromSheets([sheets()[0], sheets()[2]]).building.foundation).toBeUndefined();
  });
  it('基礎伏図の通り芯の番号が 1 つずれていても、壁の重なりで合わせて知らせる', () => {
    const r = buildFromSheets([sheets()[0], { name: 'b', page: foundationSheet({ firstY: 2 }) }]);
    const ys = membersOf(r.building).flatMap((m) => [m.a.y, m.b.y]);
    expect(Math.min(...ys)).toBeCloseTo(0, 0);
    expect(Math.max(...ys)).toBeCloseTo(D, 0);
    expect(r.report.check.join()).toContain('1 つずれていた');
  });
  it('立面図・基礎伏図が無ければ標準値で作り、確かめてほしいことに書く', () => {
    const r = buildFromSheets([sheets()[0]]);
    expect(r.building.floors[0].height).toBe(2900);
    expect(r.designGL).toBeUndefined();
    expect(membersOf(r.building)).toHaveLength(0);
    expect(r.report.check.join()).toMatch(/基礎伏図が無い.*立面図が無い/);
    expect(r.report.check.join()).toContain('1階の床を GL+600mm と仮定');
  });
  it('基礎だけあって GL が読めないときは、標準の GL で基礎を置く', () => {
    const r = buildFromSheets(sheets().slice(0, 2));
    expect(membersOf(r.building).every((m) => m.z0 === -600 && m.z1 === -200)).toBe(true);
    expect(r.designGL).toBeUndefined();
  });
  it('平面図が無い・線の無い PDF（スキャン）は、分かる文で断る', () => {
    expect(() => buildFromSheets([sheets()[2]])).toThrow(PlanReadError);
    expect(() => buildFromSheets([sheets()[2]])).toThrow(/平面図が見つかりません/);
    const scan = { name: '1階平面図', page: { ...planSheet(), segs: [] } };
    expect(() => buildFromSheets([scan])).toThrow(/スキャン/);
    // 代わりの道（下に敷いてなぞる）を案内する
    expect(() => buildFromSheets([scan])).toThrow(/「図面を取り込む」/);
    // 画像だけの PDF（文字も線も無い。図面の種類も分からない）も、スキャンと分かる文で
    expect(() => buildFromSheets([{ name: 'scan001', page: { widthPt: 1191, heightPt: 842, segs: [], texts: [] } }])).toThrow(/スキャン.*「図面を取り込む」/);
    // 文字が線（アウトライン）になった PDF: 線はあるが文字が無いので、種類も縮尺も分からない
    expect(() => buildFromSheets([{ name: 'p1', page: { ...planSheet(), texts: [] } }])).toThrow(/文字が線になっている.*「図面を取り込む」/);
    expect(() => buildFromSheets([])).toThrow(PlanReadError);
  });
  it('通り芯の無い平面図も壁は読める（位置合わせ無しと知らせる）。文字が無ければファイル名で見分ける', () => {
    const pg = planSheet({ labels: false, title: false });
    const r = buildFromSheets([{ name: '1階平面図', page: pg }, { name: 'b', page: foundationSheet() }]);
    expect(Object.keys(r.building.walls).length).toBeGreaterThanOrEqual(5);
    expect(r.report.check.join()).toContain('通り芯');
    expect(membersOf(r.building)).toHaveLength(0);
  });
  it('2 階建て: 階ごとの平面図（「2F」表記）を重ね、軒高までの高さを 1 階分に取り違えない', () => {
    const two = [{ name: 'a', page: planSheet() }, { name: 'a2', page: planSheet({ floorName: '2F' }) }];
    // 立面図に「1階FL」と「軒高」しか無い → 軒高までは 2 階分なので、どの階の高さにも使わない
    const r = buildFromSheets([...two, { name: 'c', page: elevationSheet() }]);
    expect(r.building.floors.map((f) => f.height)).toEqual([2900, 2900]);
    expect(r.report.check.filter((c) => c.includes('階の高さは立面図から読めなかった'))).toHaveLength(2);
    expect(validateBuilding(r.building)).toEqual([]);
    // 立面図が 1 枚も無ければ、階ごとの注意は出さず 1 つにまとめる（2026-11-29）
    const none = buildFromSheets(two).report.check;
    expect(none.filter((c) => c.includes('階の高さは立面図から読めなかった'))).toHaveLength(0);
    expect(none.filter((c) => c.includes('立面図が無いので'))).toEqual(['立面図が無いので、高さは標準値です（1階・2階とも 2,900mm。「階の設定」で直せます）']);
    expect(wallsOnFloor(r.building, r.building.floors[1].id)).toHaveLength(7);
    expect(r.plans.map((p) => p.floorId)).toEqual(r.building.floors.map((f) => f.id));
    expect(r.report.sheets.every((s) => s.used)).toBe(true);
    // 器具の候補は階ごと。屋外の立水栓は 1 階の図面から出たものだけ
    const byFloor = (i: number) => r.fixtures.filter((f) => f.floorId === r.building.floors[i].id).map((f) => f.type).sort();
    expect(byFloor(0)).toEqual(['kitchen', 'outdoorFaucet', 'toilet', 'washbasin', 'washer']);
    expect(byFloor(1)).toEqual(['kitchen', 'toilet', 'washbasin', 'washer']);
  });
  it('線が多すぎて途中までしか読めなかった図面は知らせる', () => {
    const r = buildFromSheets([{ name: '平面', page: { ...planSheet(), truncated: true } }]);
    expect(r.report.check.join()).toContain('途中までしか読んでいません');
  });
  it('重なりの長さ', () => {
    const w = (x1: number, y1: number, x2: number, y2: number) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, thickness: 100, kind: 'interior' as const, openings: [] });
    expect(overlapLength([w(0, 0, 1000, 0)], [w(500, 50, 3000, 50)])).toBe(500);
    expect(overlapLength([w(0, 0, 1000, 0)], [w(500, 500, 3000, 500), w(0, 0, 0, 1000)])).toBe(0);
  });
});

describe('基礎の立上り（部材 footing）', () => {
  it('配管のぶつかり・かわしの対象にしない（貫通が前提）', async () => {
    const { findHits, penetrationsOf } = await import('../obstacles');
    const { emptyNetwork } = await import('../network');
    const r = buildFromSheets([{ name: 'a', page: planSheet() }, { name: 'b', page: foundationSheet() }]);
    const n1 = { id: 'n1', kind: 'free' as const, pos: { x: 1000, y: -1000, z: -400 } }, n2 = { id: 'n2', kind: 'free' as const, pos: { x: 1000, y: 3000, z: -400 } };
    const network = { ...emptyNetwork(), nodes: { n1, n2 }, segments: { s1: { id: 's1', a: 'n1', b: 'n2', system: 'drain', diameter: 75 } } } as never;
    const doc = { building: r.building, network, fixtures: {} };
    expect(findHits(doc)).toEqual([]);
    expect(penetrationsOf(doc)).toEqual([]);
  });
});

describe('紙を回す（rotatePage）', () => {
  it('時計回りに回し、紙の縦横を入れ替える（線・文字とも）', () => {
    const pg = { widthPt: 100, heightPt: 50, segs: [{ x1: 10, y1: 5, x2: 20, y2: 5, w: 0.2 }], texts: [{ x: 10, y: 5, h: 2, s: 'A' }] };
    const r90 = rotatePage(pg, 90);
    expect([r90.widthPt, r90.heightPt]).toEqual([50, 100]);
    expect(r90.segs[0]).toMatchObject({ x1: 45, y1: 10, x2: 45, y2: 20 });
    expect(r90.texts[0]).toMatchObject({ x: 45, y: 10, s: 'A' });
    expect(rotatePage(pg, 180).segs[0]).toMatchObject({ x1: 90, y1: 45, x2: 80, y2: 45 });
    const r270 = rotatePage(pg, 270);
    expect([r270.widthPt, r270.heightPt]).toEqual([50, 100]);
    expect(r270.segs[0]).toMatchObject({ x1: 5, y1: 90, x2: 5, y2: 80 });
  });
});

describe('配置図（assemble）', () => {
  /** 紙の上向き（0°）の真北の矢印を (60, 60) pt に足したページ */
  const withNorth = (pg: VectorPage): VectorPage => {
    const seg = (x1: number, y1: number, x2: number, y2: number) => ({ x1, y1, x2, y2, w: 0.24 });
    return { ...pg, segs: [...pg.segs, seg(60, 80, 60, 40), seg(60, 40, 57, 46), seg(60, 40, 63, 46)], texts: [...pg.texts, { x: 60, y: 34, h: 5, s: '真北' }] };
  };
  /**
   * 家・ます・敷地を紙の上で q° 回して描いた配置図。実物と同じく、凡例（記号の右に名前の行）と真北の文字の並びは回さず、まとめて動かすだけ
   */
  const turnKeepingLegend = (pg: VectorPage, q: 90 | 180 | 270): VectorPage => {
    const s = sketch(100, 420, 560);
    const box = { x0: px(s, -12400), x1: px(s, -8500), y0: py(s, 9300), y1: py(s, 6200) };
    const inBox = (x: number, y: number) => x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
    const c = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, c2 = rotatePoint(pg, q, c);
    const r = rotatePage(pg, q);
    return {
      ...r,
      segs: r.segs.map((g, i) => { const o = pg.segs[i]; return inBox(o.x1, o.y1) && inBox(o.x2, o.y2) ? { ...o, x1: o.x1 - c.x + c2.x, y1: o.y1 - c.y + c2.y, x2: o.x2 - c.x + c2.x, y2: o.y2 - c.y + c2.y } : g; }),
      texts: r.texts.map((t, i) => { const o = pg.texts[i]; return inBox(o.x, o.y) ? { ...o, x: o.x - c.x + c2.x, y: o.y - c.y + c2.y } : t; }),
    };
  };
  it('家に対して回した向きで描かれた配置図（90°・180°・270°）も、平面図の真北と同じ向きに回して外形に合わせる。ます・真北も回した向きで入る', () => {
    const plan = withNorth(planSheet());
    const base = buildFromSheets([{ name: '1階平面図', page: plan }, { name: '配置図', page: withNorth(siteSheet()) }]);
    const pub0 = base.site!.items.find((x) => x.type === 'publicSewage')!;
    expect(base.plans.find((p) => p.site)!.turn).toBeUndefined();
    expect(base.site!.north).toBe(0);
    for (const q of [90, 180, 270] as const) {
      // 配置図だけを紙の上で q° 逆向きに回して描いた図面（読むときに q° 回すと元に戻る）
      const turned = turnKeepingLegend(withNorth(siteSheet()), ((360 - q) % 360) as 90 | 180 | 270);
      const r = buildFromSheets([{ name: '1階平面図', page: plan }, { name: '配置図', page: turned }]);
      expect(r.site, `${q}°`).toBeDefined();
      const pub = r.site!.items.find((x) => x.type === 'publicSewage')!;
      expect(Math.hypot(pub.x - pub0.x, pub.y - pub0.y), `${q}°`).toBeLessThan(80);
      expect(r.site!.items.map((x) => x.type).sort(), `${q}°`).toEqual(base.site!.items.map((x) => x.type).sort());
      expect(r.site!.north, `${q}°`).toBe(0);
      expect(r.plans.find((p) => p.site)!.turn, `${q}°`).toBe(q);
      expect(r.report.found.join(), `${q}°`).toContain(`配置図を ${q}° 回して`);
      // 180°: 家の形だけではそのままでも合うので、真北で回したことを確かめてもらう
      if (q === 180) expect(r.report.check.join()).toContain('配置図を 180° 回して合わせました');
    }
  });
  it('長方形の家で向きを決める手がかり（平面図の真北）が無ければ、当て推量で回さず、向きをそろえる方法を伝える', () => {
    const turned = turnKeepingLegend(siteSheet(), 270);
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: turned }]);
    expect(r.plans.find((p) => p.site)?.turn).toBeUndefined();
    expect(r.report.check.join()).toContain('向きを決められず');
    // 回すと真北が平面図と食い違う向きには回さない（配置図の真北は、回す前の紙の上向き。平面図の真北も上向き）
    const rw = buildFromSheets([{ name: '1階平面図', page: withNorth(planSheet()) }, { name: '配置図', page: withNorth(turned) }]);
    expect(rw.plans.find((p) => p.site)?.turn).toBeUndefined();
    // 回さないそのままの配置図は今までどおり
    expect(buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: siteSheet() }]).report.check.join()).not.toContain('向きを決められず');
  });
  it('家の外形で位置を合わせ、ます・メーター・敷地の高さを図面座標で返す。配置図も下に敷く', () => {
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: siteSheet() }, { name: '立面図', page: elevationSheet() }]);
    expect(r.site).toBeDefined();
    const pub = r.site!.items.find((x) => x.type === 'publicSewage')!;
    expect(Math.abs(pub.x - -1500)).toBeLessThan(10);
    expect(Math.abs(pub.y - (D + 600))).toBeLessThan(10);
    expect(r.site!.items.filter((x) => x.type === 'manholeSewage')).toHaveLength(4);
    // 1 階の床（GL+550）より高い GL+300 は使う（床より低い）
    expect(r.site!.levels.map((l) => l.gl).sort((a, b) => a - b)).toEqual([-950, -500, 0, 300]);
    expect(r.plans.some((p) => p.site)).toBe(true);
    expect(r.report.found.join()).toContain('配置図: 汚水公共ます 1・汚水ます 4・雨水ます 2・立水栓 1・水道メーター 1');
    expect(r.report.found.join()).toContain('BM は GL−550');
    // KBM 基準の配置図: 「設計GL:KBM+150」と「KBM+300」→ GL+150 の敷地の高さ。知らせる
    const kbm = siteSheet();
    kbm.texts = kbm.texts.filter((t) => !/BM/.test(t.s));
    const any = kbm.texts.find((t) => t.s === 'GL-950')!;
    kbm.texts.push({ x: 20, y: 20, h: 2, s: '設計GL:KBM+150' }, { x: any.x + 3, y: any.y + 3, h: any.h, s: 'KBM+300' });
    const rk = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: kbm }]);
    expect(rk.site!.levels.map((l) => l.gl)).toContain(150);
    expect(rk.report.found.join()).toContain('BM は GL−150（図面の高さの基準。設計 GL より 150mm 低い）。BM 基準で書かれた敷地の高さ 1 か所を設計 GL 基準に直して使います');
    // 基準の文が無ければ使わず、確かめてほしいことに出す
    const lone = siteSheet();
    lone.texts = lone.texts.filter((t) => !/BM/.test(t.s));
    lone.texts.push({ x: any.x + 3, y: any.y + 3, h: any.h, s: 'KBM+300' });
    expect(buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: lone }]).report.check.join()).toContain('BM 基準の高さ（「KBM+300」など）1 か所は、設計 GL との関係');
  });
  it('外壁で合わなくても、平面図にも描かれた敷地境界などの長い線で合わせる（2026-11-29 実物の平面詳細図）', () => {
    // 平面図に敷地境界（配置図と同じ位置）を細い線で描く。配置図は家の外形を描かず軒の線だけ（外壁では合わない）
    const plan = planSheet();
    const k = PT_TO_MM * 100, X = (x: number) => 200 + x / k, Y = (y: number) => 600 - y / k;
    for (const [x1, y1, x2, y2] of [[-4000, -2500, W + 1500, -2500], [W + 1500, -2500, W + 1500, D + 1200], [W + 1500, D + 1200, -4000, D + 1200], [-4000, D + 1200, -4000, -2500]]) plan.segs.push({ x1: X(x1), y1: Y(y1), x2: X(x2), y2: Y(y2), w: THIN });
    const r = buildFromSheets([{ name: '1階平面図', page: plan }, { name: '配置図', page: siteSheet({ eavesOnly: true }) }]);
    expect(r.site).toBeDefined();
    const pub = r.site!.items.find((x) => x.type === 'publicSewage')!;
    expect(Math.abs(pub.x - -1500)).toBeLessThan(15);
    expect(Math.abs(pub.y - (D + 600))).toBeLessThan(15);
    expect(r.report.found.join()).toContain('敷地境界などの線で位置を合わせました');
  });
  it('配置図の真北の矢印から方位を読み、知らせる（矢印が無ければ方位は返さない）', () => {
    const site = siteSheet();
    const a = 30 * Math.PI / 180, ux = Math.sin(a), uy = -Math.cos(a), cx = 60, cy = 60;
    const P = (t: number, n = 0) => ({ x: cx + ux * t - uy * n, y: cy + uy * t + ux * n });
    const seg = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x1: p.x, y1: p.y, x2: q.x, y2: q.y, w: 0.24 });
    const withArrow = { ...site, segs: [...site.segs, seg(P(-20), P(20)), seg(P(20), P(14, 3)), seg(P(20), P(14, -3))], texts: [...site.texts, { ...P(26), h: 5, s: '真北' }] };
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: withArrow }]);
    expect(r.site?.north).toBe(30);
    expect(r.report.found.join()).toContain('真北の矢印から方位を読みました（紙の上から時計回りに約 30°）');
    expect(buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: siteSheet() }]).site?.north).toBeUndefined();
  });
  it('配置図の敷地境界を読んで返し、知らせる（軒の線・家の外形は境界にしない）', () => {
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: siteSheet() }]);
    const bd = r.site!.boundary!;
    expect(bd).toBeDefined();
    for (const [x, y] of [[-4000, -2500], [W + 1500, -2500], [W + 1500, D + 1200], [-4000, D + 1200]]) expect(bd.pts.some((p) => Math.abs(p.x - x) < 30 && Math.abs(p.y - y) < 30)).toBe(true);
    expect(bd.pts).toHaveLength(4);
    expect(r.report.found.join()).toContain('敷地境界 4 辺');
    expect(r.report.check.join()).toContain('道路に面する辺が分かりませんでした');
  });
  it('配置図が無くても、境界の文字のある 1 階平面図から敷地境界と道路（幅員）を読む', () => {
    const plan = planSheet();
    const k = PT_TO_MM * 100, X = (x: number) => 200 + x / k, Y = (y: number) => 600 - y / k;
    for (const [x1, y1, x2, y2] of [[-4000, -2500, W + 1500, -2500], [W + 1500, -2500, W + 1500, D + 2500], [W + 1500, D + 2500, -4000, D + 2500], [-4000, D + 2500, -4000, -2500]]) plan.segs.push({ x1: X(x1), y1: Y(y1), x2: X(x2), y2: Y(y2), w: THIN });
    plan.texts.push({ s: '道路境界線', x: X(2000), y: Y(D + 2700), h: 8 }, { s: '隣地境界線', x: X(2000), y: Y(-2700), h: 8 }, { s: '道路幅員 5,000', x: X(2000), y: Y(D + 5000), h: 8 });
    const r = buildFromSheets([{ name: '1階平面図', page: plan }]);
    const bd = r.site!.boundary!;
    expect(bd.roads).toHaveLength(1);
    expect(bd.roads[0].width).toBe(5000);
    expect(r.report.found.join()).toContain('道路に面する辺 1（幅員 5.00m）');
  });
  it('1 階平面図に「境界」の字が 1 か所あるだけ（注記）なら、寸法の枠などを敷地境界にしない', () => {
    const plan = planSheet();
    const k = PT_TO_MM * 100, X = (x: number) => 200 + x / k, Y = (y: number) => 600 - y / k;
    for (const [x1, y1, x2, y2] of [[-4000, -2500, W + 1500, -2500], [W + 1500, -2500, W + 1500, D + 2500], [W + 1500, D + 2500, -4000, D + 2500], [-4000, D + 2500, -4000, -2500]]) plan.segs.push({ x1: X(x1), y1: Y(y1), x2: X(x2), y2: Y(y2), w: THIN });
    plan.texts.push({ s: '隣地境界線から1m以上離す', x: X(2000), y: Y(-2700), h: 8 });
    const r = buildFromSheets([{ name: '1階平面図', page: plan }]);
    expect(r.site?.boundary).toBeUndefined();
  });
  it('前面道路の向きと幅員を知らせ、道路の位置を図面座標で返す（建物と道路の関係が分かるように）', () => {
    const site = siteSheet();
    const k = PT_TO_MM * 100;
    // 家の北（図面の上）3m に「前面道路」、その下に幅員
    site.texts.push({ s: '前面道路', x: 420 + 3000 / k, y: 560 - (D + 3000) / k, h: 8 }, { s: '幅員：4.00ｍ', x: 420 + 3000 / k, y: 560 - (D + 2700) / k, h: 8 });
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: site }]);
    expect(r.report.found.join()).toContain('前面道路（幅員 4.0m）は家の上側');
    expect(Math.abs(r.site!.road!.y - (D + 3000))).toBeLessThan(20);
    expect(r.site!.road!.width).toBe(4000);
  });
  it('凡例の無い配置図: 「汚」と「既設汚水枡に接続」から公共ますを置き、文字から置いたことを知らせる', () => {
    const s0 = siteSheet();
    const k = PT_TO_MM * 100, X = (x: number) => 420 + x / k, Y = (y: number) => 560 - y / k;
    const texts = s0.texts.filter((t) => !/桝|メーター|敷地レベル|立水栓/.test(t.s));
    texts.push({ s: '汚', x: X(-1500), y: Y(D + 600), h: 8 }, { s: '既設汚水枡に接続', x: X(-1500), y: Y(D + 1500), h: 8 });
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: { ...s0, texts } }]);
    expect(r.site!.items.filter((i) => i.type === 'publicSewage')).toHaveLength(1);
    expect(r.report.check.join()).toContain('凡例が無いので、ます・メーターは図面の文字（「汚」「量水器」）から置きました');
    expect(r.report.check.join()).not.toContain('凡例（汚水桝・雨水桝の記号）が見つからなかった');
  });
  it('家の外形と重ならなければ合わせない（読まない）と知らせる', () => {
    const bad = { ...siteSheet(), segs: siteSheet().segs.filter((s) => s.w < 0.2 || Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 20) }; // 家・軒・境界の長い線を消す
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: bad }]);
    expect(r.site).toBeUndefined();
    expect(r.report.check.join()).toContain('配置図は家の外形と重ならず、位置を合わせられませんでした');
  });
});

describe('1 階の外周（2026-11-29 実物: 基礎伏図が無く、窓の記号の枠が外壁に混ざる）', () => {
  /** 北東の角が窓で切れた家（北の壁は x = W−1500 まで、東の壁は y = D−1500 まで）。opts.tag: 家の外 900mm の窓の記号の枠 */
  const openCorner = (opts: { tag?: boolean } = {}) => {
    const s = sketch(100);
    gridLabels(s, 9, 7);
    wall(s, 0, D, W - 1500, D); wall(s, 0, 0, 0, D); wall(s, W, 0, W, D - 1500); wall(s, 0, 0, W, 0);
    wall(s, 3640, 0, 3640, D);
    // 窓の記号の表（実物: 3 段の行と右の縦の線が、帯の塊として読まれる）
    if (opts.tag) { for (const y of [-900, -1060, -1220]) wall(s, 2000, y, 2700, y, 160); wall(s, 2700, -1220, 2700, -900, 160); }
    text(s, 3000, -2600, '1階 平面図', 10); text(s, 5200, -2600, 'S:1/100', 10);
    return page(s);
  };
  const ext = (r: ReturnType<typeof buildFromSheets>) => wallsOnFloor(r.building, r.building.floors[0].id).filter((w) => w.kind === 'exterior');
  it('家から離れた短い独立の帯（窓の記号の枠）は壁にしない', () => {
    const r = buildFromSheets([{ name: '1階平面図', page: openCorner({ tag: true }) }]);
    const ys = wallsOnFloor(r.building, r.building.floors[0].id).map((w) => r.building.corners[w.a].y);
    expect(ys.some((y) => y < -500)).toBe(false);
  });
  it('配置図が合えば、基礎伏図が無くても配置図の家の外形に沿って外周をつなぐ', () => {
    const r = buildFromSheets([{ name: '1階平面図', page: openCorner() }, { name: '配置図', page: siteSheet() }]);
    expect(r.site).toBeDefined();
    expect(r.report.check.join()).not.toContain('1 周つながっていません');
    expect(r.report.check.join()).toContain('配置図の家の外形に沿って');
    // 外壁の角はどれも 2 本の外壁が集まる（1 周の輪）
    const deg = new Map<string, number>();
    for (const w of ext(r)) for (const c of [w.a, w.b]) deg.set(c, (deg.get(c) ?? 0) + 1);
    expect([...deg.values()].every((n) => n === 2)).toBe(true);
  });
  it('配置図も基礎伏図も無ければ、今まで通り「つながっていません」と知らせる', () => {
    const r = buildFromSheets([{ name: '1階平面図', page: openCorner() }]);
    expect(r.report.check.join()).toContain('1 周つながっていません');
  });
});

describe('図面の見分け: 配置図の一種（2026-11-29 実物）', () => {
  it('「平均GL算定図」「平均地盤算定図」は配置図として読む（OTHER_TITLE の「平均地盤」より優先）', () => {
    expect(classifySheet([t('平均GL算定図')]).kind).toBe('site');
    expect(classifySheet([t('平均地盤算定図')]).kind).toBe('site');
    expect(classifySheet([t('平均地盤算定表')]).kind).not.toBe('site');
  });
});

describe('配置図が 2 枚（配置図＋平均GL算定図など。2026-11-29 実物）', () => {
  it('ます・メーターを上書きせず合わせる。同じ場所の同じ記号は 1 つにする', () => {
    // 2 枚目: ます記号なし・高さだけの配置図（平均GL算定図のような図面）＋ 1 枚目と同じ位置の公共ます（重複）
    const s2 = siteSheet();
    s2.texts = s2.texts.filter((t) => !/桝|メーター|立水栓|WM/.test(t.s));
    const r = buildFromSheets([{ name: '1階平面図', page: planSheet() }, { name: '配置図', page: siteSheet() }, { name: '平均GL算定図', page: s2 }]);
    expect(r.site).toBeDefined();
    // 1 枚目のます・メーターが消えない
    expect(r.site!.items.filter((x) => x.type === 'publicSewage')).toHaveLength(1);
    expect(r.site!.items.filter((x) => x.type === 'waterMeter')).toHaveLength(1);
    expect(r.site!.items.filter((x) => x.type === 'manholeSewage')).toHaveLength(4);
  });
});
