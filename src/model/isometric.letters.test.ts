import { describe, expect, test } from 'vitest';
import { headerHouse } from '../export/testWaterHouse';
import { BUILTIN_PROFILES, STANDARD_PROFILE, type MunicipalityProfile } from './municipality';
import type { Doc } from './doc';
import { buildIsometric, fixtureLetterSeq } from './isometric';

const lot = [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }];
const withRoad = (doc = headerHouse()): Doc => ({ ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000 }] } });
const prof = (id: string): MunicipalityProfile => BUILTIN_PROFILES.find((p) => p.id === id)!;

describe('給水立面図の器具英字（A〜・W・X・Z）', () => {
  test('英字の並び: A..V の次は AA。W・X・Y・Z は器具に使わない', () => {
    expect(fixtureLetterSeq(0)).toBe('A');
    expect(fixtureLetterSeq(21)).toBe('V');
    expect(fixtureLetterSeq(22)).toBe('AA');
    expect(fixtureLetterSeq(23)).toBe('AB');
    for (let i = 0; i < 60; i++) expect(fixtureLetterSeq(i)).not.toMatch(/^[WXYZ]$/);
  });

  test('糸満市・八重瀬町の様式は英字あり、うるま市・南風原町・標準はなし', () => {
    expect(prof('itoman').water?.fixtureLetters).toBe(true);
    expect(prof('yaese').water?.fixtureLetters).toBe(true);
    for (const id of ['uruma', 'haebaru', 'okinawa-city']) expect(prof(id).water?.fixtureLetters ?? false).toBe(false);
    expect(STANDARD_PROFILE.water?.fixtureLetters ?? false).toBe(false);
  });

  test('糸満市の給水立面図はアイソメ（受理された上地邸の実物どおり。平らな系統図だと英字・注記枠が出ない）', () => {
    expect(prof('itoman').riser.lineStyle).toBe('isometric');
    expect(prof('yaese').riser.lineStyle).toBe('isometric');
  });

  test('糸満市: 器具に A から、量水器 W、ヘッダー X、分水栓 Z。バルブには付けない', () => {
    const iso = buildIsometric(withRoad(), 'water', prof('itoman'));
    const meter = iso.points.find((p) => p.type === 'waterMeter');
    expect(meter?.letter).toBe('W');
    for (const h of iso.points.filter((p) => p.type === 'waterHeader' || p.type === 'hotWaterHeader')) expect(h.letter).toBe('X');
    expect(iso.points.find((p) => p.tapping)?.letter).toBe('Z');
    for (const v of iso.points.filter((p) => p.valve)) expect(v.letter).toBeUndefined();
    const fx = iso.points.filter((p) => p.type && p.type !== 'waterMeter' && p.type !== 'waterHeader' && p.type !== 'hotWaterHeader');
    expect(fx.length).toBeGreaterThan(1);
    expect(fx.map((p) => p.letter).sort()).toEqual(fx.map((_, i) => fixtureLetterSeq(i)).sort());
  });

  test('うるま市（英字なし）: どの点にも letter が無い（従来どおり）', () => {
    const iso = buildIsometric(withRoad(), 'water', prof('uruma'));
    expect(iso.points.some((p) => p.letter !== undefined)).toBe(false);
  });

  test('排水の図には付けない', () => {
    const iso = buildIsometric(withRoad(), 'drain', prof('itoman'));
    expect(iso.points.some((p) => p.letter !== undefined)).toBe(false);
  });

  test('器具の登録順を変えても、同じ器具に同じ英字が付く', () => {
    const doc = withRoad();
    const rev: Doc = { ...doc, fixtures: Object.fromEntries(Object.entries(doc.fixtures).reverse()) };
    const key = (d: Doc) => Object.fromEntries(buildIsometric(d, 'water', prof('itoman')).points.filter((p) => p.letter).map((p) => [d.network.nodes[p.nodeId]?.fixtureId ?? p.nodeId, p.letter]));
    expect(key(rev)).toEqual(key(doc));
  });
});

describe('器具英字は水理計算書の器具の記号とそろえる（同じ提出書類で A が別の器具を指さない）', () => {
  for (const which of ['header', 'kawasaki'] as const) test(`糸満市: 立面図の器具の英字 = 水理計算書の同じ器具の記号（${which}）`, async () => {
    const { calcSupply } = await import('./hydraulics/calc');
    const { resolveSupplyRules } = await import('./hydraulics/supplyRules');
    const { kawasakiLike } = await import('./hydraulics/testSupply');
    const doc = which === 'header' ? withRoad() : kawasakiLike().doc;
    const c = calcSupply(doc, resolveSupplyRules({}), { flows: {} });
    if ('error' in c) throw new Error(c.error);
    const iso = buildIsometric(doc, 'water', prof('itoman'));
    let checked = 0;
    for (const o of c.outlets) {
      const p = iso.points.find((q) => doc.network.nodes[q.nodeId]?.fixtureId === o.fixtureId);
      if (!p?.letter || p.type === 'waterMeter') continue;
      expect(p.letter, o.label).toBe(o.letter);
      checked++;
    }
    expect(checked).toBeGreaterThan(1);
  });
});
