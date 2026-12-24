import { describe, expect, test } from 'vitest';
import { headerHouse } from './testWaterHouse';
import { BUILTIN_PROFILES, STANDARD_PROFILE } from '../model/municipality';
import type { Doc } from '../model/doc';
import { buildIsometric } from '../model/isometric';
import { renderIsoSheet } from './isoSheet';
import { findTextOverlaps } from './labelLayout';

const lot = [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }];
const withRoad = (doc = headerHouse()): Doc => ({ ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000 }] } });
const meta = { siteName: 'うるま市与那城屋慶名1292-1', date: new Date(2026, 11, 7), title: '立面図（展開図）' };
const texts = (doc: Doc, profile = STANDARD_PROFILE) => renderIsoSheet(buildIsometric(doc, 'water', profile), profile, meta).ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);

describe('給水立面図（アイソメ）に取出しを描く: 実物3邸の書き方', () => {
  const uruma = BUILTIN_PROFILES.find((p) => p.id === 'uruma')!;
  const yaese = BUILTIN_PROFILES.find((p) => p.id === 'yaese')!;
  test('配水管の名前（2行・市配水管/HIVPφ50）・サドル分水栓・引込の実長・凡例の配水管行', () => {
    const ts = texts(withRoad(), { ...STANDARD_PROFILE, water: undefined }); // 文言の指定が無い自治体
    expect(ts.filter((t) => t === '市配水管').length).toBeGreaterThanOrEqual(2); // 線の脇と凡例
    expect(ts).toContain('HIVPφ50');
    expect(ts).toContain('サドル分水栓');
    expect(ts).toContain('HIVP50×20');
    expect(ts).toContain('HI20×3.25');
  });
  test('うるま市はメーター部材の注記枠 4 行。八重瀬町は「町配水管」', () => {
    const tsU = texts(withRoad(), uruma);
    for (const line of ['G型伸縮止水栓20mm', '量水器20mm(壁埋込型)', '逆止弁付ｼﾓｸ20mm', 'ｸﾞﾛｰﾌﾞﾊﾞﾙﾌﾞ20mm']) expect(tsU).toContain(line);
    const tsY = texts(withRoad(), yaese);
    expect(tsY).toContain('町配水管');
    expect(tsY).not.toContain('市配水管');
  });
  test('取出しの無い図は従来どおり（取出しの文字が出ない）', () => {
    const ts = texts(headerHouse());
    for (const s of ['サドル分水栓', '市配水管', 'G型伸縮止水栓20mm']) expect(ts).not.toContain(s);
  });
  test('全自治体で文字が重ならない（取出しつき）', () => {
    for (const profile of BUILTIN_PROFILES) {
      const sheet = renderIsoSheet(buildIsometric(withRoad(), 'water', profile), profile, meta);
      expect(findTextOverlaps(sheet), profile.name).toEqual([]);
    }
  });
});
