import { describe, expect, test } from 'vitest';
import { headerHouse } from '../export/testWaterHouse';
import type { Doc } from './doc';
import { BUILTIN_PROFILES } from './municipality';
import { resolveIntake } from './waterIntake';

/** headerHouse（量水器 (-1500,-1000)）に敷地境界と南側の道路を足す */
function withSite(roadWidth?: number, extraRoad = false): Doc {
  const doc = headerHouse();
  return {
    ...doc,
    site: {
      ...doc.site,
      boundary: [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }],
      roads: [
        { edge: 0, ...(roadWidth ? { width: roadWidth } : {}) },
        ...(extraRoad ? [{ edge: 1, width: 4000 }] : []),
      ],
    },
  };
}

describe('resolveIntake: 量水器と道路から取出し（分水栓・引込）を自動で決める', () => {
  test('量水器から配水管の線へ最短の点が分水栓。引込の長さはその距離', () => {
    const r = resolveIntake(withSite(5000));
    if ('reason' in r) throw new Error(r.reason);
    expect(r.tap).toEqual({ x: -1500, y: -4250 }); // 配水管線 y=-3000-5000/4 の真上
    expect(r.meter.x).toBeCloseTo(-1500, 0);
    expect(r.serviceLenMm).toBeCloseTo(3250, 0);
    expect(r.roadEdge).toBe(0);
    // 標準: 受理された給水平面図の 配水管 HIVP φ75・引込 PE。口径は量水器につながる給水管の最大（headerHouse は 20）
    expect(r.main).toEqual({ material: 'HIVP', diameter: 75 });
    expect(r.service).toEqual({ material: 'PE', diameter: 20 });
    // 標準の値を決めていない自治体は φ50・HI
    const u = resolveIntake(withSite(5000), BUILTIN_PROFILES.find((p) => p.id === 'uruma')!);
    if ('reason' in u) throw new Error(u.reason);
    expect([u.main, u.service]).toEqual([{ material: 'HIVP', diameter: 50 }, { material: 'HI', diameter: 20 }]);
  });
  test('道路が 2 本（角地）なら近い中心線を選ぶ', () => {
    const r = resolveIntake(withSite(5000, true));
    if ('reason' in r) throw new Error(r.reason);
    expect(r.roadEdge).toBe(0);
  });
  test('tapOffset で辺に沿ってずらせる。中心線の端で止まる', () => {
    const doc = withSite(5000);
    const r1 = resolveIntake({ ...doc, site: { ...doc.site, waterIntake: { tapOffset: 2000 } } });
    if ('reason' in r1) throw new Error(r1.reason);
    expect(r1.tap).toEqual({ x: 500, y: -4250 });
    const r2 = resolveIntake({ ...doc, site: { ...doc.site, waterIntake: { tapOffset: -999999 } } });
    if ('reason' in r2) throw new Error(r2.reason);
    expect(r2.tap).toEqual({ x: -3000, y: -4250 }); // 端で止まる
    expect(Number.isFinite(r2.serviceLenMm)).toBe(true);
  });
  test('手直し: 配水管の管種・径、引込の管種', () => {
    const doc = withSite(5000);
    const r = resolveIntake({ ...doc, site: { ...doc.site, waterIntake: { main: { material: 'DIP', diameter: 75 }, service: { material: 'SUS' } } } });
    if ('reason' in r) throw new Error(r.reason);
    expect(r.main).toEqual({ material: 'DIP', diameter: 75 });
    expect(r.service).toEqual({ material: 'SUS', diameter: 20 });
  });
  test('幅員が無い（中心線が引けない）→ 理由', () => {
    const r = resolveIntake(withSite(undefined));
    expect('reason' in r && r.reason).toContain('幅員');
  });
  test('量水器が無い → 理由。境界・道路が無い → 理由', () => {
    const doc = withSite(5000);
    const noMeter: Doc = { ...doc, fixtures: Object.fromEntries(Object.entries(doc.fixtures).filter(([, f]) => f.type !== 'waterMeter')) };
    expect('reason' in resolveIntake(noMeter) && (resolveIntake(noMeter) as { reason: string }).reason).toContain('量水器');
    const noSite = headerHouse();
    expect('reason' in resolveIntake(noSite)).toBe(true);
  });
});

describe('独立レビューの指摘（M-3）: 選択と異常データ', () => {
  test('角地で東の道路が近ければ edge 1 を選ぶ', () => {
    const doc = headerHouse();
    // 量水器 (-1500,-1000)。東の道路(edge1, x=12000, 幅4000)が近くなるよう、量水器を東へ
    const east: Doc = {
      ...doc,
      fixtures: Object.fromEntries(Object.entries(doc.fixtures).map(([id, f]) => [id, f.type === 'waterMeter' ? { ...f, x: 11500, y: 4000 } : f])),
      site: {
        ...doc.site,
        boundary: [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }],
        roads: [{ edge: 0, width: 5000 }, { edge: 1, width: 4000 }],
      },
    };
    const r = resolveIntake(east);
    if ('reason' in r) throw new Error(r.reason);
    expect(r.roadEdge).toBe(1);
    expect(r.tap).toEqual({ x: 13000, y: 4000 }); // x=12000+4000/4
  });
  test('量水器が道路の向こう側（敷地の外）でも NaN を出さない', () => {
    const doc = headerHouse();
    const out: Doc = {
      ...doc,
      fixtures: Object.fromEntries(Object.entries(doc.fixtures).map(([id, f]) => [id, f.type === 'waterMeter' ? { ...f, x: -1500, y: -20000 } : f])),
      site: { ...doc.site, boundary: [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }], roads: [{ edge: 0, width: 5000 }] },
    };
    const r = resolveIntake(out);
    if ('reason' in r) throw new Error(r.reason);
    expect(Number.isFinite(r.tap.x) && Number.isFinite(r.tap.y) && Number.isFinite(r.serviceLenMm)).toBe(true);
  });
});

describe('自治体の標準の値（受理された給水平面図から）と、配水管の位置', () => {
  const at = (id?: string, waterIntake?: NonNullable<Doc['site']>['waterIntake']): Doc => { const d = withSite(6000); return { ...d, site: { ...d.site, ...(id ? { municipalityProfileId: id } : {}), ...(waterIntake ? { waterIntake } : {}) } }; };
  const ok = (...a: Parameters<typeof resolveIntake>) => { const r = resolveIntake(...a); if ('reason' in r) throw new Error(r.reason); return r; };
  test('八重瀬町は 配水管 HIVPφ75・引込 PE。ほかの町は今までどおり', () => {
    const y = ok(at('yaese'));
    expect(y.main).toEqual({ material: 'HIVP', diameter: 75 });
    expect(y.service).toEqual({ material: 'PE', diameter: 20 });
    expect(ok(at('haebaru')).main.diameter).toBe(50);
    expect(ok(at('haebaru')).service.material).toBe('HI');
  });
  test('手で直した値が標準より優先（八重瀬町で HI・φ50 にもできる）', () => {
    const r = ok(at('yaese', { main: { material: 'HIVP', diameter: 50 }, service: { material: 'HI' } }));
    expect(r.main.diameter).toBe(50);
    expect(r.service.material).toBe('HI');
  });
  test('様式を渡せばその標準を使う（自分で作った様式）', () => {
    const own = { ...BUILTIN_PROFILES.find((p) => p.id === 'yaese')!, id: 'own' };
    expect(ok(at('own'), own).main.diameter).toBe(75);
  });
  test('道路境界から配水管までを入れると、その位置に引く。幅員より外には出ない', () => {
    expect(ok(at()).tap.y).toBe(-4500); // 自動は幅員の 1/4
    const r = ok(at(undefined, { mainOffset: 1000 }));
    expect(r.tap.y).toBe(-4000);
    expect(r.serviceLenMm).toBeCloseTo(3000, 0);
    expect(ok(at(undefined, { mainOffset: 99999 })).tap.y).toBe(-9000);
  });
});
