import { describe, expect, it } from 'vitest';
import { irohaNumber, readGrid, readKanaGrid, type PText } from './sheet';

const t = (s: string, x: number, y: number, h = 6): PText => ({ s, x, y, h });
/** いろは（横、下の行）と数字（縦、右の列）の番付。紙の y は下向きなので数字は上へ行くほど y が小さい */
const iroha = ['い', 'ろ', 'は', 'に', 'ほ'].map((s, i) => t(s, 100 + i * 25, 500));
const nums = ['1', '2', '3', '4'].map((s, i) => t(s, 260, 470 - i * 25));

describe('いろは番付の通り芯（2026-11-29 実物の平面詳細図）', () => {
  it('「い」→1、「ろ」→2、カタカナ・「は通り」も読む。いろは以外は null', () => {
    expect(irohaNumber('い')).toBe(1);
    expect(irohaNumber('ロ')).toBe(2);
    expect(irohaNumber('は通り')).toBe(3);
    expect(irohaNumber('を')).toBe(12);
    expect(irohaNumber('LDK')).toBeNull();
    expect(irohaNumber('いろ')).toBeNull();
  });

  it('いろはが横・数字が縦 → いろは が X、数字が Y', () => {
    const g = readKanaGrid([...iroha, ...nums])!;
    expect(g.xs.map((l) => [l.n, l.pos])).toEqual([[1, 100], [2, 125], [3, 150], [4, 175], [5, 200]]);
    expect(g.ys.map((l) => [l.n, l.pos])).toEqual([[1, 470], [2, 445], [3, 420], [4, 395]]);
  });

  it('階段の段の番号（横に 1〜11、間隔 6pt）が混ざっても、縦の番付の数字を採る', () => {
    const stairs = Array.from({ length: 11 }, (_, i) => t(String(i + 1), 120 + i * 6, 300, 4));
    const g = readKanaGrid([...iroha, ...nums, ...stairs])!;
    expect(g.ys.map((l) => l.pos)).toEqual([470, 445, 420, 395]);
  });

  it('階段の段の番号が縦に並んでいても（間隔 5pt）、番付の数字の列を採る。番付の数字が無ければ通り芯にしない', () => {
    const column = Array.from({ length: 16 }, (_, i) => t(String(i + 1), 150, 480 - i * 5, 4));
    expect(readKanaGrid([...iroha, ...nums, ...column])!.ys.map((l) => l.pos)).toEqual([470, 445, 420, 395]);
    expect(readKanaGrid([...iroha, ...column])).toBeNull();
  });
  it('いろはが縦・数字が横（漢数字）なら、数字が X', () => {
    const k = ['イ', 'ロ', 'ハ'].map((s, i) => t(s, 80, 400 - i * 30));
    const n = ['一', '二', '三', '四'].map((s, i) => t(s, 100 + i * 30, 430));
    const g = readKanaGrid([...k, ...n])!;
    expect(g.xs.map((l) => l.n)).toEqual([1, 2, 3, 4]);
    expect(g.ys.map((l) => l.n)).toEqual([1, 2, 3]);
  });

  it('いろはが 2 つしか無い・数字の並びが無いときは通り芯にしない', () => {
    expect(readKanaGrid([...iroha.slice(0, 2), ...nums])).toBeNull();
    expect(readKanaGrid(iroha)).toBeNull();
  });

  it('readGrid: X1・Y1 が無ければ いろは番付を使う。X1・Y1 があれば今まで通り', () => {
    expect(readGrid([...iroha, ...nums])?.xs.length).toBe(5);
    const xy = [t('X1', 100, 600), t('X2', 200, 600), t('Y1', 50, 500), t('Y2', 50, 400)];
    expect(readGrid([...xy, ...iroha, ...nums])?.xs.map((l) => l.pos)).toEqual([100, 200]);
  });
});
