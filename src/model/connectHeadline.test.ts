import { describe, expect, it } from 'vitest';
import { connectHeadline } from './connectHeadline';
import type { Network } from './network';

type Sys = Network['segments'][string]['system'];
/** 系統と長さ（mm）の並びから配管網を作る（i 本目は x=0 から x=長さ の直線） */
const net = (pipes: [Sys, number][]): Network => ({
  nodes: Object.fromEntries(pipes.flatMap(([, len], i) => [[`a${i}`, { id: `a${i}`, pos: { x: 0, y: i * 100, z: 0 } }], [`b${i}`, { id: `b${i}`, pos: { x: len, y: i * 100, z: 0 } }]])),
  segments: Object.fromEntries(pipes.map(([system], i) => [`s${i}`, { id: `s${i}`, a: `a${i}`, b: `b${i}`, system, diameter: 20 }])),
}) as Network;

describe('connectHeadline: 自動でつないだ結果の短い一文', () => {
  it('新しく増えた配管だけの長さを系統ごとに m で（排水は汚水・雑排水をまとめる。細かく切れた管も合わせる。0 の系統は書かない）', () => {
    const prev = net([['sewage', 9000]]);
    const next = net([['sewage', 9000], ['sewage', 2000], ['drain', 1500], ['water', 3000], ['water', 1240], ['hotWater', 2000], ['vent', 300]]);
    expect(connectHeadline(prev, next, {})).toBe('まとめてつなぎました（案）。増えた管 排水 3.5m・給水 4.2m・お湯 2.0m・通気 0.3m');
  });
  it('給湯が無ければお湯を書かない', () => {
    expect(connectHeadline(net([]), net([['sewage', 1000], ['water', 1000]]), {})).toBe('まとめてつなぎました（案）。増えた管 排水 1.0m・給水 1.0m');
  });
  it('水理計算の判定と排水の注意の件数を長さより先に（スマホの 2 行で見える）', () => {
    expect(connectHeadline(net([]), net([['sewage', 1000]]), { verdict: '水理計算: 適当', issues: 3 }))
      .toBe('まとめてつなぎました（案）。水理計算: 適当・排水の注意 3 件。増えた管 排水 1.0m');
  });
  it('数えるものが無いとき・注意が 0 件のときは書かない', () => {
    expect(connectHeadline(net([['sewage', 1000]]), net([['sewage', 1000]]), { issues: 0 })).toBe('まとめてつなぎました（案）');
  });
  it('前からある管を途中で分けて（分岐）つないでも、前からある長さは数えない', () => {
    const prev = net([['sewage', 4000]]);
    // 4m の管が 1.5m と 2.5m に分かれ、1m の枝が増えた
    const split: Network = net([['sewage', 1500], ['sewage', 2500], ['sewage', 1000]]);
    expect(connectHeadline(prev, split, {})).toBe('まとめてつなぎました（案）。増えた管 排水 1.0m');
  });
  it('前に落とした短い管を長く引き直したときは、増えた分だけ', () => {
    expect(connectHeadline(net([['sewage', 300]]), net([['sewage', 2300]]), {})).toBe('まとめてつなぎました（案）。増えた管 排水 2.0m');
  });
  it('ごく短い（0.05m 未満）だけの系統は 0.0m と書かない', () => {
    expect(connectHeadline(net([]), net([['sewage', 1000], ['vent', 20]]), {})).toBe('まとめてつなぎました（案）。増えた管 排水 1.0m');
  });
});
