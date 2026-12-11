/**
 * サドル分水栓の「位置出し」（申請図面で分水栓の場所を測って示す寸法）の自動計算（純関数）。
 * 実物（2026-12-07 の 3 邸）の書き方:
 * - うるま市: 道路境界からの寸法（辺に沿う距離と、境界から分水栓までの距離）= 'offset'
 * - 糸満市: 既設汚水枡からの三斜距離（5.4m など。近い枡 3 点）= 'tri'
 * 方式は自治体プロファイル water.tapLocate。値は全て工事データの図形から測る（作り物を書かない）。
 * 三斜の参照点（汚水の枡）が 2 点未満なら 'offset' に切り替え、それも作れなければ undefined。
 */
import type { Doc } from './doc';
import type { Vec2 } from './building';
import { isManhole, MANHOLE_SHORT } from './fixtures';
import { roadLines } from './site';
import type { Intake } from './waterIntake';

export type TapLocate =
  | { kind: 'offset'; corner: Vec2; foot: Vec2; alongMm: number; depthMm: number }
  | { kind: 'tri'; refs: { p: Vec2; distMm: number; /** 図に書く短い名前（汚・公汚 など） */ short: string }[] };

/** 三斜の参照点になる枡（汚水系。雨水は使わない） */
const isSewageManhole = (t: string) => isManhole(t as never) && t !== 'manholeRain' && t !== 'publicRain';

function offsetLocate(doc: Doc, intake: Intake): TapLocate | undefined {
  const bnd = doc.site?.boundary;
  const road = doc.site?.roads?.find((r) => r.edge === intake.roadEdge);
  if (!bnd || !road) return undefined;
  const g = roadLines(bnd, road);
  if (!g) return undefined;
  const [a, b] = g.edge;
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  if (!L2) return undefined;
  const t = Math.max(0, Math.min(1, ((intake.tap.x - a.x) * dx + (intake.tap.y - a.y) * dy) / L2));
  const foot = { x: a.x + dx * t, y: a.y + dy * t };
  const corner = t <= 0.5 ? a : b;
  return {
    kind: 'offset',
    corner,
    foot,
    alongMm: Math.hypot(foot.x - corner.x, foot.y - corner.y),
    depthMm: Math.hypot(intake.tap.x - foot.x, intake.tap.y - foot.y),
  };
}

/** 分水栓の位置出し。method はプロファイルの water.tapLocate（実物のある自治体だけ） */
export function resolveTapLocate(doc: Doc, intake: Intake, method: 'offset' | 'tri'): TapLocate | undefined {
  if (method === 'tri') {
    const refs = Object.values(doc.fixtures)
      .filter((f) => isSewageManhole(f.type))
      .map((f) => ({ p: { x: f.x, y: f.y }, distMm: Math.hypot(f.x - intake.tap.x, f.y - intake.tap.y), /* 公共汚水枡は常に既設扱い */ existing: !!f.params?.existing || f.type === 'publicSewage', short: MANHOLE_SHORT[f.type] ?? '汚' }))
      .filter((r) => r.distMm >= 1)
      // 同じ位置の枡は 1 つに（二重に描かない）
      .filter((r, i, a) => a.findIndex((q) => Math.round(q.p.x) === Math.round(r.p.x) && Math.round(q.p.y) === Math.round(r.p.y)) === i)
      .sort((p, q) => (p.existing === q.existing ? p.distMm - q.distMm : p.existing ? -1 : 1))
      .slice(0, 3)
      .map(({ p, distMm, short }) => ({ p, distMm, short }));
    if (refs.length >= 2) return { kind: 'tri', refs };
  }
  // 三斜の参照点が足りなければ境界からの寸法に切り替える（位置出しの値はどちらも図形の実測。描けないよりは分かる形で渡す）
  return offsetLocate(doc, intake);
}
