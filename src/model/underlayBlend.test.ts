import { describe, expect, it } from 'vitest';
import { underlayBlend } from './underlay';

describe('下敷きの重ね方（2026-11-29 配置図と平面図を重ねて、建物と道路の関係が見えるように）', () => {
  it('図面（PDF・Jw_cad の線画）は白い紙を透かして重ねる（乗算）。写真・航空写真・地番図はそのまま', () => {
    expect(underlayBlend({ kind: 'pdf' })).toBe('multiply');
    expect(underlayBlend({ kind: 'image' })).toBeUndefined();
    expect(underlayBlend({ kind: 'aerial' })).toBeUndefined();
    expect(underlayBlend({ kind: 'parcels' })).toBeUndefined();
  });
});
