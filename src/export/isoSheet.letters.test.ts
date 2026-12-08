import { describe, expect, test } from 'vitest';
import { headerHouse } from './testWaterHouse';
import { BUILTIN_PROFILES } from '../model/municipality';
import type { Doc } from '../model/doc';
import { buildIsometric } from '../model/isometric';
import { renderIsoSheet } from './isoSheet';
import { findTextOverlaps } from './labelLayout';

const lot = [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }];
const withRoad = (doc = headerHouse()): Doc => ({ ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000 }] } });
const meta = { siteName: '糸満市字武富後原364番9', date: new Date(2026, 11, 8), title: '立面図（展開図）' };
const prof = (id: string) => BUILTIN_PROFILES.find((p) => p.id === id)!;
const texts = (id: string, doc = withRoad()) => { const p = prof(id); return renderIsoSheet(buildIsometric(doc, 'water', p), p, meta).ops.filter((o) => o.t === 'text').map((o) => o as { s: string; bold?: boolean }); };

describe('給水立面図に器具英字を書く（糸満市・八重瀬町）', () => {
  test('糸満市: 英字（太字）と器具の名前が別の行で出る。凡例の下に記号の説明', () => {
    const ts = texts('itoman');
    const s = ts.map((t) => t.s);
    for (const l of ['A', 'B', 'W', 'X', 'Z']) expect(s).toContain(l);
    expect(ts.find((t) => t.s === 'W')?.bold).toBe(true);
    expect(s).toContain('サドル分水栓'); // 名前は今までどおり 1 つの文字列
    expect(s).toContain('※A,B,C…:器具 W:量水器');
    expect(s).toContain('X:ヘッダー Z:分水栓');
  });
  test('取出しの無い図でも器具・量水器・ヘッダーには付く（Z と分水栓の説明は出さない）', () => {
    const s = texts('yaese', headerHouse()).map((t) => t.s);
    for (const l of ['A', 'W', 'X']) expect(s).toContain(l);
    expect(s).not.toContain('Z');
    expect(s).toContain('X:ヘッダー');
  });
  test('うるま市: 英字も説明も出ない（従来どおり）', () => {
    const s = texts('uruma').map((t) => t.s);
    for (const l of ['A', 'W', 'X', 'Z', '※A,B,C…:器具 W:量水器', 'X:ヘッダー Z:分水栓']) expect(s).not.toContain(l);
  });
  test('英字つきでも文字が重ならない（糸満市・八重瀬町、取出しあり・なし）', () => {
    for (const id of ['itoman', 'yaese']) for (const doc of [withRoad(), headerHouse()]) {
      const p = prof(id);
      expect(findTextOverlaps(renderIsoSheet(buildIsometric(doc, 'water', p), p, meta)), id).toEqual([]);
    }
  });
});
