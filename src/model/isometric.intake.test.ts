import { describe, expect, test } from 'vitest';
import { headerHouse } from '../export/testWaterHouse';
import { STANDARD_PROFILE } from './municipality';
import type { Doc } from './doc';
import { buildIsometric } from './isometric';

const lot = [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }];
const withRoad = (doc = headerHouse()): Doc => ({ ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000 }] } });

describe('給水立面図（アイソメ）の取出し: 配水管・サドル分水栓・引込', () => {
  test('境界＋幅員つき道路＋量水器 → 配水管(publicMain)・引込(実長の文字)・分水栓(tapping)・注記枠の口径が入る', () => {
    const iso = buildIsometric(withRoad(), 'water', { ...STANDARD_PROFILE, water: undefined });
    const main = iso.lines.filter((l) => l.publicMain);
    expect(main).toHaveLength(1);
    expect(main[0].label).toBe(''); // 2行の大きな名前は描画側で付ける（×長さ は書かない）
    const service = iso.lines.find((l) => l.segId === '_intakeService');
    expect(service?.label).toBe('HI20×3.25'); // 実長 3250mm（描画長は見栄え）
    expect(service?.system).toBe('water');
    const tap = iso.points.find((p) => p.tapping);
    expect(tap?.label).toBe('サドル分水栓');
    expect(tap?.sub).toBe('HIVP50×20');
    expect(iso.intake?.serviceDiameter).toBe(20);
    // bounds は取出しの端点を含む（枠に収まる）
    for (const l of [main[0], service!]) {
      for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]] as const) {
        expect(x).toBeGreaterThanOrEqual(iso.bounds.minX - 1e-6);
        expect(x).toBeLessThanOrEqual(iso.bounds.maxX + 1e-6);
        expect(y).toBeGreaterThanOrEqual(iso.bounds.minY - 1e-6);
        expect(y).toBeLessThanOrEqual(iso.bounds.maxY + 1e-6);
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      }
    }
  });
  test('敷地なし → 何も足さない。排水の図にも足さない', () => {
    const plain = buildIsometric(headerHouse(), 'water', STANDARD_PROFILE);
    expect(plain.lines.some((l) => l.publicMain)).toBe(false);
    expect(plain.points.some((p) => p.tapping)).toBe(false);
    expect(plain.intake).toBeUndefined();
    const drain = buildIsometric(withRoad(), 'drain', STANDARD_PROFILE);
    expect(drain.lines.some((l) => l.publicMain)).toBe(false);
    expect(drain.points.some((p) => p.tapping)).toBe(false);
  });
  test('量水器に管がつながっていない（図に量水器が出ない）→ 足さない', () => {
    const doc = withRoad();
    const meterId = Object.values(doc.fixtures).find((f) => f.type === 'waterMeter')!.id;
    const nodes = Object.fromEntries(Object.entries(doc.network.nodes).filter(([, n]) => n.fixtureId !== meterId));
    const segs = Object.fromEntries(Object.entries(doc.network.segments).filter(([, s]) => nodes[s.a] && nodes[s.b]));
    const iso = buildIsometric({ ...doc, network: { ...doc.network, nodes, segments: segs } }, 'water', STANDARD_PROFILE);
    expect(iso.lines.some((l) => l.publicMain)).toBe(false);
    expect(iso.points.some((p) => p.tapping)).toBe(false);
  });
  test('分水栓と量水器の xy が同じでも NaN を出さない', () => {
    const doc = withRoad();
    // 量水器を配水管の線（y=-4250）の真上に置く
    const fixtures = Object.fromEntries(Object.entries(doc.fixtures).map(([id, f]) => [id, f.type === 'waterMeter' ? { ...f, x: -1500, y: -4250 } : f]));
    const iso = buildIsometric({ ...doc, fixtures }, 'water', STANDARD_PROFILE);
    const bad = [...iso.lines.flatMap((l) => [l.x1, l.y1, l.x2, l.y2]), ...iso.points.flatMap((p) => [p.x, p.y])].some((v) => !Number.isFinite(v));
    expect(bad).toBe(false);
  });
});
