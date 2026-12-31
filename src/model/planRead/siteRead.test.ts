import { describe, expect, it } from 'vitest';
import { alignSite, readSite } from './siteRead';
import { D, W, siteSheet } from './testHouse';
import { PT_TO_MM } from './sheet';

const k = PT_TO_MM * 100;
/** 平面図の外壁（芯・厚さ 120） */
const ref = [
  { a: { x: 0, y: 0 }, b: { x: W, y: 0 }, t: 120 }, { a: { x: W, y: 0 }, b: { x: W, y: D }, t: 120 },
  { a: { x: 0, y: D }, b: { x: W, y: D }, t: 120 }, { a: { x: 0, y: 0 }, b: { x: 0, y: D }, t: 120 },
];

describe('配置図（siteRead）', () => {
  it('凡例から記号の大きさを測り、汚水公共桝・汚水桝・雨水桝・水道メーター・敷地の高さ・BM を読む（凡例そのものは数えない）', () => {
    const r = readSite(siteSheet());
    expect(r.legend).toMatchObject({ publicSewer: expect.closeTo(200 / k, 1), sewer: expect.closeTo(150 / k, 1) });
    expect(r.items.filter((x) => x.type === 'publicSewage')).toHaveLength(1);
    // 角まで届かない対角線の ☒ も汚水桝
    expect(r.items.filter((x) => x.type === 'manholeSewage')).toHaveLength(4);
    // 雨どいの丸が横にある雨水桝は雨水桝のまま。「WM」を囲む四角は雨水桝にしない
    expect(r.items.filter((x) => x.type === 'manholeRain')).toHaveLength(2);
    // 凡例どおりの □○ は立水栓
    expect(r.items.filter((x) => x.type === 'outdoorFaucet')).toHaveLength(1);
    // 説明の「水道メーター」が横にあっても WM は数える
    expect(r.items.filter((x) => x.type === 'waterMeter')).toHaveLength(1);
    expect(r.levels.map((l) => l.gl).sort((a, b) => a - b)).toEqual([-950, -500, 0, 300]);
    expect(r.bm).toBe(550);
  });
  it('BM の書き方の違い（「設計GL±0=BM+950」「設計GL:KBM+150」）も読む', () => {
    const withBm = (bmText: string) => {
      const page = siteSheet();
      page.texts = page.texts.filter((t) => !/BM/.test(t.s));
      page.texts.push({ x: 50, y: 50, h: 2, s: bmText });
      return readSite(page).bm;
    };
    expect(withBm('設計GL±0=BM+950')).toBe(950);
    expect(withBm('設計 GL ± 0 ＝ ＢＭ ＋ ９５０')).toBe(950);
    expect(withBm('設計GL:KBM+150')).toBe(150);
    expect(withBm('設計GL＝KBM＋150')).toBe(150);
    expect(withBm('GL=BM-100')).toBe(-100);
    expect(withBm('BM=汚水桝天端')).toBeUndefined();
    // 桁区切りのカンマ・m の数・数の無いもの・設計 GL でない GL
    expect(withBm('設計GL=KBM+1,050')).toBe(1050);
    expect(withBm('設計GL±0=BM+0.95m')).toBeUndefined();
    expect(withBm('GL=BM+')).toBeUndefined();
    expect(withBm('設計GL=BM±0')).toBe(0);
    expect(withBm('現況GL:BM-200')).toBeUndefined();
    expect(withBm('平均GL=BM+300')).toBeUndefined();
  });
  it('BM を左に書いた逆向きの書き方（「BM=GL-550」「BM:GL+200」）も読み、敷地の高さには数えない', () => {
    const read = (bmText: string) => {
      const page = siteSheet();
      page.texts = page.texts.filter((t) => !/BM/.test(t.s));
      page.texts.push({ x: 50, y: 50, h: 2, s: bmText });
      return readSite(page);
    };
    expect(read('BM=GL-550').bm).toBe(550);
    expect(read('ＢＭ＝ＧＬ－５５０').bm).toBe(550);
    expect(read('KBM=設計GL-1,050').bm).toBe(1050);
    expect(read('BM:GL+200').bm).toBe(-200);
    expect(read('BM=GL±0').bm).toBe(0);
    expect(read('BM(汚水桝天端)=GL-550').bm).toBe(550);
    expect(read('BM=GL‐550').bm).toBe(550);
    // 設計 GL でない GL・m の数・数の無いものは読まない
    expect(read('BM=現況GL-200').bm).toBeUndefined();
    expect(read('BM=GL-0.55m').bm).toBeUndefined();
    expect(read('BM=GL').bm).toBeUndefined();
    // 「BM=GL-550」の「GL-550」は敷地の高さではない（元の 4 か所のまま）
    expect(read('BM=GL-550').levels.map((l) => l.gl).sort((a, b) => a - b)).toEqual([-950, -500, 0, 300]);
  });
  it('KBM 基準の高さ（「KBM+300」「KBM±0」）を設計 GL からの高さに直して読む。基準が無ければ使わない', () => {
    const page = siteSheet();
    page.texts = page.texts.filter((t) => !/BM|GL/.test(t.s));
    page.texts.push({ x: 50, y: 50, h: 2, s: '設計GL:KBM+150' }, { x: 60, y: 60, h: 2, s: 'KBM+300' }, { x: 70, y: 70, h: 2, s: 'KBM±0' }, { x: 80, y: 80, h: 2, s: 'KBM−200' });
    const r = readSite(page);
    expect(r.bm).toBe(150);
    expect(r.levels.map((l) => l.gl).sort((a, b) => a - b)).toEqual([-350, -150, 150]);
    expect(r.levels.find((l) => l.gl === 150)!.p).toEqual({ x: 60, y: 60 });
    const none = siteSheet();
    none.texts = none.texts.filter((t) => !/BM|GL/.test(t.s));
    none.texts.push({ x: 60, y: 60, h: 2, s: 'KBM+300' });
    expect(readSite(none).levels).toEqual([]);
    expect(readSite(none).kbmUnused).toBe(1);
    // 2 つの書き方があれば「設計GL」と書いたものを使う（後に書かれていても）
    const two = siteSheet();
    two.texts = two.texts.filter((t) => !/BM/.test(t.s));
    two.texts.push({ x: 1, y: 1, h: 2, s: '設計GL=KBM+150' }, { x: 2, y: 2, h: 2, s: 'BM+550=GL±0' });
    expect(readSite(two).bm).toBe(150);
    // 「KBM+1,050」も読む
    const comma = siteSheet();
    comma.texts = comma.texts.filter((t) => !/BM|GL/.test(t.s));
    comma.texts.push({ x: 1, y: 1, h: 2, s: '設計GL:KBM+150' }, { x: 60, y: 60, h: 2, s: 'KBM+1,050' });
    expect(readSite(comma).levels.map((l) => l.gl)).toEqual([900]);
  });
  it('「下水引込へ」の文字の位置を読む（公共ますの記号が無いときの下流端の手がかり）。無ければ持たない', () => {
    expect(readSite(siteSheet()).sewerOut).toBeUndefined();
    const page = siteSheet();
    page.texts.push({ x: 12, y: 34, h: 2, s: '下水引込へ' });
    expect(readSite(page).sewerOut).toEqual({ x: 12, y: 34 });
    // 「下水道」「雨水引込」などは手がかりにしない
    const other = siteSheet();
    other.texts.push({ x: 1, y: 2, h: 2, s: '下水道' }, { x: 3, y: 4, h: 2, s: '雨水引込' });
    expect(readSite(other).sewerOut).toBeUndefined();
  });
  it('通り芯が無くても、外壁と線の重なりで平面図の位置に合わせる', () => {
    const page = siteSheet();
    const t = alignSite(page, k, ref)!;
    expect(t).not.toBeNull();
    const r = readSite(page);
    const world = (p: { x: number; y: number }) => ({ x: (p.x - t.ox) * t.k, y: (t.oy - p.y) * t.k });
    const pub = world(r.items.find((x) => x.type === 'publicSewage')!.p);
    expect(Math.abs(pub.x - -1500)).toBeLessThan(10);
    expect(Math.abs(pub.y - (D + 600))).toBeLessThan(10);
    // 軒の線だけ（外壁の外形が無い）図面: 2 辺だけ重なる位置で合わせず、合わせられないとする
    expect(alignSite(siteSheet({ eavesOnly: true }), k, ref)).toBeNull();
    // 家の線と重ならない向き・ずれた位置では合わせない
    expect(alignSite(page, k, [{ a: { x: 0, y: 0 }, b: { x: 50000, y: 0 }, t: 120 }])).toBeNull();
  });
});

describe('凡例の無い配置図（2026-11-29 実物: 「汚」の丸と「既設汚水枡に接続」、「量水器(新設)」）', () => {
  const pg = (texts: [string, number, number][]) => ({ widthPt: 1191, heightPt: 842, segs: [], texts: texts.map(([s, x, y]) => ({ s, x, y, h: 7 })) });
  it('「汚」の近くに「既設汚水枡」の文字があれば汚水公共ます（つなぐ先）、「汚」だけなら汚水ます', () => {
    const r = readSite(pg([['汚', 616, 198], ['既設汚水枡に接続', 587, 220], ['汚', 300, 300]]));
    expect(r.legend).toBeNull();
    expect(r.items).toContainEqual({ type: 'publicSewage', p: { x: 616, y: 198 } });
    expect(r.items).toContainEqual({ type: 'manholeSewage', p: { x: 300, y: 300 } });
  });
  it('「量水器」→ 水道メーター。すぐ横に「W」の記号があればその位置', () => {
    expect(readSite(pg([['量水器', 648, 284], ['(新設)', 649, 291], ['W', 662, 289]])).items).toEqual([{ type: 'waterMeter', p: { x: 662, y: 289 } }]);
    expect(readSite(pg([['量水器(新設)', 500, 400]])).items).toEqual([{ type: 'waterMeter', p: { x: 500, y: 400 } }]);
  });
  it('「水道ﾒｰﾀｰ:」（半角カナ・注記が続くコロン）も水道メーター（2026-12-23 大底邸）', () => {
    expect(readSite(pg([['水道ﾒｰﾀｰ:', 500, 400], ['袖壁埋め込み', 540, 400]])).items).toEqual([{ type: 'waterMeter', p: { x: 500, y: 400 } }]);
  });
  describe('引出線の付いた「水道ﾒｰﾀｰ:」は、線の先（指している所）に置く', () => {
    const meter = (segs: [number, number, number, number][]) =>
      readSite({ ...pg([['水道ﾒｰﾀｰ:', 500, 400], ['袖壁埋め込み', 505, 407]]), segs: segs.map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2, w: 0.2 })) }).items;
    const at = (x: number, y: number) => [{ type: 'waterMeter', p: { x, y } }];
    /** 注記の下の横線（棚）→ 斜めの線 → (460, 450) */
    const shelf: [number, number, number, number] = [478, 412, 530, 412];
    it('下の横線から斜めの線をたどる（線の向きは問わない）', () => {
      expect(meter([shelf, [460, 450, 478, 412]])).toEqual(at(460, 450));
      expect(meter([[530, 412, 478, 412], [478, 412, 460, 450]])).toEqual(at(460, 450));
    });
    it('線の先の小さな丸の線へは進まない', () => {
      expect(meter([shelf, [460, 450, 478, 412], [460, 450, 460.7, 450.4], [460.7, 450.4, 460.9, 451]])).toEqual(at(460, 450));
    });
    it('斜めの線が 2 本の折れ線でも先まで行く', () => {
      expect(meter([shelf, [478, 412, 460, 450], [460, 450, 420, 470]])).toEqual(at(420, 470));
    });
    it('横線だけ（引出線が無い）・文字から離れた線なら文字の位置のまま', () => {
      expect(meter([shelf])).toEqual(at(500, 400));
      expect(meter([[478, 440, 530, 440], [478, 440, 460, 480]])).toEqual(at(500, 400));
    });
    it('横線に縦の線（表の枠）がつながっているだけなら引出線とみなさない', () => {
      expect(meter([shelf, [478, 412, 478, 390], [530, 412, 530, 390]])).toEqual(at(500, 400));
    });
  });
  it('凡例があっても、メーターの記号が無ければ「水道メーター」の文字から置く（凡例の中の文字は使わない）', () => {
    const sh = siteSheet();
    // 凡例の外の「WM」の記号を消し、凡例の外に「水道ﾒｰﾀｰ:」だけ書く
    const texts = sh.texts.filter((t) => !(t.s === 'WM' || t.s === '水道メーター') || t.x > 600).filter((t) => t.s !== 'WM');
    const r = readSite({ ...sh, texts: [...texts, { x: 300, y: 300, h: 7, s: '水道ﾒｰﾀｰ:' }] });
    expect(r.legend).not.toBeNull();
    expect(r.items.filter((x) => x.type === 'waterMeter')).toEqual([{ type: 'waterMeter', p: { x: 300, y: 300 } }]);
  });
  it('「量水器」の横の記号が「WM」でも水道メーターは 1 つ', () => {
    expect(readSite(pg([['量水器', 648, 284], ['WM', 662, 289]])).items).toEqual([{ type: 'waterMeter', p: { x: 662, y: 289 } }]);
  });
  it('前面道路の位置と幅員を読む', () => {
    expect(readSite(pg([['前面道路', 756, 168], ['幅員：5.00ｍ', 757, 213]])).road).toEqual({ p: { x: 756, y: 168 }, width: 5000 });
    expect(readSite(pg([['隣地', 10, 10]])).road).toBeUndefined();
    // 「道路境界線」の文字（境界の線の上にある）があれば、その平均の位置を道路の位置にする
    expect(readSite(pg([['前面道路', 756, 168], ['道路境界線', 509, 205], ['道路境界線', 593, 263]])).road).toEqual({ p: { x: 551, y: 234 } });
  });
  it('凡例のある配置図では、文字の「汚」「量水器」からは置かない（記号で読む）', () => {
    const s = siteSheet();
    const r = readSite({ ...s, texts: [...s.texts, { s: '汚', x: 100, y: 100, h: 7 }, { s: '量水器', x: 120, y: 100, h: 7 }] });
    expect(r.items.filter((x) => x.type === 'manholeSewage')).toHaveLength(4);
    expect(r.items.filter((x) => x.type === 'waterMeter')).toHaveLength(1);
  });
});
