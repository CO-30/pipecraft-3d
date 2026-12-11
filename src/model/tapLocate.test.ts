import { describe, expect, test } from 'vitest';
import { headerHouse } from '../export/testWaterHouse';
import type { Doc } from './doc';
import { placeFixture, type FixtureType } from './fixtures';
import { resolveIntake, type Intake } from './waterIntake';
import { resolveTapLocate } from './tapLocate';

/** waterIntake.test.ts と同じ敷地（辺 0 が南の道路・幅員 5000）。分水栓は (-1500, -4250) */
function withSite(): Doc {
  const doc = headerHouse();
  return {
    ...doc,
    site: {
      ...doc.site,
      boundary: [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }],
      roads: [{ edge: 0, width: 5000 }],
    },
  };
}
function intakeOf(doc: Doc): Intake {
  const r = resolveIntake(doc);
  if ('reason' in r) throw new Error(r.reason);
  return r;
}
/** ますを置く（existing を付けられる） */
function addManhole(doc: Doc, type: FixtureType, x: number, y: number, existing?: boolean): Doc {
  const r = placeFixture(doc, doc.building.floors[0].id, type, { x, y });
  const d = r.doc, id = r.fixtureId!;
  if (existing) d.fixtures[id] = { ...d.fixtures[id], params: { ...d.fixtures[id].params, existing: true } };
  return d;
}

describe('resolveTapLocate: 分水栓の位置出し（境界からの寸法・三斜）', () => {
  test('offset: 道路境界の近い端点から垂線の足までの距離と、足から分水栓までの距離', () => {
    const doc = withSite();
    const r = resolveTapLocate(doc, intakeOf(doc), 'offset');
    expect(r).toBeDefined();
    if (r?.kind !== 'offset') throw new Error('offset のはず');
    // 分水栓 (-1500,-4250)・辺は (-3000,-3000)→(12000,-3000)。足 (-1500,-3000)。近い端点は (-3000,-3000)
    expect(r.corner).toEqual({ x: -3000, y: -3000 });
    expect(r.foot.x).toBeCloseTo(-1500, 0);
    expect(r.foot.y).toBeCloseTo(-3000, 0);
    expect(r.alongMm).toBeCloseTo(1500, 0);
    expect(r.depthMm).toBeCloseTo(1250, 0); // 幅員 5000 の 1/4
  });
  test('offset: 分水栓が辺の端まで寄っても負の寸法を書かない', () => {
    const doc = withSite();
    const d2 = { ...doc, site: { ...doc.site, waterIntake: { tapOffset: -999999 } } };
    const r = resolveTapLocate(d2, intakeOf(d2), 'offset');
    if (r?.kind !== 'offset') throw new Error('offset のはず');
    expect(r.alongMm).toBeCloseTo(0, 0);
    expect(r.alongMm).toBeGreaterThanOrEqual(0);
  });
  test('tri: 汚水のますから分水栓までの距離。近い順 3 点まで・距離 0 の点は飛ばす', () => {
    let doc = withSite();
    doc = addManhole(doc, 'manholeSewage', -1500, -4250); // 分水栓と同じ点 → 飛ばす
    doc = addManhole(doc, 'manholeSewage', 1500, -4250);
    doc = addManhole(doc, 'manholeSewage', -1500, -250);
    doc = addManhole(doc, 'publicSewage', 5500, -4250);
    doc = addManhole(doc, 'manholeSewage', 9500, -4250); // 4 点目（遠い）→ 入らない
    const r = resolveTapLocate(doc, intakeOf(doc), 'tri');
    if (r?.kind !== 'tri') throw new Error('tri のはず');
    expect(r.refs).toHaveLength(3);
    // 公共汚水枡は常に既設扱いで先に来る。残りは近い順
    expect(r.refs.map((x) => Math.round(x.distMm))).toEqual([7000, 3000, 4000]);
    expect(r.refs.map((x) => x.short)).toEqual(['公汚', '汚', '汚']);
  });
  test('tri: 既設のますを優先する', () => {
    let doc = withSite();
    doc = addManhole(doc, 'manholeSewage', 1500, -4250); // 新設・いちばん近い
    doc = addManhole(doc, 'manholeSewage', 5500, -4250, true);
    doc = addManhole(doc, 'publicSewage', 9500, -4250, true);
    const r = resolveTapLocate(doc, intakeOf(doc), 'tri');
    if (r?.kind !== 'tri') throw new Error('tri のはず');
    // 既設 2 点が先、新設が後
    expect(r.refs.map((x) => Math.round(x.distMm))).toEqual([7000, 11000, 3000]);
  });
  test('tri: 同じ位置の枡は 1 つに数える', () => {
    let doc = withSite();
    doc = addManhole(doc, 'manholeSewage', 1500, -4250);
    doc = addManhole(doc, 'manholeSewage', 1500, -4250); // 重なった枡
    doc = addManhole(doc, 'manholeSewage', -1500, -250);
    const r = resolveTapLocate(doc, intakeOf(doc), 'tri');
    if (r?.kind !== 'tri') throw new Error('tri のはず');
    expect(r.refs).toHaveLength(2);
  });
  test('tri: ますが 2 点未満なら境界からの寸法に切り替える', () => {
    let doc = withSite();
    doc = addManhole(doc, 'manholeSewage', 1500, -4250);
    const r = resolveTapLocate(doc, intakeOf(doc), 'tri');
    expect(r?.kind).toBe('offset');
  });
  test('雨水のますは参照点にしない', () => {
    let doc = withSite();
    doc = addManhole(doc, 'manholeRain', 1500, -4250);
    doc = addManhole(doc, 'manholeRain', 5500, -4250);
    const r = resolveTapLocate(doc, intakeOf(doc), 'tri');
    expect(r?.kind).toBe('offset');
  });
});
