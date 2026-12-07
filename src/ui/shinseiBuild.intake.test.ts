import { describe, expect, test } from 'vitest';
import { buildShinsei } from './shinseiBuild';
import { headerHouse } from '../export/testWaterHouse';
import { BUILTIN_PROFILES } from '../model/municipality';
import { defaultRiserRoot } from '../model/riser';
import type { Doc } from '../model/doc';

const lot = [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }];

describe('竣工の給水立面図（アイソメ）と取出し（独立レビュー I-1）', () => {
  test('実測一覧（asBuilt.segIds・labels）に取出しの合成 ID（_intake…）が入らない', () => {
    const doc0 = headerHouse();
    const doc: Doc = { ...doc0, site: { ...doc0.site, boundary: lot, roads: [{ edge: 0, width: 5000 }] } };
    const uruma = BUILTIN_PROFILES.find((p) => p.id === 'uruma')!;
    const built = buildShinsei('riser', {
      doc, outletId: '', rootId: defaultRiserRoot(doc) ?? '', pick: {},
      profile: uruma, profileMissing: false,
      siteName: 'テスト', date: new Date(2026, 11, 7), matAxis: 'place', asBuiltOn: true,
      suiri: null, mitori: { build: null, loading: false },
    });
    expect(built.error).toBeNull();
    const ab = built.asBuilt!;
    expect(ab.segIds.length).toBeGreaterThan(0);
    expect(ab.segIds.some((id) => id.startsWith('_'))).toBe(false);
    for (const id of ab.segIds) expect(doc.network.segments[id], id).toBeTruthy();
    for (const [id, label] of Object.entries(ab.labels)) expect(label, id).not.toMatch(/^区間\d+ $/);
  });
});
