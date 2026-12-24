/**
 * 給水の取出し（配水管・サドル分水栓・引込）の自動計算（純関数）。
 * 位置は工事データから決める: 量水器（waterMeter の器具）から、幅員の入った道路の中心線へ最短の点＝分水栓。
 * 量水器・敷地境界・道路の幅員が揃わなければ描かない（reason を返す。無いものを作って書かない）。
 * 管種の既定は自治体の様式（water.intakeDefault。無ければ 配水管 HIVP φ50・引込 HI）。口径は量水器につながる給水管の最大（無ければ 20）。
 * 実物（うるま市タニ邸・糸満市上地邸・八重瀬町大底邸、2026-12-07）の書き方は
 * docs/superpowers/specs/2026-12-07-water-intake-design.md
 */
import type { Doc } from './doc';
import type { Vec2 } from './building';
import { intakeDefaultOf, resolveProfile, type MunicipalityProfile } from './municipality';
import { roadLines } from './site';

export type Intake = {
  tap: Vec2;
  meter: Vec2;
  roadEdge: number;
  /** 配水管を描く線（境界から mainOffset、無ければ幅員の 1/4。道路中心線の一点鎖線と重ならない位置） */
  mainLine: [Vec2, Vec2];
  main: { material: string; diameter: number };
  service: { material: string; diameter: number };
  serviceLenMm: number;
};

/** 線分 a-b 上で p にいちばん近い点とパラメータ t(0〜1) */
function nearestOnSegment(a: Vec2, b: Vec2, p: Vec2): { q: Vec2; t: number; d: number } {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  const q = { x: a.x + dx * t, y: a.y + dy * t };
  return { q, t, d: Math.hypot(p.x - q.x, p.y - q.y) };
}

/** 量水器につながる給水管の最大口径（waterCallouts と同じ決め方）。つながっていなければ 20 */
export function meterDiameter(doc: Doc): number {
  const net = doc.network;
  let d = 0;
  for (const f of Object.values(doc.fixtures)) {
    if (f.type !== 'waterMeter') continue;
    const ids = new Set(Object.values(net.nodes).filter((m) => m.fixtureId === f.id).map((m) => m.id));
    for (const s of Object.values(net.segments)) if ((s.system === 'water' || s.system === 'hotWater') && (ids.has(s.a) || ids.has(s.b))) d = Math.max(d, s.diameter);
  }
  return d || 20;
}

/** 取出しを自動で決める。決められないときは理由（日本語 1 文）。profile: 標準の値を取る様式（省略時は工事に選んである同梱の様式） */
export function resolveIntake(doc: Doc, profile: MunicipalityProfile = resolveProfile(doc.site?.municipalityProfileId, [])): Intake | { reason: string } {
  const meterFx = Object.values(doc.fixtures).find((f) => f.type === 'waterMeter');
  if (!meterFx) return { reason: '量水器を置くと配水管と分水栓を描けます' };
  const meter = { x: meterFx.x, y: meterFx.y };
  const pts = doc.site?.boundary;
  const w = doc.site?.waterIntake;
  const roads = doc.site?.roads ?? [];
  if (!pts?.length || !roads.length) return { reason: '敷地境界と道路を入れると配水管と分水栓を描けます' };
  // 幅員の入った道路のうち、量水器にいちばん近いもの。配水管は境界から mainOffset（道路の中に収める）、無ければ幅員の 1/4 の位置（中心線と重ねない）
  let best: { edge: number; mainLine: [Vec2, Vec2]; near: { q: Vec2; t: number; d: number } } | undefined;
  for (const r of roads) {
    const lines = roadLines(pts, r);
    if (!lines || !r.width) continue;
    const q = Math.min(r.width, w?.mainOffset ?? r.width / 4);
    const mainLine: [Vec2, Vec2] = [
      { x: lines.edge[0].x + lines.out.x * q, y: lines.edge[0].y + lines.out.y * q },
      { x: lines.edge[1].x + lines.out.x * q, y: lines.edge[1].y + lines.out.y * q },
    ];
    const near = nearestOnSegment(mainLine[0], mainLine[1], meter);
    if (!best || near.d < best.near.d) best = { edge: r.edge, mainLine, near };
  }
  if (!best) return { reason: '道路の幅員を入れると配水管と分水栓を描けます' };
  const [a, b] = best.mainLine;
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  // 分水栓: 最短の点から、手直し（辺に沿って mm）。配水管の線の端で止まる
  const off = w?.tapOffset ?? 0;
  const t = L ? Math.max(0, Math.min(1, best.near.t + off / L)) : 0;
  const tap = { x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) };
  const d = meterDiameter(doc);
  const std = intakeDefaultOf(profile);
  return {
    tap, meter, roadEdge: best.edge, mainLine: best.mainLine,
    main: w?.main ?? std.main,
    service: { material: w?.service?.material ?? std.service, diameter: d },
    serviceLenMm: Math.hypot(tap.x - meter.x, tap.y - meter.y),
  };
}

/** 引込の長さの文字（m。小数 2 桁・末尾の 0 は 1 桁まで落とす: 5.13・0.8） */
export function serviceLenText(mm: number): string {
  const s = (mm / 1000).toFixed(2);
  return s.endsWith('0') ? s.slice(0, -1) : s;
}
