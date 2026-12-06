import { describe, expect, it } from 'vitest';
import { STANDARD_PROFILE } from '../model/municipality';
import { renderDrainPlanSheet } from './drainPlanSheet';
import { renderWaterPlanSheet } from './waterPlanSheet';
import type { Doc } from '../model/doc';
import type { Sheet } from './sheet';
import { findTextOverlaps } from './labelLayout';
import { crowdedDrain, crowdedWater, withLot } from './noOverlap.test';

const meta = { siteName: 'テスト工事', date: new Date(2026, 11, 6) };
type T = { t: 'text'; s: string; x: number; y: number };
const textAt = (sh: Sheet, s: string) => sh.ops.find((o) => o.t === 'text' && (o as T).s === s) as T | undefined;

/** 北（y が大きい）に GL±0、南に GL−500 の点を足す */
const withMarks = (doc: Doc): Doc => {
  const ys = Object.values(doc.network.nodes).map((n) => n.pos.y), xs = Object.values(doc.network.nodes).map((n) => n.pos.x);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  return { ...doc, site: { ...doc.site, groundPoints: [{ x, y: Math.max(...ys) + 2500, gl: 0 }, { x, y: Math.min(...ys) - 2500, gl: -500 }] } };
};

const renders: [string, (d: Doc) => Sheet | undefined, () => Doc][] = [
  ['排水平面図', (d) => renderDrainPlanSheet(d, STANDARD_PROFILE, meta), () => crowdedDrain().doc],
  ['給水平面図', (d) => renderWaterPlanSheet(d, STANDARD_PROFILE, meta), () => crowdedWater().doc],
];

describe('平面図の向き: 画面の平面図と同じ（北＝y が大きい方が紙の上）', () => {
  for (const [name, render, make] of renders) {
    it(`${name}: 北の点は南の点より上に描く（上下が逆にならない）`, () => {
      const sh = render(withMarks(make()))!;
      const n = textAt(sh, 'GL±0'), s = textAt(sh, 'GL−500');
      expect(n && s).toBeTruthy();
      expect(n!.y).toBeLessThan(s!.y);
    });
  }
});

describe('平面図の方位記号（敷地の「北の向き」を入れたときだけ）', () => {
  for (const [name, render, make] of renders) {
    it(`${name}: 北の向きが無ければ方位記号を描かない（仮の向きを書かない）`, () => {
      expect(textAt(render(make())!, 'N')).toBeUndefined();
    });
    it(`${name}: 北が上なら「N」は記号の上、右（90°）なら右に。文字は重ならない`, () => {
      const up = render({ ...make(), site: { ...make().site, north: 0 } })!;
      const right = render({ ...make(), site: { ...make().site, north: 90 } })!;
      const nu = textAt(up, 'N')!, nr = textAt(right, 'N')!;
      expect(nu).toBeTruthy();
      expect(nr).toBeTruthy();
      expect(nr.x - nu.x).toBeGreaterThan(3);
      expect(nr.y - nu.y).toBeGreaterThan(3);
      // 記号は図の上の余白（図の枠の中）
      expect(nu.y).toBeGreaterThan(10);
      expect(findTextOverlaps(up)).toEqual([]);
      expect(findTextOverlaps(right)).toEqual([]);
      const lot = withLot({ doc: { ...make(), site: { ...make().site, north: 225 } } }).doc;
      expect(findTextOverlaps(render(lot)!)).toEqual([]);
    });
  }
});
