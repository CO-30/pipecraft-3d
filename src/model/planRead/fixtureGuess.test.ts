import { describe, expect, it } from 'vitest';
import { emptyDoc } from '../../state/store';
import { addFloor, addWall, emptyBuilding } from '../building';
import type { Doc } from '../doc';
import { DEFAULT_DROP_DEPTH, dropFixturePipes } from '../dropPipes';
import { FIXTURE_CATALOG, placeFixture, portNodes, validateFixtures } from '../fixtures';
import { segmentsAt, validateNetwork } from '../network';
import { buildFromSheets } from './assemble';
import { guessFixtures, type WallLine } from './fixtureGuess';
import { D, W, planSheet } from './testHouse';

const walls: WallLine[] = [
  { a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thickness: 120 },
  { a: { x: 0, y: 0 }, b: { x: 0, y: 3000 }, thickness: 120 },
  { a: { x: 0, y: 3000 }, b: { x: 4000, y: 3000 }, thickness: 120 },
  { a: { x: 4000, y: 0 }, b: { x: 4000, y: 3000 }, thickness: 120 },
];

describe('器具の候補（fixtureGuess）', () => {
  it('器具の名前の文字は、その文字の位置に置く', () => {
    const c = guessFixtures([{ x: 4600, y: 1000, s: '立水栓' }, { x: 2000, y: 3300, s: '給湯器' }, { x: 300, y: 2500, s: '壁水栓H1300' }], walls);
    expect(c.map((x) => [x.type, x.x, x.y, x.near])).toEqual([['outdoorFaucet', 4600, 1000, true], ['waterHeater', 2000, 3300, true], ['faucet', 300, 2500, true]]);
    expect(c[0].source).toBe('「立水栓」の文字');
  });
  it('部屋の名前からは、文字にいちばん近い壁ぎわへ、奥を壁に向けて置く', () => {
    const [t] = guessFixtures([{ x: 600, y: 1500, s: 'WC' }], walls);
    // 西の壁（x = 0）: 壁の面（60）+ 奥行 700 の半分
    expect(t).toMatchObject({ type: 'toilet', x: 410, y: 1500, rotation: 90, near: false, source: '「WC」の部屋' });
    const [k] = guessFixtures([{ x: 2000, y: 2600, s: 'ＬＤＫ' }], walls);
    expect(k).toMatchObject({ type: 'kitchen', x: 2000, rotation: 0 });
    expect(k.y).toBe(3000 - 60 - FIXTURE_CATALOG.kitchen.size.d / 2);
    const [s] = guessFixtures([{ x: 2000, y: 400, s: 'UB' }], walls);
    expect(s).toMatchObject({ type: 'bathtub', rotation: 180 });
    // 「U.B」「U・B」（2026-11-29 実物の平面詳細図）も浴室
    expect(guessFixtures([{ x: 2000, y: 400, s: 'U.B' }], walls)[0]).toMatchObject({ type: 'bathtub' });
    expect(guessFixtures([{ x: 2000, y: 400, s: 'U・B' }], walls)[0]).toMatchObject({ type: 'bathtub' });
    const [e] = guessFixtures([{ x: 3500, y: 1500, s: '便所' }], walls);
    expect(e.rotation).toBe(270);
  });
  it('洗面の部屋には洗面台と洗濯機を横に並べる。続けて書かれた文字（「洗面 床目地」）も読む', () => {
    const c = guessFixtures([{ x: 2000, y: 2600, s: '洗面 床目地' }], walls);
    expect(c.map((x) => x.type)).toEqual(['washbasin', 'washer']);
    expect(c[1].x - c[0].x).toBe(1000);
  });
  it('凡例・注記・部屋名でない文字は候補にしない。同じ器具が文字と部屋の両方から出たら文字の方を採る', () => {
    expect(guessFixtures([{ x: 9000, y: 1000, s: '立水栓' }, { x: 2000, y: 1500, s: '洗面化粧台合わせ' }, { x: 2000, y: 1000, s: '展開図参照' }, { x: 1000, y: 1000, s: 'WIC' }, { x: 1500, y: 1500, s: 'ダイソン掃除機想定' }], walls)).toEqual([]);
    const c = guessFixtures([{ x: 600, y: 1500, s: 'トイレ' }, { x: 500, y: 1000, s: '便器' }], walls);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ type: 'toilet', near: true });
  });
  it('「設置予定」の器具は候補にし、「〜用」の付属品は候補にしない', () => {
    const c = guessFixtures([{ x: 2000, y: 3300, s: '給湯器設置予定' }, { x: 4600, y: 500, s: '立水栓(新設予定)' }, { x: 1000, y: 1000, s: '給湯器用コンセント' }, { x: 3000, y: 1000, s: '洗濯機用水栓' }, { x: 1000, y: 2000, s: 'UB(防水パン)' }], walls);
    expect(c.map((x) => x.type)).toEqual(['waterHeater', 'outdoorFaucet']);
  });
  it('同じ器具を指す文字は 1 つにする。離れた同じ名前の部屋は別々に置く', () => {
    expect(guessFixtures([{ x: 500, y: 1000, s: '便器' }, { x: 900, y: 1300, s: 'ウォシュレット' }], walls)).toHaveLength(1);
    const two = guessFixtures([{ x: 600, y: 800, s: 'WC' }, { x: 600, y: 2300, s: 'WC' }, { x: 600, y: 2310, s: 'WC' }], walls);
    expect(two.map((x) => x.type)).toEqual(['toilet', 'toilet']);
    // 部屋の文字から遠い壁へ寄せても、その部屋の「便器」の文字とは同じ器具
    const big = guessFixtures([{ x: 2000, y: 1500, s: 'トイレ' }, { x: 2600, y: 1500, s: '便器' }], walls);
    expect(big).toHaveLength(1);
    expect(big[0].near).toBe(true);
  });
  it('部屋の名前: 寸法の数字付き・続け書き・半角カナも読む。「キッチン」があれば「LDK」からは置かない', () => {
    expect(guessFixtures([{ x: 2000, y: 400, s: 'UB1616' }], walls).map((x) => x.type)).toEqual(['bathtub', 'mixFaucet']);
    expect(guessFixtures([{ x: 2000, y: 400, s: 'UB WC' }], walls).map((x) => x.type)).toEqual(['bathtub', 'toilet', 'mixFaucet']);
    expect(guessFixtures([{ x: 2000, y: 400, s: 'ﾄｲﾚ' }], walls).map((x) => x.type)).toEqual(['toilet']);
    const k = guessFixtures([{ x: 2000, y: 1500, s: 'LDK' }, { x: 2000, y: 2700, s: 'ｷｯﾁﾝ' }], walls);
    expect(k.map((x) => x.source)).toEqual(['「ｷｯﾁﾝ」の部屋']);
    expect(guessFixtures([{ x: 2000, y: 1500, s: 'K' }, { x: 1000, y: 1500, s: 'UT' }], walls)).toEqual([]);
  });
  it('壁の端に近い文字でも、器具は壁の内側に収める（2 つ目は空いている側へ）', () => {
    const [k] = guessFixtures([{ x: 3500, y: 2800, s: 'キッチン' }], walls);
    expect(k.x).toBe(4000 - FIXTURE_CATALOG.kitchen.size.w / 2);
    const c = guessFixtures([{ x: 3800, y: 2850, s: '洗面' }], walls);
    expect(c[0].x).toBe(4000 - 375);
    expect(c[1].x).toBe(2800); // 右は壁の外なので左へ
    expect(c.every((x) => x.x > 0 && x.x < 4000 && x.y > 0 && x.y < 3000)).toBe(true);
  });
  it('壁が無くても文字の位置に置く', () => {
    const c = guessFixtures([{ x: 100, y: 200, s: 'WC' }], []);
    expect(c[0]).toMatchObject({ type: 'toilet', x: 100, y: 200, rotation: 0 });
  });
  it('図面一式から候補が出る（凡例の立水栓は除く）', () => {
    const r = buildFromSheets([{ name: 'a', page: planSheet() }]);
    expect(r.fixtures.map((f) => f.type).sort()).toEqual(['kitchen', 'outdoorFaucet', 'toilet', 'washbasin', 'washer']);
    expect(r.fixtures.every((f) => f.floorId === r.building.floors[0].id)).toBe(true);
    const wc = r.fixtures.find((f) => f.type === 'toilet')!;
    expect(wc.x).toBeGreaterThan(0); expect(wc.x).toBeLessThan(W); expect(wc.y).toBeLessThan(D);
    // 部屋の情報: 間仕切り（東の辺）のドアを出入口として読む（直し方を覚えるのに使う）
    expect(wc.room?.slots.filter((s) => s.side === 'R').map((s) => s.f.door)).toEqual(expect.arrayContaining(['on']));
    expect(r.report.found.join()).toContain('器具の候補 5 個');
  });
});

describe('器具の真下に配管を落とす（dropPipes）', () => {
  const base = () => {
    let b = emptyBuilding();
    const f = addFloor(b, { height: 2800 });
    b = addWall(f.b, f.floorId, { x: 0, y: 0 }, { x: 4000, y: 0 }).b;
    let doc: Doc = { ...emptyDoc(), building: b, site: { designGL: -600 } };
    const ids: Record<string, string> = {};
    for (const [type, x] of [['toilet', 1000], ['washbasin', 2000], ['outdoorFaucet', 5000], ['waterHeater', 6000], ['manholeSewage', 7000]] as const) {
      const r = placeFixture(doc, f.floorId, type, { x, y: 1000 });
      doc = r.doc; ids[type] = r.fixtureId!;
    }
    return { doc, ids };
  };
  it('給水・給湯・排水の接続口から床下へ立て管を作る。給湯器・マスは対象外、屋外の水栓は地中へ', () => {
    const { doc, ids } = base();
    const r = dropFixturePipes(doc);
    expect(r).toMatchObject({ pipes: 2 + 3 + 1, fixtures: 3 });
    expect(validateNetwork(r.doc.network)).toEqual([]);
    expect(validateFixtures(r.doc)).toEqual([]);
    const ends = (id: string) => portNodes(r.doc.network, id).map((n) => {
      const [s] = segmentsAt(r.doc.network, n.id);
      const o = r.doc.network.nodes[s.a === n.id ? s.b : s.a];
      return { system: s.system, diameter: s.diameter, dx: o.pos.x - n.pos.x, dy: o.pos.y - n.pos.y, z: o.pos.z };
    });
    expect(ends(ids.toilet).map((e) => [e.system, e.diameter, e.dx, e.dy, e.z]).sort()).toEqual([['sewage', 75, 0, 0, -DEFAULT_DROP_DEPTH], ['water', 13, 0, 0, -DEFAULT_DROP_DEPTH]]);
    expect(ends(ids.outdoorFaucet)[0].z).toBe(-600 - 300);
    for (const id of [ids.waterHeater, ids.manholeSewage]) expect(portNodes(r.doc.network, id).every((n) => segmentsAt(r.doc.network, n.id).length === 0)).toBe(true);
  });
  it('2 階の器具はその階の床下へ。深さは 50〜1000 に収める', () => {
    let b = emptyBuilding();
    b = addFloor(b, { height: 2800 }).b;
    const f2 = addFloor(b, { height: 2800 });
    b = addWall(f2.b, f2.floorId, { x: 0, y: 0 }, { x: 4000, y: 0 }).b;
    const placed = placeFixture({ ...emptyDoc(), building: b }, f2.floorId, 'toilet', { x: 1000, y: 1000 });
    const z = (depth: number) => Object.values(dropFixturePipes(placed.doc, depth).doc.network.nodes).filter((n) => !n.fixtureId).map((n) => n.pos.z);
    expect(z(300)).toEqual([2500, 2500]);
    expect(z(9999)).toEqual([1800, 1800]);
    expect(z(NaN)).toEqual([2500, 2500]);
  });
  it('配管のつながっている接続口には足さない（2 回押しても増えない）。深さ・器具を指定できる', () => {
    const { doc, ids } = base();
    const once = dropFixturePipes(doc, 500, [ids.toilet]);
    expect(once.pipes).toBe(2);
    expect(Object.values(once.doc.network.nodes).filter((n) => !n.fixtureId).every((n) => n.pos.z === -500)).toBe(true);
    const again = dropFixturePipes(once.doc, 500, [ids.toilet]);
    expect(again.pipes).toBe(0);
    expect(again.doc).toBe(once.doc);
    expect(dropFixturePipes(once.doc, 500).pipes).toBe(4);
  });
});

describe('洗面と洗濯が別の部屋の家（2026-12-23 実物 2 階: Sanitary に「造作洗面」、Laundry に「壁付給水 H=1300」）', () => {
  const wide: WallLine[] = [
    { a: { x: 0, y: 0 }, b: { x: 5000, y: 0 }, thickness: 105 }, { a: { x: 0, y: 3000 }, b: { x: 5000, y: 3000 }, thickness: 105 },
    { a: { x: 0, y: 0 }, b: { x: 0, y: 3000 }, thickness: 105 }, { a: { x: 2500, y: 0 }, b: { x: 2500, y: 3000 }, thickness: 105 }, { a: { x: 5000, y: 0 }, b: { x: 5000, y: 3000 }, thickness: 105 },
  ];
  const types = (ts: { x: number; y: number; s: string }[]) => guessFixtures(ts, wide).map((c) => c.type).sort();
  it('洗面器は造作洗面の所に、洗濯機は洗濯の部屋に 1 つずつ。同じ物を両方の部屋に置かない', () => {
    const c = guessFixtures([{ x: 1000, y: 2400, s: '造作洗面' }, { x: 1200, y: 1500, s: 'Sanitary' }, { x: 3700, y: 1500, s: 'Laundry' }], wide);
    expect(c.map((x) => x.type).sort()).toEqual(['washbasin', 'washer']);
    expect(c.find((x) => x.type === 'washbasin')!.x).toBeLessThan(2500);
    expect(c.find((x) => x.type === 'washer')!.x).toBeGreaterThan(2500);
  });
  it('部屋の名前だけでも、洗面と洗濯に分ける', () => {
    expect(types([{ x: 1200, y: 1500, s: 'Sanitary' }, { x: 3700, y: 1500, s: 'Laundry' }])).toEqual(['washbasin', 'washer']);
  });
  it('家事室（作業の部屋）は洗濯の部屋とみなさず、洗面脱衣室の洗濯機をそちらへ移さない', () => {
    expect(guessFixtures([{ x: 1200, y: 1500, s: '洗面脱衣室' }, { x: 3700, y: 1500, s: '家事室' }], wide).some((c) => c.type === 'washer' && c.x < 2500)).toBe(true);
  });
  it('洗濯の部屋だけのときは、これまでどおり洗面台と洗濯機の両方', () => {
    expect(types([{ x: 3700, y: 1500, s: 'Laundry' }])).toEqual(['washbasin', 'washer']);
  });
  it('洗濯の部屋の「壁付給水」は洗濯機の水栓の位置。洗濯の部屋の外の「壁付給水」は使わない', () => {
    const c = guessFixtures([{ x: 3700, y: 1500, s: 'Laundry' }, { x: 4500, y: 2600, s: '壁付給水' }], wide);
    expect(c.filter((x) => x.type === 'washer')).toHaveLength(1);
    const w = c.find((x) => x.type === 'washer')!;
    expect(w.x).toBeGreaterThan(4000);
    expect(w.y).toBeLessThanOrEqual(3000 - 52 - 320); // 壁の中に入らない
    expect(w.x).toBeLessThanOrEqual(5000 - 52 - 320);
    expect(types([{ x: 1200, y: 1500, s: '壁付給水' }])).toEqual([]);
  });
});

describe('シャワーユニット', () => {
  it('「ｼｬﾜｰﾕﾆｯﾄ」はシャワー。便器の品名「ﾍﾞｰｼｱｼｬﾜｰ」はシャワーにしない（2026-12-25 実物）', () => {
    const f = guessFixtures([{ x: 3000, y: 1500, s: 'ｼｬﾜｰﾕﾆｯﾄ' }, { x: 1000, y: 1500, s: 'ﾍﾞｰｼｱｼｬﾜｰ' }], walls);
    expect(f.map((x) => x.type)).toEqual(['shower']);
    expect(f[0]).toMatchObject({ x: 3000, y: 1500 });
  });
});

describe('UB のシャワー水栓', () => {
  it('浴槽と一緒にシャワー（混合水栓）を、洗い場の側の壁に置く。UB には給水も要る', () => {
    const c = guessFixtures([{ x: 2000, y: 400, s: 'UB' }], walls);
    const tub = c.find((x) => x.type === 'bathtub')!, sh = c.find((x) => x.type === 'mixFaucet')!;
    expect(sh.label).toBe('シャワー');
    expect(Math.min(Math.abs(sh.x - 60), Math.abs(sh.x - 3940))).toBeLessThan(120); // 左右の壁ぎわ
    expect(sh.y).toBeGreaterThan(tub.y + FIXTURE_CATALOG.bathtub.size.d / 2); // 浴槽の外（洗い場）
    expect(sh.y).toBeLessThan(3000);
  });
  it('浴室に「シャワー」「混合水栓」の文字があっても 2 つにしない', () => {
    expect(guessFixtures([{ x: 2000, y: 400, s: 'UB' }, { x: 2300, y: 600, s: 'シャワー水栓' }], walls).filter((x) => x.type === 'mixFaucet' || x.type === 'shower')).toHaveLength(1);
  });
});
