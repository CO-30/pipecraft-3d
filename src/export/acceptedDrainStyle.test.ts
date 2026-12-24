/**
 * 受理された排水の図面（指定工事店「夢設備」作、南風原町の受理図ほか）の書き方に合わせる（2026-12-24 ユーザー:「排水も正解に 100% 同じように」）。
 * 実物の分析: 文字はすべて黒で線だけ色分け（新設＝赤・既設＝青）、平面図に図名・縮尺は無い、桝は「①」の下に「H＝410」（全角の＝）、
 * 公共は「既設公共汚水桝」「H＝1.100」（m）、縦断図の桝の縦線は黒の一点鎖線、縮尺は矢印 2 本、器具からの枝は VU50 以上、汚水桝は小口径桝 φ150。
 */
import { describe, expect, test } from 'vitest';
import { haebaruCase } from '../sample/haebaruCase';
import { BUILTIN_PROFILES, STANDARD_PROFILE } from '../model/municipality';
import { buildProfile, extractRoute, trimToManholes } from '../model/profileDrawing';
import { buildIsometric, isoManholeLabels } from '../model/isometric';
import { renderDrainPlanSheet } from './drainPlanSheet';
import { renderProfileSheet } from './profileSheet';
import { findTextOverlaps } from './labelLayout';
import type { Sheet } from './sheet';
import { autoConnect } from '../model/autoConnect';
import { placeFixture } from '../model/fixtures';
import { testSite } from '../model/drainSolve/testSite';
import { withArt } from './testWaterHouse';

const H = BUILTIN_PROFILES.find((p) => p.id === 'haebaru')!;
const yaese = BUILTIN_PROFILES.find((p) => p.id === 'yaese')!;
const date = new Date(2026, 11, 24);
type T = Extract<Sheet['ops'][number], { t: 'text' }>;
const textOps = (s: Sheet) => s.ops.filter((o): o is T => o.t === 'text');

function model(p = H) {
  const { doc, publicPort } = haebaruCase({ twoFloors: true });
  const r = extractRoute(doc.network, publicPort);
  if (!('route' in r)) throw new Error('経路が取れない');
  return { doc, m: buildProfile(doc, trimToManholes(doc, r.route), p, '排水設備 縦断図') };
}

describe('受理図の書き方（南風原町・八重瀬町・うるま市）', () => {
  test('八重瀬町の排水は南風原町と同じ書き方（同じ指定工事店の様式）', () => {
    expect(yaese.paper.acceptedStyle).toBe(true);
    expect(yaese.profileTable.manholeText).toBe('naikeiFuka');
    expect(yaese.paper.legend).toBe('box');
    expect(yaese.drainDesign).toEqual({ minBranch: 50, manholeDiameter: 150 });
    expect(STANDARD_PROFILE.paper.acceptedStyle).toBeUndefined();
  });

  test('平面図: 図名・縮尺を書かず、文字は黒。桝は番号と深さの 2 段、公共は m', () => {
    const { doc, m } = model();
    const sheet = renderDrainPlanSheet(doc, H, { siteName: 'x', date, manholeLabels: isoManholeLabels([m], { accepted: true }) })!;
    const ts = textOps(sheet);
    expect(ts.some((o) => o.s === '平面図' || o.s.startsWith('S=1/'))).toBe(false);
    for (const s of ['①', 'H＝410', '②', 'H＝450', '③', 'H＝600-1280', '⑤', 'H＝520-1035', '既設公共汚水桝', 'H＝1.100']) expect(ts.map((o) => o.s)).toContain(s);
    // 線は赤・青、文字に色を付けない
    expect(ts.filter((o) => o.color === H.colors.newWork || o.color === H.colors.existing)).toEqual([]);
    expect(sheet.ops.some((o) => o.t === 'line' && o.color === H.colors.newWork)).toBe(true);
    // 器具の名前は実物の呼び方
    expect(ts.map((o) => o.s)).toEqual(expect.arrayContaining(['流し台', 'UB']));
    expect(findTextOverlaps(sheet)).toEqual([]);
  });

  test('標準の様式は従来どおり（図名・縮尺あり、桝の文字は 1 行の H=）', () => {
    const { doc, m } = model(STANDARD_PROFILE);
    const sheet = renderDrainPlanSheet(doc, STANDARD_PROFILE, { siteName: 'x', date, manholeLabels: isoManholeLabels([m]) })!;
    const ts = textOps(sheet).map((o) => o.s);
    expect(ts).toContain('平面図');
    expect(ts.some((s) => /^S=1\//.test(s))).toBe(true);
  });

  test('立面図・縦断面図: 自治体名の副題なし、文字は黒、桝の縦線は黒の一点鎖線、縮尺に矢じり', () => {
    const { doc, m } = model();
    const iso = buildIsometric(doc, 'drain', H, { manholeLabels: isoManholeLabels([m], { accepted: true }) });
    const sheet = renderProfileSheet(m, { siteName: 'x', date }, iso);
    const ts = textOps(sheet);
    expect(ts.some((o) => o.s === `（${H.name}）`)).toBe(false);
    expect(ts.some((o) => o.s.startsWith('※ 公共桝の管底'))).toBe(false);
    expect(ts.filter((o) => o.color === H.colors.newWork || o.color === H.colors.existing).map((o) => o.s)).toEqual([]);
    expect(ts.map((o) => o.s)).toEqual(expect.arrayContaining(['① H＝410', '既設公共汚水桝 H＝1.100', '流し台', '洗面器', 'UB']));
    // 一点鎖線（黒の短い線が縦に並ぶ）
    const vertical = sheet.ops.filter((o) => o.t === 'line' && o.color === '#1f2328' && Math.abs(o.x1 - o.x2) < 0.01 && Math.abs(o.y2 - o.y1) <= 3.01);
    expect(vertical.length).toBeGreaterThan(20);
    // 縮尺の矢じり（開いた折れ線 2 本）
    expect(sheet.ops.filter((o) => o.t === 'poly' && o.pts.length === 3 && !o.close).length).toBeGreaterThanOrEqual(2);
    expect(findTextOverlaps(sheet)).toEqual([]);
  });
});

describe('受理図の決まりで作る', () => {
  test('径の入っていない汚水桝は小口径桝 φ150（縦断図の名前）', () => {
    const { doc, publicPort } = haebaruCase();
    // 径を消す（自動で置いた桝と同じ）
    const d = { ...doc, fixtures: Object.fromEntries(Object.entries(doc.fixtures).map(([k, f]) => [k, f.type === 'manholeSewage' ? { ...f, params: { ...f.params, diameter: undefined } } : f])) };
    const r = extractRoute(d.network, publicPort);
    if (!('route' in r)) throw new Error('経路が取れない');
    const m = buildProfile(d, trimToManholes(d, r.route), H, 'x');
    expect(m.nodes[0].manhole?.name).toBe('NO.1小口径桝');
    expect(m.nodes[0].manhole?.diameter).toBe(150);
    expect(m.nodes.at(-1)!.manhole?.diameter).toBe(250); // 公共は元の径のまま
    const s = buildProfile(d, trimToManholes(d, r.route), STANDARD_PROFILE, 'x');
    expect(s.nodes[0].manhole?.diameter).toBe(300);
  });

  test('器具からの排水管は VU50 以上（洗面台・手洗器の口は φ40）', () => {
    const t = testSite(-1200, -4000);
    let doc = t.doc;
    doc = placeFixture(doc, t.floorId, 'washbasin', { x: 1500, y: 1500 }).doc;
    doc = placeFixture(doc, t.floorId, 'handWash', { x: 2500, y: 1500 }).doc;
    const dia = (d: typeof doc) => {
      const ids = new Set(Object.values(d.network.nodes).filter((n) => n.fixtureId && ['washbasin', 'handWash'].includes(d.fixtures[n.fixtureId].type) && n.portId === 'drain').map((n) => n.id));
      return Object.values(d.network.segments).filter((s) => ids.has(s.a) || ids.has(s.b)).map((s) => s.diameter);
    };
    const def = autoConnect(doc).doc;
    expect(dia(def)).toContain(40);
    const acc = autoConnect(doc, { drainRules: { minBranch: 50 } }).doc;
    expect(dia(acc).length).toBeGreaterThan(0);
    expect(dia(acc).every((d) => d >= 50)).toBe(true);
  });
});

describe('器具の真下に落とすボタンも最小口径を守る', () => {
  test('minDrain を渡すと φ40 の口も φ50 で落とす', async () => {
    const { dropFixturePipes } = await import('../model/dropPipes');
    const t = testSite(-1200, -4000);
    const doc = placeFixture(t.doc, t.floorId, 'washbasin', { x: 1500, y: 1500 }).doc;
    const drains = (d: typeof doc) => Object.values(d.network.segments).filter((s) => s.system === 'drain').map((s) => s.diameter);
    expect(drains(dropFixturePipes(doc).doc)).toEqual([40]);
    expect(drains(dropFixturePipes(doc, undefined, undefined, { minDrain: 50 }).doc)).toEqual([50]);
  });
});

describe('排水平面図の 1 階と 2 階の並び（給水平面図と同じ設定）', () => {
  const floorY = (sheet: Sheet, name: string) => textOps(sheet).find((o) => o.s === name)!;
  test('上下（column）は 2 階が 1 階の下、左右（row）は 2 階が 1 階の左。壁は 2 本線', () => {
    const { doc, m } = model();
    const labels = isoManholeLabels([m], { accepted: true });
    const col = renderDrainPlanSheet(doc, H, { siteName: 'x', date, manholeLabels: labels, floors: 'column' })!;
    expect(floorY(col, '2階').y).toBeGreaterThan(floorY(col, '1階').y + 10);
    const row = renderDrainPlanSheet(doc, H, { siteName: 'x', date, manholeLabels: labels, floors: 'row' })!;
    expect(floorY(row, '2階').x).toBeLessThan(floorY(row, '1階').x);
    expect(Math.abs(floorY(row, '2階').y - floorY(row, '1階').y)).toBeLessThan(40);
    for (const s of [col, row]) expect(findTextOverlaps(s)).toEqual([]);
  });
});

describe('排水平面図の建物の中（給水平面図と同じ下図の設定）', () => {
  const strokes = (s: Sheet) => s.ops.filter((o) => o.t === 'strokes').length;
  test('取り込んだ図面の線があれば下図に描き、図面にある壁は 2 本線を重ねない。walls・blank は下図を描かない', () => {
    const { doc, m } = model();
    const labels = isoManholeLabels([m], { accepted: true });
    const art = withArt(doc);
    const lines = (s: Sheet) => s.ops.filter((o) => o.t === 'line').length;
    const drawing = renderDrainPlanSheet(art, H, { siteName: 'x', date, manholeLabels: labels })!;
    const walls = renderDrainPlanSheet(art, H, { siteName: 'x', date, manholeLabels: labels, inside: 'walls' })!;
    const blank = renderDrainPlanSheet(art, H, { siteName: 'x', date, manholeLabels: labels, inside: 'blank' })!;
    expect(strokes(drawing)).toBeGreaterThan(0);
    expect(strokes(walls)).toBe(0);
    expect(strokes(blank)).toBe(0);
    expect(lines(drawing)).toBeLessThan(lines(walls));
    expect(lines(blank)).toBeLessThan(lines(walls));
    for (const s of [drawing, walls, blank]) expect(findTextOverlaps(s)).toEqual([]);
  });
  test('標準の書き方は今までどおり（下図を描かない）', () => {
    const { doc } = model();
    expect(strokes(renderDrainPlanSheet(withArt(doc), STANDARD_PROFILE, { siteName: 'x', date })!)).toBe(0);
  });
});
