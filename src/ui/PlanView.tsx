/**
 * 2D平面図。共通ストアの Doc（建物＋配管）から描画し、編集結果も共通ストアへ書き込む。
 * 1本指: ツールに応じた作図・選択・移動 / 2本指: 拡大縮小・移動（編集と干渉しない）。
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { analyzeFittings } from '../model/fittings';
import { noteNumbers } from '../model/notes';
import { DIFF_COLOR, useCompare } from './useCompare';
import { arcPoints, pbBendArcs, trimmedEnds } from '../model/pbBends';
import { activeFloorElevation, isUnderFloor, useStore } from '../state/store';
import { focusView } from './planFocus';
import { hitTestPlan, orthoSnap, simplify, type HitFilter, type Vec2 } from '../model/geometry';
import { hitTestBuilding } from '../model/buildingHit';
import { floorById, roomArea, wallLength } from '../model/building';
import { pointInPolygon } from '../model/roomOps';
import { connectedComponent, segmentLength, segmentsAt, type Network } from '../model/network';
import { FIXTURE_CATALOG, fixtureCorners, fixtureSize, isManhole, MANHOLE_SHORT, portSystem } from '../model/fixtures';
import { planSymbol, type Fill2D, type Prim2D } from '../model/fixtureShapes';
import { levelSummary, underfloorText } from '../model/levels';
import { SELECT_COLOR, systemColor, useColors } from './colors';
import { artPath } from '../model/floorArt';
import { underlayBlend, underlayCorners, underlayDrawOpacity } from '../model/underlay';
import { outlineLoop } from '../model/sketch';
import { pointInRing } from '../model/geo';
import { edgeLength, hitSite, roadLines } from '../model/site';
import { memberCorners, membersOf, stairSteps } from '../model/members';
import { findConnectCandidate } from '../model/connect';
import { useTrace, TRACE_COLOR } from './useTrace';

type ViewT = { scale: number; ox: number; oy: number }; // px/mm, 画面上の原点位置
type Gesture =
  | { kind: 'stroke'; tool: 'pipe' | 'wall' | 'outline' | 'site'; startNodeId?: string; branchSegId?: string; portDownId?: string }
  | { kind: 'dragSiteVertex'; i: number }
  | { kind: 'room'; start: Vec2 }
  | { kind: 'split'; start: Vec2 }
  | { kind: 'dragNode'; nodeId: string; startPx: Vec2 }
  | { kind: 'dragSeg'; segId: string; start: Vec2 }
  | { kind: 'dragFixture'; fixtureId: string; offset: Vec2 }
  | { kind: 'dragNote'; noteId: string; offset: Vec2; startPx: Vec2; moving: boolean }
  | { kind: 'tapNote'; startPx: Vec2 }
  | { kind: 'dragCorner'; cornerId: string }
  | { kind: 'dragWall'; wallId: string; start: Vec2 }
  | { kind: 'dragUnderlay'; id: string; start: Vec2 }
  | { kind: 'pan'; last: Vec2 }
  | { kind: 'pinch'; dist: number; mid: Vec2; view: ViewT };

const HIT_PX = 22; // 指で押しやすいヒット半径
/** メモのピン: 指す点から少し上に丸（番号）を出す。丸を指で押せる半径 */
const NOTE_PIN_DY = -20, NOTE_HIT_PX = 18;
/** 吹き出しの本文: 1 行 17 字・5 行まで（あふれたら …） */
function wrapNote(text: string): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const chars = [...para];
    if (!chars.length) { out.push(''); continue; }
    for (let i = 0; i < chars.length; i += 17) out.push(chars.slice(i, i + 17).join(''));
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.length > 5 ? [...out.slice(0, 4), out[4].slice(0, 15) + '…'] : out;
}
const GRID_SNAP = 50; // 壁・部屋の座標を50mm単位に丸める
const snapGrid = (p: Vec2): Vec2 => ({ x: Math.round(p.x / GRID_SNAP) * GRID_SNAP, y: Math.round(p.y / GRID_SNAP) * GRID_SNAP });
/** 縦の区間（立て管）か（平面上の長さがほぼ0） */
const isVertical = (net: Network, segId: string) => {
  const s = net.segments[segId];
  const a = net.nodes[s.a].pos, b = net.nodes[s.b].pos;
  return Math.hypot(a.x - b.x, a.y - b.y) < 1;
};
/** 高さがこの差(mm)以内の配管にだけ自動で接続する（平面で交差する別高さの配管にはつながない） */
export const CONNECT_Z_TOL = 150;
const nearZ = (zRange: NonNullable<HitFilter['zRange']>, z: number) => (z0: number, z1: number) =>
  zRange(z0, z1) && z1 >= z - CONNECT_Z_TOL && z0 <= z + CONNECT_Z_TOL;
/** ドラッグ中のノードを落とせる相手を探す（自分・直接つながった相手・高さが違う配管は除く） */
function dropTargetFor(net: Network, nodeId: string, w: Vec2, tol: number, zRange: NonNullable<HitFilter['zRange']>) {
  const segs = segmentsAt(net, nodeId);
  const excludeNodes = new Set([nodeId, ...segs.map((s) => (s.a === nodeId ? s.b : s.a))]);
  const excludeSegments = new Set(segs.map((s) => s.id));
  const hit = hitTestPlan(net, w, tol, { zRange: nearZ(zRange, net.nodes[nodeId].pos.z), excludeNodes, excludeSegments });
  return hit && segZOk(net, hit, w, net.nodes[nodeId].pos.z) ? hit : null;
}
/** 区間に接続する場合、接続点での区間の高さが z に近いか（斜めの区間も考慮） */
function segZOk(net: Network, hit: NonNullable<ReturnType<typeof hitTestPlan>>, w: Vec2, z: number) {
  if (hit.type === 'node') return Math.abs(net.nodes[hit.id].pos.z - z) <= CONNECT_Z_TOL;
  const s = net.segments[hit.id];
  const a = net.nodes[s.a].pos, b = net.nodes[s.b].pos;
  const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const t = L2 ? Math.max(0, Math.min(1, ((w.x - a.x) * (b.x - a.x) + (w.y - a.y) * (b.y - a.y)) / L2)) : 0.5;
  return Math.abs(a.z + (b.z - a.z) * t - z) <= CONNECT_Z_TOL;
}

/** 「図面で見る」の合図をどこまで処理したか（図面を開き直しても同じ合図で何度も寄せない） */
let handledFocusSeq = 0;

/** 表示範囲に建物全体が入る初期ビュー */
function fitView(w: number, h: number, bounds: { x0: number; y0: number; x1: number; y1: number } | null): ViewT {
  const bx = bounds ?? { x0: 0, y0: 0, x1: 8000, y1: 6000 };
  const pad = 40;
  const scale = Math.min((w - pad * 2) / Math.max(1000, bx.x1 - bx.x0), (h - pad * 2) / Math.max(1000, bx.y1 - bx.y0), 0.3);
  return { scale, ox: pad - bx.x0 * scale + (w - pad * 2 - (bx.x1 - bx.x0) * scale) / 2, oy: h - pad + bx.y0 * scale - (h - pad * 2 - (bx.y1 - bx.y0) * scale) / 2 };
}

export function PlanView() {
  const building = useStore((s) => s.doc.building);
  const net = useStore((s) => s.doc.network);
  const tool = useStore((s) => s.tool);
  const sel = useStore((s) => s.selection);
  // 表示の切り替え（すべて／配管だけ／設備だけ／建物だけ）。3D と同じく 2D でも効かせる（ghost=薄く、hide=描かない。タップの判定は変えない）
  const vis = useStore((s) => s.visibility);
  const trace = useTrace();
  const cmp = useCompare();
  const floorId = useStore((s) => s.activeFloorId);
  const dimFloor = useStore((s) => s.dimWizard?.floorId);
  const underFloor = useStore(isUnderFloor);
  const levelBuilding = useStore((s) => s.doc.building);
  const levelSite = useStore((s) => s.doc.site);
  const underRange = useMemo(() => (underFloor ? underfloorText(levelSummary(levelBuilding, levelSite)) : null), [underFloor, levelBuilding, levelSite]);
  const svgRef = useRef<SVGSVGElement>(null);
  /** メモを置いた直後（タッチの互換 mousedown で入力欄のフォーカスを外さない） */
  const justPlaced = useRef(false);
  const [view, setView] = useState<ViewT | null>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [stroke, setStrokeState] = useState<Vec2[] | null>(null);
  // なぞっている点はすぐ参照できる所にも持つ。動きと指を離すのが同じ処理の中で続けて届くと（重い端末）、
  // 離したときの関数から見える stroke（描いた時点の値）に最後の点が入っていないことがある（2026-11-27）
  const strokeRef = useRef<Vec2[] | null>(null);
  const setStroke = (v: Vec2[] | null) => { strokeRef.current = v; setStrokeState(v); };
  const [roomPreview, setRoomPreview] = useState<{ a: Vec2; b: Vec2 } | null>(null);
  const [splitPreview, setSplitPreview] = useState<{ a: Vec2; b: Vec2 } | null>(null);
  const underlays = useStore((s) => s.doc.underlays);
  const showUnderlays = useStore((s) => s.showUnderlays);
  const activeUnderlayId = useStore((s) => s.activeUnderlayId);
  const scalePick = useStore((s) => s.scalePick);
  const fixtures = useStore((s) => s.doc.fixtures);
  const notes = useStore((s) => s.doc.notes);
  const showNotes = useStore((s) => s.showNotes);
  const noteNums = useMemo(() => noteNumbers(notes), [notes]);
  useColors((c) => c.overrides);
  const bendArcs = useMemo(() => pbBendArcs(net, analyzeFittings(net, fixtures)), [net, fixtures]);
  const [dropHit, setDropHit] = useState<ReturnType<typeof hitTestPlan>>(null);
  const pointers = useRef(new Map<number, Vec2>());
  const gesture = useRef<Gesture | null>(null);

  // サイズ監視と初期フィット
  useEffect(() => {
    const el = svgRef.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
      setView((v) => {
        if (v) return v;
        const cs = Object.values(useStore.getState().doc.building.corners);
        const bounds = cs.length ? { x0: Math.min(...cs.map((c) => c.x)), y0: Math.min(...cs.map((c) => c.y)), x1: Math.max(...cs.map((c) => c.x)), y1: Math.max(...cs.map((c) => c.y)) } : null;
        return fitView(r.width, r.height, bounds);
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 新しく取り込んだ下敷きが画面からはみ出すとき（実寸の CAD 図面など）は、全体が見えるように表示を合わせる
  const knownUnderlays = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = Object.keys(underlays ?? {});
    const known = knownUnderlays.current;
    knownUnderlays.current = new Set(ids);
    if (!known || !view || !(size.w > 0 && size.h > 0)) return;
    const u = ids.filter((id) => !known.has(id)).map((id) => underlays![id]).find((x) => x.floorId === floorId);
    if (!u) return;
    const cs = underlayCorners(u);
    const b = { x0: Math.min(...cs.map((c) => c.x)), y0: Math.min(...cs.map((c) => c.y)), x1: Math.max(...cs.map((c) => c.x)), y1: Math.max(...cs.map((c) => c.y)) };
    const sx = (x: number) => x * view.scale + view.ox, sy = (y: number) => -y * view.scale + view.oy;
    if (sx(b.x0) >= 0 && sx(b.x1) <= size.w && sy(b.y1) >= 0 && sy(b.y0) <= size.h) return;
    setView(fitView(size.w, size.h, b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [underlays]);

  // 「敷地」の道具に切り替えたとき・敷地境界ができたときだけ、敷地境界（道路の向こう側まで）が画面の端にかかる・はみ出すなら
  // 建物と敷地の全体が余白つきで見えるように合わせる（スマホで角のつまみを指で押せるように）。編集のたびには動かさない
  const siteBnd = levelSite?.boundary, siteRoads = levelSite?.roads;
  const hasSite = !!siteBnd && siteBnd.length >= 3;
  const siteFitKey = useRef('');
  useEffect(() => {
    if (!view || !(size.w > 0 && size.h > 0)) return;
    const key = `${tool === 'site'}|${hasSite}`;
    const prev = siteFitKey.current;
    siteFitKey.current = key;
    if (prev === key || tool !== 'site' || !hasSite) return;
    const ps = [...siteBnd!, ...(siteRoads ?? []).flatMap((r) => roadLines(siteBnd!, r)?.far ?? []), ...Object.values(useStore.getState().doc.building.corners)];
    const b = { x0: Math.min(...ps.map((c) => c.x)), y0: Math.min(...ps.map((c) => c.y)), x1: Math.max(...ps.map((c) => c.x)), y1: Math.max(...ps.map((c) => c.y)) };
    const sx = (x: number) => x * view.scale + view.ox, sy = (y: number) => -y * view.scale + view.oy, m = 24;
    if (sx(b.x0) >= m && sx(b.x1) <= size.w - m && sy(b.y1) >= m && sy(b.y0) <= size.h - m) return;
    setView(fitView(size.w, size.h, b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, hasSite, !!view, size.w, size.h]);

  const vw = view ?? { scale: 0.08, ox: 40, oy: 400 };
  // 選んだ点・区間が（下のパネルが伸びるなどで）画面の外に出たら、見える位置まで表示を寄せる
  const selPoint = (() => {
    if (sel?.kind === 'node' && net.nodes[sel.id]) return net.nodes[sel.id].pos;
    if (sel?.kind === 'segment' && net.segments[sel.id]) {
      const a = net.nodes[net.segments[sel.id].a].pos, b = net.nodes[net.segments[sel.id].b].pos;
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    return null;
  })();
  useEffect(() => {
    if (!selPoint || !view) return;
    const sx = selPoint.x * view.scale + view.ox, sy = -selPoint.y * view.scale + view.oy;
    const m = 40;
    if (sx >= m && sx <= size.w - m && sy >= m && sy <= size.h - m) return;
    setView({ ...view, ox: view.ox + (size.w / 2 - sx), oy: view.oy + (size.h / 2 - sy) });
  }, [selPoint?.x, selPoint?.y, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps
  // 「図面で見る」（書類センター・積算の要確認）: 選んだ所をまん中に、小さすぎれば拡大して見せる。
  // 3D だけの表示から切り替えたときは、この図面が出てから寄せる（押した 1 回につき 1 度だけ）
  const planFocus = useStore((s) => s.planFocus);
  useEffect(() => {
    if (!planFocus || !view || !(size.w > 0 && size.h > 0) || planFocus.seq <= handledFocusSeq) return;
    handledFocusSeq = planFocus.seq;
    setView(focusView(view, size, planFocus));
  }, [planFocus?.seq, !!view, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const toWorld = (p: Vec2): Vec2 => ({ x: (p.x - vw.ox) / vw.scale, y: -(p.y - vw.oy) / vw.scale });
  const toScreen = (p: Vec2): Vec2 => ({ x: p.x * vw.scale + vw.ox, y: -p.y * vw.scale + vw.oy });
  const local = (e: React.PointerEvent): Vec2 => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const tol = HIT_PX / vw.scale;
  // 現在の階に表示されている配管だけをタップ対象にする（他の階の配管は薄く表示・当たり判定なし）
  const curFloor = floorById(building, floorId);
  // 床下: 床より下だけ（床上の配管・器具の接続口は薄く表示・当たり判定なし）
  const zLo = (curFloor?.elevation ?? 0) - 1000, zHi = (curFloor?.elevation ?? 0) + (underFloor ? 0 : curFloor?.height ?? 3000);
  const zRange = (z0: number, z1: number) => z1 >= zLo && z0 < zHi;
  const hitPipe = (w: Vec2) => hitTestPlan(useStore.getState().doc.network, w, tol, { zRange });
  /** 器具のヒット（小さい器具も指で押せるよう、外形の外でも中心から許容半径内なら当たり） */
  const hitFixture = (w: Vec2) => {
    const fs = Object.values(useStore.getState().doc.fixtures).filter((f) => f.floorId === floorId);
    return fs.find((f) => pointInPolygon(w, fixtureCorners(f)))
      ?? fs.map((f) => ({ f, d: Math.hypot(f.x - w.x, f.y - w.y) })).filter((x) => x.d <= tol).sort((p, q) => p.d - q.d)[0]?.f;
  };
  /** メモがこの図（床上／床下）の範囲か。付けた先があればその高さ、無ければ置いた図 */
  const noteInRange = (n: { z?: number; under?: boolean }) => (n.z !== undefined ? zRange(n.z, n.z) : !!n.under === underFloor);
  /** メモのピンのヒット（画面上の距離。選んでいるメモを優先。範囲外の薄いピンは選んでいる時だけ） */
  const hitNote = (p: Vec2): string | null => {
    const st0 = useStore.getState();
    if (!st0.showNotes) return null;
    const s0 = st0.selection;
    const ns = Object.values(st0.doc.notes ?? {}).filter((n) => n.floorId === floorId && (noteInRange(n) || (s0?.kind === 'note' && s0.id === n.id)))
      .map((n) => { const q = toScreen(n); return { n, d: Math.hypot(q.x - p.x, q.y + NOTE_PIN_DY - p.y) }; })
      .filter((x) => x.d <= NOTE_HIT_PX).sort((a, b) => a.d - b.d);
    return (ns.find((x) => s0?.kind === 'note' && s0.id === x.n.id) ?? ns[0])?.n.id ?? null;
  };
  if (import.meta.env.MODE === 'e2e') {
    (window as unknown as { __plan: unknown }).__plan = {
      toScreen: (x: number, y: number) => {
        const r = svgRef.current!.getBoundingClientRect();
        const s = toScreen({ x, y });
        return { x: r.left + s.x, y: r.top + s.y };
      },
    };
  }

  const onDown = (e: React.PointerEvent) => {
    svgRef.current?.setPointerCapture?.(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const st = useStore.getState();
    if (pointers.current.size === 2) {
      // 2本指になったら作図・移動を取り消して拡大縮小へ
      if (gesture.current && gesture.current.kind.startsWith('drag')) st.cancelDrag();
      setDropHit(null);
      setStroke(null);
      setRoomPreview(null);
      setSplitPreview(null);
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: vw };
      return;
    }
    if (pointers.current.size > 2) return;
    const w = toWorld(p);
    const b = st.doc.building;

    // メモのピンは配管・器具より手前（選んで・ドラッグで動かす）
    if (st.tool === 'select' || st.tool === 'note') {
      const nid = hitNote(p);
      if (nid) {
        const n = st.doc.notes![nid];
        if (st.pendingMerge) st.cancelMerge();
        st.select({ kind: 'note', id: nid });
        if (st.tool === 'note') st.setTool('select');
        st.beginDrag();
        gesture.current = { kind: 'dragNote', noteId: nid, offset: { x: n.x - w.x, y: n.y - w.y }, startPx: p, moving: false };
        return;
      }
    }
    if (st.tool === 'note') {
      // 指を離したときに置く（つまむ・動かすだけなら置かない）
      gesture.current = { kind: 'tapNote', startPx: p };
      return;
    }
    if (st.tool === 'fixture') {
      const f = hitFixture(w);
      if (f) st.select({ kind: 'fixture', id: f.id });
      else st.placeFixtureAt(snapGrid(w));
      gesture.current = null;
      return;
    }
    if (st.tool === 'pipe') {
      const hit = hitPipe(w);
      if (hit?.type === 'node') {
        const n = st.doc.network.nodes[hit.id].pos;
        gesture.current = { kind: 'stroke', tool: 'pipe', startNodeId: hit.id };
        setStroke([{ x: n.x, y: n.y }]);
      } else if (hit?.type === 'segment') {
        gesture.current = { kind: 'stroke', tool: 'pipe', branchSegId: hit.id };
        setStroke([w]);
      } else {
        // 床下: 器具の接続口から描き始めたら、床下まで下ろしてから描く
        const ph = isUnderFloor(st) ? hitTestPlan(st.doc.network, w, tol, { zRange: (z0: number, z1: number) => z1 >= zLo && z0 < zLo + 1000 + (curFloor?.height ?? 3000) }) : null;
        const port = ph?.type === 'node' && st.doc.network.nodes[ph.id]?.fixtureId ? st.doc.network.nodes[ph.id] : null;
        gesture.current = { kind: 'stroke', tool: 'pipe', ...(port ? { portDownId: port.id } : {}) };
        setStroke([port ? { x: port.pos.x, y: port.pos.y } : w]);
      }
      return;
    }
    if (st.tool === 'site') {
      // 敷地: 点（ドラッグで動かす）> 辺（選ぶ）> 何もない所（境界が無ければなぞって描く、あれば図面を動かす）
      const pts = st.doc.site?.boundary;
      const h = hitSite(pts, w, tol);
      if (h?.kind === 'vertex') {
        st.select({ kind: 'siteVertex', id: String(h.i) });
        st.beginDrag();
        gesture.current = { kind: 'dragSiteVertex', i: h.i };
      } else if (h?.kind === 'edge') {
        st.select({ kind: 'siteEdge', id: String(h.i) });
        gesture.current = { kind: 'pan', last: p };
      } else if (!pts?.length) {
        gesture.current = { kind: 'stroke', tool: 'site' };
        setStroke([w]);
      } else {
        st.select(null);
        gesture.current = { kind: 'pan', last: p };
      }
      return;
    }
    if (st.tool === 'outline') {
      gesture.current = { kind: 'stroke', tool: 'outline' };
      setStroke([w]);
      return;
    }
    if (st.tool === 'wall') {
      const h = hitTestBuilding(b, st.activeFloorId, w, tol);
      const start = h?.kind === 'corner' ? { x: b.corners[h.id].x, y: b.corners[h.id].y } : snapGrid(w);
      gesture.current = { kind: 'stroke', tool: 'wall' };
      setStroke([start]);
      return;
    }
    if (st.tool === 'room') {
      const s0 = snapGrid(w);
      gesture.current = { kind: 'room', start: s0 };
      setRoomPreview({ a: s0, b: s0 });
      return;
    }
    if (st.tool === 'split') {
      const s0 = snapGrid(w);
      gesture.current = { kind: 'split', start: s0 };
      setSplitPreview({ a: s0, b: s0 });
      return;
    }
    if (st.tool === 'underlay') {
      // 2点で縮尺: タップした点を記録 / それ以外: 下敷きをつかんで移動（何もない所はパン）
      if (st.scalePick) { st.addScalePoint(w); gesture.current = null; return; }
      const us = Object.values(st.doc.underlays ?? {}).filter((u) => u.floorId === st.activeFloorId);
      const act = us.find((u) => u.id === st.activeUnderlayId && pointInRing(w, underlayCorners(u)));
      const hit = act ?? [...us].reverse().find((u) => pointInRing(w, underlayCorners(u)));
      if (hit) {
        if (hit.id !== st.activeUnderlayId) st.setActiveUnderlay(hit.id);
        st.beginDrag();
        gesture.current = { kind: 'dragUnderlay', id: hit.id, start: w };
      } else gesture.current = { kind: 'pan', last: p };
      return;
    }
    if (st.tool === 'door' || st.tool === 'window') {
      const h = hitTestBuilding(b, st.activeFloorId, w, tol, false);
      if (h?.kind === 'wall') st.addOpening(h.id, st.tool, h.offset);
      else if (h?.kind === 'opening') st.select({ kind: 'opening', id: h.id });
      gesture.current = null;
      return;
    }
    // 選択ツール: 配管 > 器具 > 建物
    const ph = hitPipe(w);
    if (ph?.type === 'node') {
      const fid = st.doc.network.nodes[ph.id].fixtureId;
      const fx = fid ? st.doc.fixtures[fid] : undefined;
      if (fx) {
        // 器具の接続口をタップ → 器具を選択・ドラッグ（接続口の個別操作は器具のパネルから）
        st.select({ kind: 'fixture', id: fx.id });
        st.beginDrag();
        gesture.current = { kind: 'dragFixture', fixtureId: fx.id, offset: { x: fx.x - w.x, y: fx.y - w.y } };
        return;
      }
      st.select({ kind: 'node', id: ph.id });
      st.beginDrag();
      gesture.current = { kind: 'dragNode', nodeId: ph.id, startPx: p };
      return;
    }
    if (ph?.type === 'segment') {
      const net0 = st.doc.network, sg = net0.segments[ph.id];
      const at = { ...w, z: (net0.nodes[sg.a].pos.z + net0.nodes[sg.b].pos.z) / 2 };
      // 選択済みの区間をもう一度つかむとドラッグで移動（未選択ならまず選択だけ）
      if (st.selection?.kind === 'segment' && st.selection.id === ph.id) {
        st.select({ kind: 'segment', id: ph.id, at });
        st.beginDrag();
        gesture.current = { kind: 'dragSeg', segId: ph.id, start: w };
      } else {
        st.select({ kind: 'segment', id: ph.id, at });
        gesture.current = null;
      }
      return;
    }
    const fx = hitFixture(w);
    if (fx) {
      st.select({ kind: 'fixture', id: fx.id });
      st.beginDrag();
      gesture.current = { kind: 'dragFixture', fixtureId: fx.id, offset: { x: fx.x - w.x, y: fx.y - w.y } };
      return;
    }
    if (st.pendingMerge) {
      const target = Object.values(b.rooms).find((r) => r.floorId === st.activeFloorId && r.id !== st.pendingMerge && pointInPolygon(w, r.polygon));
      if (target) st.mergeRoomWith(target.id);
      else st.cancelMerge();
      gesture.current = { kind: 'pan', last: p };
      return;
    }
    const bh = hitTestBuilding(b, st.activeFloorId, w, tol);
    // 部屋の中の梁は、その部屋を選んだ状態でもう一度タップすると選べる
    const mh = !bh || bh.kind === 'room'
      ? membersOf(b).find((m) => m.floorId === st.activeFloorId && pointInPolygon(w, memberCorners(m))
        && (bh?.kind !== 'room' || (st.selection?.kind === 'room' && st.selection.id === bh.id)))
      : undefined;
    if (mh) {
      st.select({ kind: 'member', id: mh.id });
      gesture.current = { kind: 'pan', last: p };
    } else if (bh?.kind === 'corner') {
      st.select({ kind: 'corner', id: bh.id });
      st.beginDrag();
      gesture.current = { kind: 'dragCorner', cornerId: bh.id };
    } else if (bh?.kind === 'wall') {
      st.select({ kind: 'wall', id: bh.id });
      st.beginDrag();
      gesture.current = { kind: 'dragWall', wallId: bh.id, start: w };
    } else if (bh?.kind === 'opening' || bh?.kind === 'room') {
      st.select({ kind: bh.kind, id: bh.id });
      gesture.current = { kind: 'pan', last: p };
    } else {
      st.select(null);
      gesture.current = { kind: 'pan', last: p };
    }
  };

  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    const st = useStore.getState();
    if (g.kind === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const scale = Math.min(2, Math.max(0.005, g.view.scale * (dist / g.dist)));
      const kk = scale / g.view.scale;
      setView({ scale, ox: mid.x - (g.mid.x - g.view.ox) * kk, oy: mid.y - (g.mid.y - g.view.oy) * kk });
    } else if (g.kind === 'pan') {
      setView({ ...vw, ox: vw.ox + p.x - g.last.x, oy: vw.oy + p.y - g.last.y });
      g.last = p;
    } else if (g.kind === 'stroke') {
      const w = toWorld(p);
      setStroke(strokeRef.current ? [...strokeRef.current, w] : null);
    } else if (g.kind === 'room') {
      setRoomPreview({ a: g.start, b: snapGrid(toWorld(p)) });
    } else if (g.kind === 'split') {
      let q = snapGrid(toWorld(p));
      // 直角補正: ほぼ水平・垂直なら揃える
      if (st.orthoSnap) q = Math.abs(q.x - g.start.x) > Math.abs(q.y - g.start.y) ? { x: q.x, y: g.start.y } : { x: g.start.x, y: q.y };
      setSplitPreview({ a: g.start, b: q });
    } else if (g.kind === 'dragNode') {
      const n = st.doc.network.nodes[g.nodeId];
      const w = toWorld(p);
      if (n) st.dragNode(g.nodeId, { ...w, z: n.pos.z });
      if (n && segmentsAt(st.doc.network, g.nodeId).length === 1) setDropHit(dropTargetFor(useStore.getState().doc.network, g.nodeId, w, tol, zRange));
    } else if (g.kind === 'dragSeg') {
      const w = toWorld(p);
      st.dragSegment(g.segId, { x: Math.round((w.x - g.start.x) / GRID_SNAP) * GRID_SNAP, y: Math.round((w.y - g.start.y) / GRID_SNAP) * GRID_SNAP, z: 0 });
    } else if (g.kind === 'tapNote') {
      // 動かしたら図面を動かす操作に切り替える（メモは置かない）
      if (Math.hypot(p.x - g.startPx.x, p.y - g.startPx.y) >= 8) gesture.current = { kind: 'pan', last: p };
    } else if (g.kind === 'dragNote') {
      // 指のぶれで付けた先から外れないよう、少し動かしてから動かし始める
      if (!g.moving && Math.hypot(p.x - g.startPx.x, p.y - g.startPx.y) < 8) return;
      g.moving = true;
      const w = toWorld(p);
      st.dragNote(g.noteId, { x: w.x + g.offset.x, y: w.y + g.offset.y });
    } else if (g.kind === 'dragFixture') {
      const w = toWorld(p);
      st.dragFixture(g.fixtureId, snapGrid({ x: w.x + g.offset.x, y: w.y + g.offset.y }));
    } else if (g.kind === 'dragUnderlay') {
      const w = toWorld(p);
      st.dragUnderlay(g.id, w.x - g.start.x, w.y - g.start.y);
    } else if (g.kind === 'dragSiteVertex') {
      const w = toWorld(p);
      st.dragSiteVertex(g.i, { x: Math.round(w.x / 10) * 10, y: Math.round(w.y / 10) * 10 });
    } else if (g.kind === 'dragCorner') {
      st.dragCorner(g.cornerId, snapGrid(toWorld(p)));
    } else if (g.kind === 'dragWall') {
      const w = toWorld(p);
      st.dragWall(g.wallId, Math.round((w.x - g.start.x) / GRID_SNAP) * GRID_SNAP, Math.round((w.y - g.start.y) / GRID_SNAP) * GRID_SNAP);
    }
  };

  /** ジェスチャーがキャンセルされた（着信・OSのジェスチャー等）: 確定せずに元に戻す */
  const onCancel = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === 'pinch' && pointers.current.size > 0) return;
    gesture.current = null;
    if (g?.kind.startsWith('drag')) useStore.getState().cancelDrag();
    setDropHit(null);
    setStroke(null);
    setRoomPreview(null);
    setSplitPreview(null);
  };

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    const st = useStore.getState();
    if (g?.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    if (g?.kind === 'tapNote') {
      // 配管・器具の上ならそれに付ける（動かすとついてくる）。器具の接続口（器具の中の点）なら器具に付ける
      const w = toWorld(local(e));
      const ph = hitPipe(w);
      const portOf = ph?.type === 'node' ? st.doc.network.nodes[ph.id]?.fixtureId : undefined;
      const fx = ph && !portOf ? undefined : portOf ? st.doc.fixtures[portOf] : hitFixture(w);
      st.placeNoteAt(w, fx ? { kind: 'fixture', id: fx.id } : ph ? { kind: ph.type === 'node' ? 'node' : 'segment', id: ph.id } : undefined);
      // 続くタッチの互換 mousedown で入力欄のカーソルが外れないように
      justPlaced.current = e.pointerType !== 'mouse';
      return;
    }
    if (g?.kind === 'dragNode') {
      // 端点を別の配管のノード・区間の上で離すと接続（ドラッグと合わせて履歴1件）
      const up = local(e);
      const w = toWorld(up);
      // タップしただけ（ほとんど動かしていない）なら接続しない（選択だけ）
      const movedPx = Math.hypot(up.x - g.startPx.x, up.y - g.startPx.y);
      if (movedPx >= 6 && segmentsAt(st.doc.network, g.nodeId).length === 1) st.dropNode(g.nodeId, dropTargetFor(st.doc.network, g.nodeId, w, tol, zRange));
      setDropHit(null);
    }
    if (g?.kind.startsWith('drag')) st.endDrag();
    if (g?.kind === 'room' && roomPreview) st.addRoom(roomPreview.a, roomPreview.b);
    if (g?.kind === 'split' && splitPreview) finishSplit(splitPreview.a, splitPreview.b);
    // 描いた時点の stroke ではなく、いま持っている点（strokeRef）で仕上げる（最後の動きを落とさない）
    if (g?.kind === 'stroke' && strokeRef.current && strokeRef.current.length >= 2) finishStroke(g, strokeRef.current);
    setStroke(null);
    setRoomPreview(null);
    setSplitPreview(null);
  };

  /** 線の始点・中点・終点を含む部屋を優先して分割 */
  const finishSplit = (a: Vec2, q: Vec2) => {
    const st = useStore.getState();
    if (Math.hypot(a.x - q.x, a.y - q.y) * vw.scale < 12) return;
    const rooms = Object.values(st.doc.building.rooms).filter((r) => r.floorId === st.activeFloorId);
    const mid = { x: (a.x + q.x) / 2, y: (a.y + q.y) / 2 };
    // 線の始点・中点・終点のどれかが内側にある部屋だけを対象にする（線の延長上の別の部屋は切らない）
    const ordered = rooms.filter((r) => score(r) > 0).sort((r1, r2) => score(r2) - score(r1));
    function score(r: (typeof rooms)[number]) { return [a, mid, q].filter((p) => pointInPolygon(p, r.polygon)).length; }
    for (const r of ordered) {
      const rev = useStore.getState().revision;
      st.splitRoomAt(r.id, a, q, st.splitWithWall);
      if (useStore.getState().revision !== rev) return;
    }
  };

  const finishStroke = (g: Extract<Gesture, { kind: 'stroke' }>, raw: Vec2[]) => {
    const st = useStore.getState();
    if (g.tool === 'outline') {
      st.sketchOutline(raw, 8 / vw.scale);
      return;
    }
    if (g.tool === 'site') {
      // なぞった線を整えて敷地境界に（1 周したら終わりの点は始めの点と同じとみなす）
      let pts = orthoSnap(simplify(raw, 12 / vw.scale), st.orthoSnap ? 15 : 0);
      if (pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) * vw.scale < 40) pts = pts.slice(0, -1);
      if (pts.length < 3) { useStore.setState({ notice: '敷地のまわりを 1 周なぞってください（角が 3 つ以上要ります）' }); return; }
      st.setSiteBoundary(pts);
      return;
    }
    let pts = orthoSnap(simplify(raw, 8 / vw.scale), st.orthoSnap ? 15 : 0);
    const lenPx = pts.reduce((acc, q, i) => (i ? acc + Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) * vw.scale : 0), 0);
    if (lenPx < 12) return;
    if (g.tool === 'wall') {
      pts = pts.map((q, i) => (i === 0 ? q : snapGrid(q)));
      for (let i = 1; i < pts.length; i++) st.addWall(pts[i - 1], pts[i]);
      return;
    }
    // 配管の点は 1mm 単位に丸める（画面の拡大率で 2999.9998mm のような半端な値にしない）
    pts = pts.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) }));
    const net = st.doc.network;
    const drawZ = g.branchSegId
      ? (net.nodes[net.segments[g.branchSegId].a].pos.z + net.nodes[net.segments[g.branchSegId].b].pos.z) / 2
      : g.startNodeId ? net.nodes[g.startNodeId].pos.z : activeFloorElevation() + st.drawHeight;
    // 終点の接続先は描く高さに近い配管だけ（高さが違う配管とは交差するだけでつながない）
    const endW = pts[pts.length - 1];
    const eh = hitTestPlan(net, endW, tol, { zRange: nearZ(zRange, drawZ) });
    const endHit = eh && segZOk(net, eh, endW, drawZ) ? eh : null;
    const endNodeId = endHit?.type === 'node' && endHit.id !== g.startNodeId ? endHit.id : undefined;
    // 終点が既存の区間の上なら、その区間の途中に接続（始点の区間・始点ノードにつながる区間は除く）
    const startSegs = g.startNodeId ? segmentsAt(net, g.startNodeId).map((s) => s.id) : [];
    const endSegId = endHit?.type === 'segment' && endHit.id !== g.branchSegId && !startSegs.includes(endHit.id) ? endHit.id : undefined;
    if (endNodeId || endSegId) {
      const ep = endNodeId ? net.nodes[endNodeId].pos : null;
      if (ep) pts[pts.length - 1] = { x: ep.x, y: ep.y };
    }
    if (g.branchSegId) {
      const seg = net.segments[g.branchSegId];
      const z = (net.nodes[seg.a].pos.z + net.nodes[seg.b].pos.z) / 2;
      st.branch(g.branchSegId, { ...raw[0], z }, pts.slice(1).map((q) => ({ ...q, z })), { endNodeId, endSegId });
    } else {
      const z = g.startNodeId ? net.nodes[g.startNodeId].pos.z : activeFloorElevation() + st.drawHeight;
      if (g.portDownId && net.nodes[g.portDownId]) st.drawFromPortDown(g.portDownId, pts.map((q) => ({ ...q, z })), { endNodeId, endSegId });
      else st.drawPolyline(pts.map((q) => ({ ...q, z })), { startNodeId: g.startNodeId, endNodeId, endSegId });
    }
  };

  // ---------- 描画 ----------
  const W = size.w, H = size.h;
  const grid: React.ReactNode[] = [];
  const tl = toWorld({ x: 0, y: 0 }), br = toWorld({ x: W, y: H });
  if (vw.scale * 1000 > 8) {
    for (let x = Math.floor(tl.x / 1000) * 1000; x <= br.x; x += 1000) {
      const sx = toScreen({ x, y: 0 }).x;
      grid.push(<line key={'gx' + x} x1={sx} x2={sx} y1={0} y2={H} stroke="#e5e7eb" strokeWidth={x === 0 ? 2 : 1} />);
    }
    for (let y = Math.floor(br.y / 1000) * 1000; y <= tl.y; y += 1000) {
      const sy = toScreen({ x: 0, y }).y;
      grid.push(<line key={'gy' + y} y1={sy} y2={sy} x1={0} x2={W} stroke="#e5e7eb" strokeWidth={y === 0 ? 2 : 1} />);
    }
  }

  const floor = curFloor;
  const onThisFloor = (z: number) => zRange(z, z); // 床下配管も含める
  const segHere = (sid: string) => {
    const s = net.segments[sid];
    const za = net.nodes[s.a].pos.z, zb = net.nodes[s.b].pos.z;
    return zRange(Math.min(za, zb), Math.max(za, zb));
  };
  const run = sel?.kind === 'segment' && net.segments[sel.id] ? new Set(connectedComponent(net, sel.id).segmentIds) : null;
  const isSel = (kind: string, id: string) => sel?.kind === kind && sel.id === id;

  const rooms = Object.values(building.rooms).filter((r) => r.floorId === floorId);
  // 端点を選んでいる時は、つなげる先を緑の点線で示す
  const connectPreview = (() => {
    if (sel?.kind !== 'node' || !net.nodes[sel.id]) return null;
    const c = findConnectCandidate(net, fixtures, sel.id);
    return c ? { from: net.nodes[sel.id].pos, to: c.point } : null;
  })();
  const floorUnders = showUnderlays ? Object.values(underlays ?? {}).filter((u) => u.floorId === floorId) : [];
  // 床下は基礎伏図の下敷きがあればそれだけ、ふだんは基礎伏図以外があればそれだけを敷く
  const isFooting = (label: string) => /基礎/.test(label);
  const preferred = floorUnders.filter((u) => isFooting(u.label) === underFloor);
  const unders = preferred.length ? preferred : floorUnders;
  const dim = underFloor ? 0.35 : 1; // 床下では床上の壁・部屋・器具を薄く
  const visOp = (m: 'show' | 'ghost' | 'hide') => (m === 'ghost' ? 0.25 : m === 'hide' ? 0 : 1);
  // 引いて全体を見るときは点・立て管の輪を小さく（下の図面と管を隠さない）。寄れば通常の大きさ
  const nk = Math.max(0.6, Math.min(1, vw.scale / 0.05));
  const attributions = [...new Set(unders.map((u) => u.attribution).filter(Boolean))] as string[];
  const walls = Object.values(building.walls).filter((w) => w.floorId === floorId);
  // 下敷きの「建物の中を隠す」で抜く所: この階の外壁の輪（1 周つながっていなければ隠さない）
  const outlineHole = unders.some((u) => u.hideInside) ? (() => { const l = outlineLoop(building, floorId); return l ? l.corners.map((id) => building.corners[id]) : null; })() : null;

  const strokePath = stroke?.map(toScreen).map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');

  return (
    <svg ref={svgRef} data-testid="plan" className="plan"
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}
      onMouseDown={(e) => { if (justPlaced.current) { e.preventDefault(); justPlaced.current = false; } }}
      onWheel={(e) => {
        const p = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
        const scale = Math.min(2, Math.max(0.005, vw.scale * Math.exp(-e.deltaY * 0.001)));
        const kk = scale / vw.scale;
        setView({ scale, ox: p.x - (p.x - vw.ox) * kk, oy: p.y - (p.y - vw.oy) * kk });
      }}>
      {unders.map((u) => {
        const c = toScreen(u.center), k = u.mmPerPx * vw.scale;
        // 建物の中を隠す: 外壁の輪の中を mask で抜く（乗算で重ねるので白で塗っても消えない）
        const hole = u.hideInside ? outlineHole : null;
        const maskId = `ulm-${u.id}`;
        const art = hole && u.art, clipId = `ula-${u.id}`;
        return (
          <Fragment key={u.id}>
          <g data-underlay={u.id} data-hide-inside={hole ? '1' : undefined} opacity={underlayDrawOpacity(u.opacity, vis)} pointerEvents="none" style={underlayBlend(u) ? { mixBlendMode: underlayBlend(u) } : undefined}
            mask={hole ? `url(#${maskId})` : undefined}>
            {hole && (
              <mask id={maskId} maskUnits="userSpaceOnUse" x={-1e6} y={-1e6} width={2e6} height={2e6}>
                <rect x={-1e6} y={-1e6} width={2e6} height={2e6} fill="#fff" />
                <polygon points={hole.map(toScreen).map((p) => `${p.x},${p.y}`).join(' ')} fill="#000" />
              </mask>
            )}
            <g transform={`translate(${c.x} ${c.y}) rotate(${-u.rotation}) scale(${k})`}>
              <image href={u.src} x={-u.widthPx / 2} y={-u.heightPx / 2} width={u.widthPx} height={u.heightPx} preserveAspectRatio="none" />
            </g>
          </g>
          {/* 建物の中は、文字や寸法を消して残した線（壁・建具・階段・設備）だけ */}
          {art && (
            <g data-floor-art={u.id} opacity={underlayDrawOpacity(Math.min(1, u.opacity * 1.6), vis)} pointerEvents="none" clipPath={`url(#${clipId})`} fill="none" stroke="#1f2937">
              <clipPath id={clipId}><polygon points={hole.map(toScreen).map((p) => `${p.x},${p.y}`).join(' ')} /></clipPath>
              <g transform={`translate(${c.x} ${c.y}) rotate(${-u.rotation}) scale(${k}) translate(${-u.widthPx / 2} ${-u.heightPx / 2})`}>
                <path d={artPath(art.thin)} strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
                <path d={artPath(art.bold)} strokeWidth={1} vectorEffect="non-scaling-stroke" />
              </g>
            </g>
          )}
          </Fragment>
        );
      })}
      {grid}
      {/* 敷地境界・道路（いちばん下の階。「敷地」の道具のときはどの階でも濃く出して動かせる）。一点鎖線＝境界、道路は網かけ */}
      {levelSite?.boundary && levelSite.boundary.length >= 3 && (tool === 'site' || building.floors[0]?.id === floorId) && (() => {
        const pts = levelSite.boundary!;
        const on = tool === 'site';
        const sp = pts.map(toScreen);
        const roads = levelSite.roads ?? [];
        const k = (q: Vec2) => toScreen(q);
        return (
          <g data-testid="site-lines" opacity={on ? 1 : underFloor ? 0.35 : 0.75} pointerEvents="none">
            {roads.map((r) => {
              const g = roadLines(pts, r);
              if (!g) return null;
              const [a, b] = g.edge.map(k);
              const far = g.far?.map(k), cen = g.center?.map(k);
              // 道路の文字: 幅員があれば道路の真ん中、無ければ境界の外 1.5m
              const lab = k({ x: (g.edge[0].x + g.edge[1].x) / 2 + g.out.x * (r.width ? r.width / 2 : 1500), y: (g.edge[0].y + g.edge[1].y) / 2 + g.out.y * (r.width ? r.width / 2 : 1500) });
              return (
                <g key={'road' + r.edge} data-road={r.edge}>
                  {far && <polygon points={[a, b, far[1], far[0]].map((q) => `${q.x},${q.y}`).join(' ')} fill="#e5e7eb" fillOpacity={0.6} stroke="none" />}
                  {far && <line x1={far[0].x} y1={far[0].y} x2={far[1].x} y2={far[1].y} stroke="#475569" strokeWidth={1.2} />}
                  {cen && <line x1={cen[0].x} y1={cen[0].y} x2={cen[1].x} y2={cen[1].y} stroke="#64748b" strokeWidth={1} strokeDasharray="14 4 2 4" />}
                  <text x={lab.x} y={lab.y} textAnchor="middle" fontSize={12} fill="#334155" stroke="#fff" strokeWidth={3} paintOrder="stroke">
                    {r.name ? `${r.name} ` : ''}{r.width ? `道路幅員 ${r.width.toLocaleString()}` : '道路（幅員未入力）'}
                  </text>
                </g>
              );
            })}
            {sp.map((a, i) => {
              const b = sp[(i + 1) % sp.length];
              const isRoad = roads.some((r) => r.edge === i);
              const selE = sel?.kind === 'siteEdge' && sel.id === String(i);
              return (
                <g key={'be' + i} data-site-edge={i} data-road-edge={isRoad ? '1' : undefined}>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={selE ? SELECT_COLOR : '#1f2937'} strokeWidth={selE ? 3 : isRoad ? 2 : 1.4} strokeDasharray="16 4 3 4" />
                  {on && (() => {
                    const len = edgeLength(pts, i);
                    if (Math.hypot(b.x - a.x, b.y - a.y) < 70) return null;
                    return <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 6} textAnchor="middle" fontSize={11} fill="#334155" stroke="#fff" strokeWidth={3} paintOrder="stroke" data-testid="site-edge-label">{isRoad ? '道路境界線' : '隣地境界線'} {(len / 1000).toFixed(3)}</text>;
                  })()}
                </g>
              );
            })}
            {on && sp.map((q, i) => {
              const selV = sel?.kind === 'siteVertex' && sel.id === String(i);
              return <circle key={'bv' + i} data-site-vertex={i} cx={q.x} cy={q.y} r={selV ? 8 : 6} fill={selV ? SELECT_COLOR : '#fff'} stroke="#1f2937" strokeWidth={2} />;
            })}
          </g>
        );
      })()}
      {tool === 'underlay' && unders.filter((u) => u.id === activeUnderlayId).map((u) => (
        <polygon key={'uo' + u.id} points={underlayCorners(u).map(toScreen).map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#2563eb" strokeWidth={2} strokeDasharray="6 4" pointerEvents="none" />
      ))}
      {scalePick && scalePick.pts.map((q, i) => {
        const p = toScreen(q);
        return <g key={'sp' + i} pointerEvents="none"><circle cx={p.x} cy={p.y} r={7} fill="none" stroke="#dc2626" strokeWidth={2} /><line x1={p.x - 10} x2={p.x + 10} y1={p.y} y2={p.y} stroke="#dc2626" /><line y1={p.y - 10} y2={p.y + 10} x1={p.x} x2={p.x} stroke="#dc2626" /></g>;
      })}
      {scalePick?.pts.length === 2 && (() => { const a = toScreen(scalePick.pts[0]), b = toScreen(scalePick.pts[1]); return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#dc2626" strokeWidth={2} pointerEvents="none" />; })()}
      {rooms.filter((r) => vis.floor !== 'hide' || isSel('room', r.id)).map((r) => {
        const pts = r.polygon.map(toScreen);
        const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
        return (
          <g key={r.id} data-room={r.id} opacity={dim * (isSel('room', r.id) ? 1 : visOp(vis.floor))}>
            <polygon points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill={isSel('room', r.id) ? '#fde68a' : '#f1f5f9'} fillOpacity={unders.length ? 0.35 : 1} stroke="#cbd5e1" strokeDasharray="4 3" />
            <text x={cx} y={cy} textAnchor="middle" fontSize={12} fill="#475569">{r.name}</text>
            <text x={cx} y={cy + 14} textAnchor="middle" fontSize={10} fill="#94a3b8">{roomArea(r).toFixed(2)}㎡</text>
          </g>
        );
      })}
      {walls.map((w) => {
        const wv = vis[w.kind === 'exterior' ? 'exteriorWall' : 'interiorWall'];
        if (wv === 'hide' && !isSel('wall', w.id)) return null;
        const a = toScreen(building.corners[w.a]), b = toScreen(building.corners[w.b]);
        const selected = isSel('wall', w.id);
        return (
          <g key={w.id} data-wall={w.id} opacity={dim * (isSel('wall', w.id) ? 1 : visOp(wv))}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={selected ? SELECT_COLOR : w.kind === 'exterior' ? '#334155' : '#64748b'}
              strokeWidth={Math.max(3, w.thickness * vw.scale)} strokeLinecap="square" />
            {(selected || w.lengthSet === false || (dimFloor === floorId && w.kind === 'exterior')) && (() => {
              const label = w.lengthSet === false ? '?' : `${Math.round(wallLength(building, w.id))}mm`;
              const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - 12;
              const bw = label.length * 7 + 12;
              return (
                <g pointerEvents="none" data-testid="wall-dim" data-unset={w.lengthSet === false ? '1' : undefined}>
                  <rect x={mx - bw / 2} y={my - 11} width={bw} height={16} rx={4} fill="#fff" stroke={w.lengthSet === false ? '#d97706' : '#cbd5e1'} />
                  <text x={mx} y={my + 1} textAnchor="middle" fontSize={12} fill={w.lengthSet === false ? '#b45309' : '#334155'} fontWeight="bold">{label}</text>
                </g>
              );
            })()}
          </g>
        );
      })}
      {membersOf(building).filter((m) => m.floorId === floorId && (vis.member !== 'hide' || isSel('member', m.id))).map((m) => {
        const cs = memberCorners(m).map(toScreen);
        const color = m.kind === 'beam' ? '#57534e' : m.kind === 'eave' ? '#92400e' : m.kind === 'balcony' ? '#0f766e' : m.kind === 'footing' ? (underFloor ? '#1e293b' : '#64748b') : '#7c3aed';
        const selected = isSel('member', m.id);
        const steps = m.kind === 'stair' ? stairSteps(m) : 0;
        return (
          <g key={m.id} data-member={m.id} data-kind={m.kind} opacity={isSel('member', m.id) ? 1 : visOp(vis.member)}>
            <polygon points={cs.map((q) => `${q.x},${q.y}`).join(' ')} fill={color} fillOpacity={m.kind === 'balcony' ? 0.15 : m.kind === 'footing' && underFloor ? 0.45 : 0.08} opacity={underFloor && m.kind !== 'footing' ? dim : 1}
              stroke={selected ? SELECT_COLOR : color} strokeWidth={selected ? 3 : 1.5} strokeDasharray={m.kind === 'beam' || m.kind === 'eave' ? '6 4' : undefined} />
            {Array.from({ length: Math.max(0, steps - 1) }, (_, i) => {
              const t = (i + 1) / steps;
              const p0 = { x: cs[0].x + (cs[1].x - cs[0].x) * t, y: cs[0].y + (cs[1].y - cs[0].y) * t };
              const p1 = { x: cs[3].x + (cs[2].x - cs[3].x) * t, y: cs[3].y + (cs[2].y - cs[3].y) * t };
              return <line key={i} x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke={color} strokeWidth={1} pointerEvents="none" />;
            })}
          </g>
        );
      })}
      {Object.values(building.openings).filter((o) => building.walls[o.wallId]?.floorId === floorId).map((o) => {
        const ov = vis[o.type === 'door' ? 'door' : 'window'];
        if (ov === 'hide' && !isSel('opening', o.id)) return null;
        const w = building.walls[o.wallId];
        const A = building.corners[w.a], B = building.corners[w.b];
        const L = wallLength(building, w.id);
        const u = { x: (B.x - A.x) / L, y: (B.y - A.y) / L };
        const p0 = toScreen({ x: A.x + u.x * (o.offset - o.width / 2), y: A.y + u.y * (o.offset - o.width / 2) });
        const p1 = toScreen({ x: A.x + u.x * (o.offset + o.width / 2), y: A.y + u.y * (o.offset + o.width / 2) });
        return (
          <line key={o.id} data-opening={o.id} data-type={o.type} opacity={dim * (isSel('opening', o.id) ? 1 : visOp(ov))} x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y}
            stroke={isSel('opening', o.id) ? SELECT_COLOR : o.type === 'door' ? '#fff' : '#bae6fd'}
            strokeWidth={Math.max(3, w.thickness * vw.scale) - 1} strokeLinecap="butt" />
        );
      })}
      {/* 角のつまみは選んだ壁・角だけに出す（全部に出すと下の図面が読めない。ヒットは hitTestBuilding なので見た目だけ） */}
      {tool === 'select' && (sel?.kind === 'wall' || sel?.kind === 'corner') && Object.values(building.corners).filter((c) => c.floorId === floorId
        && (sel.kind === 'corner' ? sel.id === c.id : building.walls[sel.id]?.a === c.id || building.walls[sel.id]?.b === c.id)).map((c) => {
        const p = toScreen(c);
        return <rect key={c.id} data-corner={c.id} x={p.x - 4} y={p.y - 4} width={8} height={8} fill={isSel('corner', c.id) ? SELECT_COLOR : '#fff'} stroke="#334155" />;
      })}
      {/* 比較: 版のときの器具（なくなった＝赤、動いた・変わった＝灰の破線） */}
      {cmp && Object.values(cmp.target.doc.fixtures).filter((f) => f.floorId === floorId && (!fixtures[f.id] || cmp.movedFx.has(f.id))).map((f) => {
        const gone = !fixtures[f.id];
        return <polygon key={'old' + f.id} data-diff-old={f.id} data-diff={gone ? 'removed' : 'from'} points={fixtureCorners(f).map(toScreen).map((p) => `${p.x},${p.y}`).join(' ')}
          fill={gone ? 'rgba(220,38,38,0.08)' : 'none'} stroke={gone ? DIFF_COLOR.removed : '#64748b'} strokeWidth={2} strokeDasharray="6 4" pointerEvents="none" />;
      })}
      {Object.values(fixtures).filter((f) => f.floorId === floorId && (vis.fixtures !== 'hide' || isSel('fixture', f.id))).map((f) => {
        const pts = fixtureCorners(f).map(toScreen);
        const fd = cmp ? (cmp.addedFx.has(f.id) ? 'added' : cmp.movedFx.has(f.id) ? 'changed' : null) : null;
        const fxOp = (base: number) => (cmp && !fd ? 0.35 : base) * (isSel('fixture', f.id) ? 1 : visOp(vis.fixtures));
        const c = toScreen(f);
        const selected = isSel('fixture', f.id);
        if (isManhole(f.type)) {
          // マス: 丸（既定）または角に略号。大きさは口径
          const r = Math.max(8, (fixtureSize(f).w / 2) * vw.scale);
          const stroke = selected ? SELECT_COLOR : '#57534e';
          return (
            <g key={f.id} data-fixture={f.id} data-type={f.type} data-trace={trace?.fixtures.has(f.id) ? '1' : undefined} data-diff={fd ?? undefined} opacity={fxOp(trace && !trace.fixtures.has(f.id) ? 0.3 : 1)}>
              {trace?.fixtures.has(f.id) && <circle cx={c.x} cy={c.y} r={r + 6} fill="none" stroke={TRACE_COLOR} strokeWidth={4} opacity={0.6} />}
              {fd && <circle cx={c.x} cy={c.y} r={r + 6} fill="none" stroke={DIFF_COLOR[fd]} strokeWidth={5} opacity={0.7} />}
              {f.params?.shape === 'square'
                ? <rect x={c.x - r} y={c.y - r} width={r * 2} height={r * 2} fill={selected ? '#fde68a' : '#fafaf9'} stroke={stroke} strokeWidth={selected ? 3 : 1.5} />
                : <circle cx={c.x} cy={c.y} r={r} fill={selected ? '#fde68a' : '#fafaf9'} stroke={stroke} strokeWidth={selected ? 3 : 1.5} />}
              <text x={c.x} y={c.y + 4} textAnchor="middle" fontSize={11} fill="#44403c" pointerEvents="none">{MANHOLE_SHORT[f.type]}</text>
            </g>
          );
        }
        const sz = fixtureSize(f);
        return (
          <g key={f.id} data-fixture={f.id} data-type={f.type} data-trace={trace?.fixtures.has(f.id) ? '1' : undefined} data-under={(f.params?.mountZ ?? 0) < 0 ? '1' : undefined} data-diff={fd ?? undefined} opacity={fxOp(trace && !trace.fixtures.has(f.id) ? 0.3 : (f.params?.mountZ ?? 0) < 0 ? 1 : dim)} strokeDasharray={(f.params?.mountZ ?? 0) < 0 && !underFloor ? '5 3' : undefined}>
            {trace?.fixtures.has(f.id) && <polygon points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={TRACE_COLOR} strokeWidth={7} opacity={0.5} strokeDasharray="none" />}
            {fd && <polygon points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={DIFF_COLOR[fd]} strokeWidth={8} opacity={0.6} strokeDasharray="none" />}
            <polygon points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill={selected ? '#fde68a' : '#ecfeff'} stroke={selected ? SELECT_COLOR : '#0e7490'} strokeWidth={selected ? 3 : 1.5} />
            {/* 平面の記号（ローカル mm。y は上向き＝奥、回転は図面と同じ反時計回り） */}
            <g transform={`translate(${c.x} ${c.y}) scale(${vw.scale} ${-vw.scale}) rotate(${f.rotation})`} pointerEvents="none" data-symbol="1">
              {planSymbol(f.type, sz.w, sz.d).map((p, i) => <SymbolPrim key={i} p={p} selected={selected} />)}
            </g>
            <text x={c.x} y={c.y + 4} textAnchor="middle" fontSize={10} fill="#0e7490" stroke="#fff" strokeWidth={3} paintOrder="stroke" strokeDasharray="none" pointerEvents="none">{FIXTURE_CATALOG[f.type].label}</text>
          </g>
        );
      })}
      {Object.values(net.segments).map((s) => {
        // PB の曲げ配管の角は、曲がりの始まりまで縮めて曲線でつなぐ
        const [na, nb] = trimmedEnds(net, bendArcs, s.id);
        const here = segHere(s.id);
        const a = toScreen(na), b = toScreen(nb);
        const selected = isSel('segment', s.id);
        if (vis.pipes === 'hide' && !selected) return null;
        const drop = dropHit?.type === 'segment' && dropHit.id === s.id;
        const sd = cmp ? (cmp.addedSegs.has(s.id) ? 'added' : cmp.changedSegs.has(s.id) ? 'changed' : null) : null;
        return (
          <g key={s.id} data-seg={s.id} data-trace={trace?.segs.has(s.id) ? '1' : undefined} data-diff={sd ?? undefined} opacity={(!here ? 0.2 : (trace && !trace.segs.has(s.id)) || (cmp && !sd) ? 0.3 : 1) * (selected ? 1 : visOp(vis.pipes))}>
            {sd && !selected && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={DIFF_COLOR[sd]} strokeWidth={13} strokeLinecap="round" opacity={0.5} />}
            {trace?.segs.has(s.id) && !selected && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={TRACE_COLOR} strokeWidth={13} strokeLinecap="round" opacity={0.45} />}
            {(selected || drop) && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={drop ? '#16a34a' : SELECT_COLOR} strokeWidth={14} strokeLinecap="round" opacity={0.6} />}
            {!selected && run?.has(s.id) && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={SELECT_COLOR} strokeWidth={9} strokeLinecap="round" opacity={0.25} />}
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={systemColor(s.system)} strokeWidth={Math.max(3, s.diameter * vw.scale * 3)} strokeLinecap="round" />
            {selected && !isVertical(net, s.id) && (
              <text data-testid="seg-label" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 12} textAnchor="middle" fontSize={12} fill="#b45309" fontWeight="bold">{Math.round(segmentLength(net, s.id))}mm</text>
            )}
          </g>
        );
      })}
      {[...bendArcs.values()].map((arc) => {
        const s = net.segments[arc.segs[0]];
        const pts = arcPoints(arc).map(toScreen);
        const selected = arc.segs.some((id) => isSel('segment', id));
        if (vis.pipes === 'hide' && !selected) return null;
        return (
          <path key={'bend' + arc.nodeId} data-bend={arc.nodeId} d={pts.map((q, i) => `${i ? 'L' : 'M'}${q.x},${q.y}`).join(' ')} fill="none" pointerEvents="none"
            opacity={(!segHere(arc.segs[0]) ? 0.2 : trace && !trace.segs.has(arc.segs[0]) ? 0.3 : 1) * (selected ? 1 : visOp(vis.pipes))} stroke={selected ? SELECT_COLOR : systemColor(s.system)} strokeWidth={Math.max(3, s.diameter * vw.scale * 3)} strokeLinecap="round" />
        );
      })}
      {(() => {
        // 立て管: 通っている階すべてで ◎ を表示。「立管」の文字は画面上で近い（40px 以内の）立て管どうしで 1 つだけ（ズームを引くほどまとまり、文字だらけで下の図面が読めなくならないように）
        const labeled: { x: number; y: number }[] = [];
        // 選択中・トレース中の立て管の文字が他に間引かれないよう先に
        const ids = Object.keys(net.segments).filter((id) => isVertical(net, id))
          .sort((a, b) => Number(isSel('segment', b) || !!trace?.segs.has(b)) - Number(isSel('segment', a) || !!trace?.segs.has(a)));
        return ids.map((id) => {
          const s = net.segments[id];
          const pos = net.nodes[s.a].pos;
          const p = toScreen(pos);
          const here = segHere(id);
          const selected = isSel('segment', id);
          if (vis.pipes === 'hide' && !selected) return null;
          const showLabel = here && !labeled.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 40);
          if (showLabel) labeled.push(p);
          return (
            <g key={'r' + id} data-riser={id} data-trace={trace?.segs.has(id) ? '1' : undefined} opacity={(!here ? 0.2 : trace && !trace.segs.has(id) ? 0.3 : 1) * (selected ? 1 : visOp(vis.pipes))} pointerEvents="none">
              {trace?.segs.has(id) && <circle cx={p.x} cy={p.y} r={16} fill="none" stroke={TRACE_COLOR} strokeWidth={6} opacity={0.5} />}
              <circle cx={p.x} cy={p.y} r={9 * nk} fill="none" stroke={selected ? SELECT_COLOR : systemColor(s.system)} strokeWidth={2} />
              {showLabel && <text x={p.x + 9 * nk + 2} y={p.y - 9 * nk} fontSize={10} fill="#334155" stroke="#fff" strokeWidth={3} paintOrder="stroke">立管</text>}
            </g>
          );
        });
      })()}
      {Object.values(net.nodes).map((n) => {
        const p = toScreen(n.pos);
        if (vis.pipes === 'hide' && !isSel('node', n.id)) return null;
        const big = n.kind === 'tee' || n.kind === 'cross';
        const drop = dropHit?.type === 'node' && dropHit.id === n.id;
        // 継手なしで曲げる角は、曲線の邪魔をしない小さな点（選ぶ・動かすことはできる）
        if (bendArcs.has(n.id) && !isSel('node', n.id) && !(dropHit?.type === 'node' && dropHit.id === n.id)) {
          return <circle key={n.id} data-node={n.id} data-kind={n.kind} data-bend="1" cx={p.x} cy={p.y} r={3} opacity={onThisFloor(n.pos.z) ? 0.8 : 0.2} fill="#fff" stroke="#64748b" strokeWidth={1} />;
        }
        const portSys = portSystem(fixtures, n);
        const port = !!n.fixtureId;
        // 器具の接続口は種類の色（給水=青・給湯=赤・排水=茶…）。床下では床上の接続口も始点にできるので少し濃く
        const op = onThisFloor(n.pos.z) ? 1 : port && underFloor ? 0.55 : 0.2;
        // 通り道なだけの点（曲がり）は小さく薄く、管と下の図面の邪魔をしない（ヒットは hitTestPlan なのでタップできる大きさは変わらない）
        const plain = !big && !port && n.kind !== 'valve' && !isSel('node', n.id) && !drop;
        if (plain) {
          return <circle key={n.id} data-node={n.id} data-kind={n.kind} cx={p.x} cy={p.y} r={3 * nk} opacity={(op === 1 ? 0.8 : op) * visOp(vis.pipes)} fill="#fff" stroke="#64748b" strokeWidth={1} />;
        }
        return (
          <circle key={n.id} data-node={n.id} data-kind={n.kind} data-port-system={portSys} cx={p.x} cy={p.y} r={drop ? 9 : isSel('node', n.id) ? 6 : (big ? 4 : port ? 5 : 4) * nk} opacity={op * (isSel('node', n.id) || drop ? 1 : visOp(vis.pipes))}
            fill={isSel('node', n.id) ? SELECT_COLOR : drop ? '#16a34a' : n.kind === 'valve' ? '#f97316' : big ? '#111827' : portSys ? systemColor(portSys) : port ? '#0e7490' : '#fff'}
            stroke="#111827" strokeWidth={port ? 1.5 : 1} />
        );
      })}
      {/* 比較: 版にあって今は無い管（赤の破線） */}
      {cmp && [
        ...cmp.segments.removed.map((id) => { const on = cmp.target.doc.network, sg = on.segments[id]; return { key: 'rm' + id, id, pa: on.nodes[sg.a].pos, pb: on.nodes[sg.b].pos }; }),
        ...cmp.segments.removedParts.map((r, i) => ({ key: `rp${r.oldId}-${i}`, id: r.oldId, pa: r.a, pb: r.b })),
      ].map(({ key, id, pa, pb }) => {
        // 立て管が階をまたぐときも出す（両端の高さの範囲で見る）
        if (!zRange(Math.min(pa.z, pb.z), Math.max(pa.z, pb.z))) return null;
        const a = toScreen(pa), b = toScreen(pb);
        return <line key={key} data-diff-old={id} data-diff="removed" x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={DIFF_COLOR.removed} strokeWidth={4} strokeDasharray="8 5" strokeLinecap="round" opacity={0.85} pointerEvents="none" />;
      })}
      {showNotes && notes && Object.values(notes).filter((n) => n.floorId === floorId).sort((a, b) => (isSel('note', a.id) ? 1 : 0) - (isSel('note', b.id) ? 1 : 0)).map((n) => {
        const q = toScreen(n);
        const selected = isSel('note', n.id);
        // 床下の図／床上の図の範囲外は薄く（付けた先があればその高さ、無ければ置いた図）
        const inRange = noteInRange(n);
        const lines = selected ? wrapNote(n.text) : [];
        const bw = 230, bh = 10 + Math.max(1, lines.length) * 16;
        const bx = Math.min(Math.max(4, q.x + 16), W - bw - 4), by = Math.max(4, q.y + NOTE_PIN_DY - bh - 14);
        return (
          <g key={n.id} data-note={n.id} data-done={n.done ? '1' : undefined} opacity={inRange || selected ? 1 : 0.4}>
            <line x1={q.x} y1={q.y} x2={q.x} y2={q.y + NOTE_PIN_DY} stroke="#713f12" strokeWidth={2} />
            <circle cx={q.x} cy={q.y} r={2.5} fill="#713f12" />
            <circle cx={q.x} cy={q.y + NOTE_PIN_DY} r={11} fill={n.done ? '#e2e8f0' : '#facc15'} stroke={selected ? SELECT_COLOR : '#713f12'} strokeWidth={selected ? 3 : 1.5} />
            <text x={q.x} y={q.y + NOTE_PIN_DY + 4} fontSize={11} fontWeight={700} textAnchor="middle" fill={n.done ? '#64748b' : '#422006'} pointerEvents="none">{noteNums.get(n.id)}</text>
            {selected && (
              <g data-testid="note-balloon" pointerEvents="none">
                <rect x={bx} y={by} width={bw} height={bh} rx={6} fill="#fffbeb" stroke="#d97706" strokeWidth={1.5} />
                {(lines.length ? lines : ['（本文を書いてください）']).map((t, i) => <text key={i} x={bx + 8} y={by + 18 + i * 16} fontSize={12} fill={lines.length ? '#422006' : '#a16207'}>{t}</text>)}
              </g>
            )}
          </g>
        );
      })}
      {strokePath && <path d={strokePath} fill="none" stroke="#111827" strokeDasharray="6 4" strokeWidth={2} />}
      {splitPreview && (() => {
        const a = toScreen(splitPreview.a), b = toScreen(splitPreview.b);
        return <line data-testid="split-preview" x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#dc2626" strokeWidth={2} strokeDasharray="8 4" />;
      })()}
      {roomPreview && (() => {
        const a = toScreen(roomPreview.a), b = toScreen(roomPreview.b);
        return <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(a.x - b.x)} height={Math.abs(a.y - b.y)} fill="rgba(37,99,235,0.1)" stroke="#2563eb" strokeDasharray="6 4" />;
      })()}
      <text x={8} y={H - 10} fontSize={11} fill="#94a3b8" pointerEvents="none" data-testid="plan-caption">{underFloor ? `床下（${floor?.name ?? ''}の床の下${underRange ? `・${underRange}` : ''}）` : `${floor?.name ?? ''} 平面図`}（1目盛=1m）</text>
      {connectPreview && (() => {
        const a = toScreen(connectPreview.from), b = toScreen(connectPreview.to);
        return (
          <g pointerEvents="none" data-testid="connect-preview">
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#16a34a" strokeWidth={3} strokeDasharray="6 4" />
            <circle cx={b.x} cy={b.y} r={9} fill="none" stroke="#16a34a" strokeWidth={3} />
          </g>
        );
      })()}
      {attributions.length > 0 && (
        <text x={8} y={H - 8} fontSize={11} fill="#334155" stroke="#fff" strokeWidth={3} paintOrder="stroke" pointerEvents="none" data-testid="attribution">{attributions.join('　')}</text>
      )}
    </svg>
  );
}

const SYMBOL_FILL: Record<Fill2D, string> = { body: '#f8fafc', basin: '#dbeafe', dark: '#94a3b8', metal: '#cbd5e1', none: 'none' };
/** 器具の平面の記号の 1 つの形（線の太さは拡大しても同じ） */
function SymbolPrim({ p, selected }: { p: Prim2D; selected: boolean }) {
  const stroke = selected ? '#b45309' : '#0e7490';
  const common = { stroke, strokeWidth: 1, vectorEffect: 'non-scaling-stroke' as const };
  if (p.k === 'line') return <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} {...common} />;
  const fill = selected && p.fill === 'body' ? '#fde68a' : SYMBOL_FILL[p.fill];
  if (p.k === 'ellipse') return <ellipse cx={p.cx} cy={p.cy} rx={p.rx} ry={p.ry} fill={fill} {...common} />;
  return <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={p.r} ry={p.r} fill={fill} {...common} />;
}
