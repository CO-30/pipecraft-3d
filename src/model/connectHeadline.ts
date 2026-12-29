/**
 * 「まとめてつなぐ」の結果を件数・長さ中心の短い一文にする（お知らせの先頭。スマホは 2 行だけ見せるため、まず結果が分かるように）。
 * 例: 「まとめてつなぎました（案）。水理計算: 適当・排水の注意 2 件。増えた管 排水 12.3m・給水 25.1m・お湯 14.0m」（新しいマスの数は後ろの詳しい文にある）
 */
import { segmentLength, type Network } from './network';

type Sys = Network['segments'][string]['system'];
/** 数える系統（汚水・雑排水は「排水」にまとめる）。並びはこの順 */
const GROUPS: { label: string; systems: Sys[] }[] = [
  { label: '排水', systems: ['sewage', 'drain'] },
  { label: '給水', systems: ['water'] },
  { label: 'お湯', systems: ['hotWater'] },
  { label: '通気', systems: ['vent'] },
];

/** 配管の長さ（m）を系統の組ごとに */
const lengthOf = (net: Network, systems: Sys[]) => Object.values(net.segments).filter((s) => systems.includes(s.system)).reduce((a, s) => a + segmentLength(net, s.id), 0) / 1000;

/**
 * prev から next で増えた配管の長さを系統ごとに一文にする（管は分岐・曲がりで細かく切れるので、本数ではなく長さ）。
 * 前からある管を途中で分けて枝をつないでも前の長さを数えないよう、新しい管ではなく系統ごとの合計の差（増えた分）で数える。
 * まとめてつなぐが消すのは、前に落とした短い立て管を長く引き直すときだけ（dropPipes）なので、差は増えた長さになる。減った系統は書かない
 */
export function connectHeadline(prev: Network, next: Network, o: { verdict?: string; issues?: number }): string {
  const meters = GROUPS.map((g) => ({ label: g.label, m: lengthOf(next, g.systems) - lengthOf(prev, g.systems) })).filter((c) => c.m >= 0.05);
  const what = meters.map((c) => `${c.label} ${c.m.toFixed(1)}m`).join('・');
  // スマホは 2 行だけ見えるので、直す必要があるか（水理計算・排水の注意）を先に、長さは後ろに
  const check = [o.verdict ?? '', o.issues ? `排水の注意 ${o.issues} 件` : ''].filter(Boolean).join('・');
  return ['まとめてつなぎました（案）', check, what ? `増えた管 ${what}` : ''].filter(Boolean).join('。');
}
