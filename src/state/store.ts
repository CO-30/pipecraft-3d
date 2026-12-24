/**
 * 共通ストア。2D/3D の両ビューはここだけを読み書きする（データの二重管理なし）。
 * 建物と配管は1つの Doc として、1本の Undo/Redo 履歴で管理する。
 */
import { traceSeed, type TraceSeed } from '../model/trace';
import { create } from 'zustand';
import {
  addPolyline, addRiser, branchFromSegment, collectBranch, connectNodeToSegment, connectedComponent, cutSegment, deleteBranch,
  deleteFitting, deleteSegment, deleteSegments, detachNode, duplicateSegments, emptyNetwork, insertValve, mergeNodes, moveNode,
  setSegmentLength as setSegLen, translateNodes, validateNetwork, projectOnSegment, splitSegment, segmentsAt,
  detachSegmentEnd as detachSegEnd, type Network, type Segment, type SegmentAttrs, type SystemType, type Vec3,
} from '../model/network';
import type { Doc, SiteRoad, SiteSettings } from '../model/doc';
import { DEFAULT_DROP_DEPTH, DROP_MAX, DROP_MIN, dropFixturePipes as dropPipes } from '../model/dropPipes';
import { DEFAULT_COVER, type DrainRules } from '../model/drainRoute';
import { routeDrainMain } from '../model/drainMain';
import { routeSupplies as routeSuppliesUnder } from '../model/supplyRoute';
import { autoConnect } from '../model/autoConnect';
import { connectHeadline } from '../model/connectHeadline';
import type { Question } from '../model/question';
import type { HeaderMode } from '../model/supplyRoute';

type AutoConnectOpts = { drainRules?: DrainRules; supply?: SupplyRules; dropDepth?: number; headers?: HeaderMode };
/** 最後に「まとめてつなぐ」を押したときの設定（質問に答えたら同じ設定で続きを実行する） */
let lastAutoOpts: AutoConnectOpts = {};
import { calcSupply } from '../model/hydraulics/calc';
import { readSuiriSettings } from '../model/hydraulics/settings';
import { resolveSupplyRules, type SupplyRules } from '../model/hydraulics/supplyRules';
import { solveDrain, unpinNode, type DrainIssue } from '../model/drainSolve';
import { buildDrainTrees } from '../model/drainSolve/tree';
import { resolveDrainRules, type DrainRuleSet } from '../model/drainRules';
import { STANDARD_PROFILE } from '../model/municipality';
import { changeFixtureType as changeFixtureTypeOf, deleteFixture, FIXTURE_CATALOG, isHeader, isManhole, moveFixture, placeFixture, syncAllFixturePorts, type FixtureParams, type FixtureType, type Rotation } from '../model/fixtures';
import { floorIndexForZ, followFloors, tagNodeFloors } from '../model/pipeFloors';
import { assignAutoMaterials } from '../model/materials';
import * as B from '../model/building';
import * as S from '../model/site';
import type { Building, OpeningType, Vec2 } from '../model/building';
import { mergeRooms, splitRoom } from '../model/roomOps';
import { clampSection, defaultSectionValue, type Section, type SectionMode } from '../model/section';
import { estimateSchema, SCHEMA_VERSION, type ProjectData } from '../model/schema';
import type { BoxCategory } from '../model/building3d';
import { glOfDepth, levelSummary } from '../model/levels';
import { defaultEstimate, type EstimateSettings, type ExtraItem, type PriceItem } from '../model/estimate';
import { newId } from '../model/id';
import type { FittingChoice } from '../model/fittings';
import { applySlope, defaultSlope, downstreamEnd, isDrain, isSlopePinned, planLength, propagateLockedSlopes, setSlopeRatio } from '../model/slope';
import { connectToCandidate, findConnectCandidate } from '../model/connect';
import { portCandidates, routeToPort } from '../model/portRoute';
import { canJoin, conflictAt, conflictBetween, conflictMessage, nodeAttrs, SYSTEM_NAME } from '../model/systems';
import { MAX_UNDERLAY_SRC, MAX_UNDERLAYS_TOTAL, applyPaperScale, pxToWorld, rescaleByTwoPoints, type Underlay } from '../model/underlay';
import type { PxWall } from '../model/planRead/raster';
import { addOpenings as addSpecOpenings } from '../model/planRead/assemble';
import { applyMount, elevationFromWall, elevToWorld, pipeDepth, worldToElev, type Elevation, type UV } from '../model/elevation';
import { isWire } from '../model/fittings';
import { elevationSchema } from '../model/schema';
import { applyDetour, findHits, markPenetration, type DetourStyle } from '../model/obstacles';
import { addFaceMember, addFaceStair, bumpFace, deleteMember, faceWallAt, MEMBER_LABEL, updateMember, type FaceRect, type Member, type MemberKind } from '../model/members';
import { addNote, buildingNotePoint, detachNote, noteAnchor, removeNote, removeNotesOnFloor, syncNotes, targetFloorId, updateNote, type Note, type NoteTarget } from '../model/notes';
import { focusPoint } from '../model/locate';
import { addOutlineWalls, applyOutlineLength, copyOutlineToEmptyFloors, outlineLoop, straightenOutline, type FixedEnd, type OutlineLengthResult } from '../model/sketch';

/** 床下に描く高さの初期値（床から mm） */
export const UNDER_FLOOR_HEIGHT = -300;

/** 排水の決まり（工事の自治体）。画面側（自治体プロファイルの一覧）から渡す */
let drainRulesOf: (doc: Doc) => DrainRuleSet = () => resolveDrainRules(STANDARD_PROFILE);
export function setDrainRulesSource(fn: (doc: Doc) => DrainRuleSet) { drainRulesOf = fn; }
/** 排水の管底高・勾配・マスの管底を計算し直す（配管・マス・建物・工事の設定が変わったとき） */
export function solveDoc(doc: Doc, prev?: Doc | null): { doc: Doc; issues: DrainIssue[] } {
  // マスの自動配置は、編集で変わった点を含む系統だけ（prev が無い＝開いた・ドラッグ中は置かない）
  return solveDrain(doc, drainRulesOf(doc), { place: prev ? touchedNodes(prev, doc) : false });
}
/** 編集で増えた・平面で動いた点・マスを置いた／消した点と、増えた・管径が変わった区間の端 */
function touchedNodes(prev: Doc, next: Doc): Set<string> {
  const out = new Set<string>();
  if (prev.network === next.network) return out;
  for (const n of Object.values(next.network.nodes)) {
    const o = prev.network.nodes[n.id];
    if (!o || o.pos.x !== n.pos.x || o.pos.y !== n.pos.y || o.fixtureId !== n.fixtureId) out.add(n.id);
  }
  for (const sg of Object.values(next.network.segments)) {
    const o = prev.network.segments[sg.id];
    if (!o || o.diameter !== sg.diameter || o.a !== sg.a || o.b !== sg.b) { out.add(sg.a); out.add(sg.b); }
  }
  return out;
}
/** ヘッダーの出口の、設置面からの高さ(mm)（カタログの接続口 dz） */
const HEADER_PORT_DZ = 100;

export type { Doc };
export type Tool = 'select' | 'outline' | 'pipe' | 'wall' | 'room' | 'split' | 'door' | 'window' | 'fixture' | 'underlay' | 'note' | 'site';
export type SelKind = 'segment' | 'node' | 'wall' | 'corner' | 'opening' | 'room' | 'fixture' | 'member' | 'note' | 'siteVertex' | 'siteEdge';
/** at: 区間をタップした位置（切断・バルブ挿入に使う） */
/** 保存データ（工事・版）から編集データへ（階の無いメモは捨てる） */
export function projectToDoc(p: ProjectData): Doc {
  const notes = p.notes ? Object.fromEntries(Object.entries(p.notes).filter(([, n]) => p.building.floors.some((f) => f.id === n.floorId))) : undefined;
  return { building: p.building, network: p.network, fixtures: p.fixtures, estimate: p.estimate, underlays: p.underlays, elevations: p.elevations ?? {}, site: p.site ?? {}, ...(notes ? { notes } : {}) };
}
/** 比べている版（保存した時点）。doc は版の中身 */
export type CompareTarget = { id: string; name: string; createdAt: number; doc: Doc };
export type Selection = { kind: SelKind; id: string; at?: Vec3 } | null;
export type VisCategory = BoxCategory | 'pipes' | 'fixtures';
/** 配管全体の複製でずらす量(mm) */
export const DUPLICATE_OFFSET: Vec3 = { x: 500, y: 0, z: 0 };
export type VisMode = 'show' | 'ghost' | 'hide';
export type FloorFilter = 'all' | 'upToActive' | 'activeOnly';
export type ProjectMeta = { id: string; name: string; address?: string; createdAt: number };

const HISTORY_LIMIT = 200;
export const VIS_CATEGORIES: { id: VisCategory; label: string }[] = [
  { id: 'exteriorWall', label: '外壁' }, { id: 'interiorWall', label: '内壁' }, { id: 'floor', label: '床' },
  { id: 'ceiling', label: '天井' }, { id: 'door', label: 'ドア' }, { id: 'window', label: '窓' }, { id: 'member', label: '梁・軒・バルコニー・階段' }, { id: 'pipes', label: '配管・配線' },
  { id: 'fixtures', label: '設備機器' },
];
export type VisPreset = 'all' | 'building' | 'pipes' | 'fixtures';
/** 表示のプリセット（「配管だけ」など）。見たいものを表示、その他は半透明（建物だけは配管・器具を隠す）。天井はいつも非表示 */
export function presetVisibility(p: VisPreset): Record<VisCategory, VisMode> {
  const v = defaultVisibility();
  if (p === 'all') return v;
  const building: VisCategory[] = ['exteriorWall', 'interiorWall', 'floor', 'door', 'window', 'member'];
  const out = { ...v };
  for (const c of building) out[c] = p === 'building' ? 'show' : 'ghost';
  out.pipes = p === 'pipes' ? 'show' : p === 'building' ? 'hide' : 'ghost';
  out.fixtures = p === 'fixtures' ? 'show' : p === 'building' ? 'hide' : 'ghost';
  return out;
}
const defaultVisibility = (): Record<VisCategory, VisMode> => ({
  exteriorWall: 'show', interiorWall: 'show', floor: 'show', ceiling: 'hide', door: 'show', window: 'show', member: 'show', pipes: 'show', fixtures: 'show',
});

/** 勾配の下流判定に使う流末: 公共マスの接続口（無ければ他のマス） */
const manholeAt = (doc: Doc, nodeId: string) => {
  const fid = doc.network.nodes[nodeId]?.fixtureId;
  const f = fid ? doc.fixtures[fid] : undefined;
  return f && isManhole(f.type) ? f : undefined;
};
const isOutletNode = (doc: Doc, nodeId: string): boolean => {
  const f = manholeAt(doc, nodeId);
  if (!f) return false;
  // 公共マスがどこかにあれば公共マスだけを流末にする（マス間の区間で向きが決まるように）
  const hasPublic = Object.values(doc.fixtures).some((x) => x.type.startsWith('public'));
  return hasPublic ? f.type.startsWith('public') : true;
};
const defaultSlopeFor = (diameter: number) => defaultSlope(diameter);
const lockedCount = (net: Network) => Object.values(net.segments).filter((x) => x.slopeLocked).length;
/** ロックした壁を動かそうとしたとき */
export const WALL_LOCK_NOTICE = 'この壁は位置をロックしています（図面から読み取った壁）。動かす・消すときは、壁を選んで「🔒 位置をロック」を外してください';
const UNLOCK_NOTICE = '勾配を保てない区間の固定を外しました（区間を選ぶと勾配を付け直せます）';

export const emptyDoc = (): Doc => ({ building: B.addFloor(B.emptyBuilding()).b, network: emptyNetwork(), fixtures: {}, estimate: defaultEstimate(), underlays: {}, elevations: {}, site: {} });

type State = {
  doc: Doc;
  past: Doc[];
  future: Doc[];
  meta: ProjectMeta | null;
  activeFloorId: string;
  tool: Tool;
  drawAttrs: SegmentAttrs;
  /** 配管を描く高さ（現在の階の床からの高さ mm） */
  drawHeight: number;
  /** 床下（1 階の床の下・基礎の中）を表示・作図中 */
  underFloor: boolean;
  setUnderFloor(on: boolean): void;
  /** 排水の検査（自動計算のたびに更新） */
  drainIssues: DrainIssue[];
  /** 検査の直し方を当てる */
  applyDrainFix(issueIndex: number, fixIndex: number): void;
  /** 点の管底高の固定を外して自動に戻す */
  unpinNodeHeight(nodeId: string): void;
  /** 区間の管径の固定を外して自動に戻す（自動は太くするだけ） */
  unpinSegmentDiameter(segId: string): void;
  /** 床下で器具の接続口から描き始めた: 接続口から床下まで立て管を下ろし、そこから points を描く（履歴は 1 件） */
  drawFromPortDown(portNodeId: string, points: Vec3[], opts?: { endNodeId?: string; endSegId?: string }): void;
  orthoSnap: boolean;
  /** 器具ツールで置く種類 */
  fixtureType: FixtureType;
  setFixtureType(t: FixtureType): void;
  selection: Selection;
  visibility: Record<VisCategory, VisMode>;
  /** 個別に非表示/半透明にした要素ID */
  hiddenIds: string[];
  ghostIds: string[];
  /** 系統をたどって強調している出発の手がかり（画面だけの状態。図面・元に戻すには入れない） */
  trace: TraceSeed | null;
  setTrace(segId: string | null): void;
  /** 比べている版（画面だけの状態。図面・元に戻すには入れない） */
  compare: CompareTarget | null;
  setCompare(c: CompareTarget | null): void;
  /** 版の中身に戻す（元に戻すで取り消せる） */
  restoreProject(p: ProjectData): void;
  /** 図面・3D のメモを出す（表示だけ。保存しない） */
  showNotes: boolean;
  setShowNotes(on: boolean): void;
  /** 道具「メモ」で平面図をタップした所に置く（target があればそれに付ける）。置いたらメモを選んで道具は選択へ */
  placeNoteAt(p: Vec2, target?: NoteTarget): void;
  /** 選んでいるものにメモを付ける */
  addNoteFromSelection(): void;
  updateNote(id: string, patch: Partial<Pick<Note, 'text' | 'done'>>): void;
  /** メモを動かす（付けた先から外れる）。dragNote は beginDrag〜endDrag の間 */
  moveNote(id: string, p: Vec2): void;
  dragNote(id: string, p: Vec2): void;
  removeNote(id: string): void;
  dragBase: Doc | null;
  revision: number;
  /** 結合待ちの部屋（次にタップした部屋と結合する） */
  pendingMerge: string | null;
  /** 3D の断面・階ごとの表示（表示専用。履歴・保存の対象外） */
  section: Section;
  floorFilter: FloorFilter;
  setSectionMode(mode: SectionMode): void;
  setSectionValue(value: number): void;
  setFloorFilter(f: FloorFilter): void;
  /** 部屋を分割するとき切断線に壁も作る */
  splitWithWall: boolean;
  setSplitWithWall(v: boolean): void;

  openProject(p: ProjectData): void;
  newDoc(doc: Doc, meta: ProjectMeta | null): void;
  closeProject(): void;
  toProjectData(): ProjectData | null;
  renameProject(name: string, address?: string): void;

  setTool(t: Tool): void;
  setDrawAttrs(a: Partial<SegmentAttrs>): void;
  setDrawHeight(h: number): void;
  setOrthoSnap(v: boolean): void;
  select(sel: Selection): void;
  /** 「図面で見る」で平面図を寄せる合図（表示用の一時値。保存しない）。seq は押すたびに増える */
  planFocus: { x: number; y: number; seq: number } | null;
  /** 「図面で見る」: 階を切り替え・立面図を閉じ・選ぶ道具で選び・平面図をそこへ寄せる。もう無いものは何もせず false */
  locateInPlan(loc: { floorId?: string; selection: { kind: 'segment' | 'node' | 'fixture'; id: string } }): boolean;
  setActiveFloor(id: string): void;

  // 配管
  /** endSegId: 終点を既存区間の途中に接続する */
  drawPolyline(points: Vec3[], opts?: { startNodeId?: string; endNodeId?: string; endSegId?: string }): void;

  // 立面（外壁）
  /** 表示中の立面（null = 平面図） */
  activeElevationId: string | null;
  openElevation(id: string | null): void;
  /** 立面を追加して開く。だめなら理由 */
  /** createWall: 壁がない現場で、この寸法の外壁を1枚作ってその外側の立面にする（履歴1件） */
  addElevation(el: Elevation, opts?: { createWall?: boolean }): string | null;
  /** 取付を変えたら、その面に描いた配管の位置・支持金具も変える */
  updateElevation(id: string, patch: Partial<Pick<Elevation, 'label' | 'width' | 'height' | 'mount' | 'opacity' | 'photo'>>): string | null;
  deleteElevation(id: string): void;
  /** 立面上の折れ線（u,v）を壁の外側に配管として描く */
  drawOnFace(elId: string, pts: UV[], opts?: { startNodeId?: string; startSegId?: string; endNodeId?: string; endSegId?: string }): void;
  branch(segId: string, at: Vec3, path: Vec3[], opts?: { endNodeId?: string; endSegId?: string }): void;
  cutSelected(): void;
  insertValveAtSelection(): void;
  detachSelectedNode(): void;
  deleteSelectedFitting(): void;
  deleteRun(segId: string): void;
  duplicateRun(segId: string): void;
  setRunHeightDelta(segId: string, dz: number): void;
  setSegmentHeight(segId: string, z: number): void;
  setSegmentLength(segId: string, length: number): void;
  /** 立て管: 'up'/'down' = 上/下の階の床高 + 描画高さ、数値 = 絶対高さ(mm) */
  addRiserFromNode(nodeId: string, target: 'up' | 'down' | number): void;
  /** 図面から読んだ器具の候補をまとめて置く（1 回の取り消しで戻せる）。置けた数を返す */
  /** 図面の器具の候補を置く。置いた器具の id を候補の順に返す（置けなかったものは null） */
  placeFixtureCandidates(list: { floorId: string; type: FixtureType; x: number; y: number; rotation: Rotation; label?: string }[]): (string | null)[];
  /** 器具の真下に配管を落とす（床から depth mm 下。屋外の器具は地中）。作った本数を返す */
  /** minDrain: 排水の管の最小口径（自治体の受理図の決まり。省略＝器具の口のまま） */
  dropFixturePipes(depth?: number, minDrain?: number): number;
  /** 床下へ落とした排水を、外壁の外に置いた汚水マスまでつなぐ（案）。つないだ本数を返す */
  /** rules: 外の排水管の土かぶり・勾配（自治体のプロファイルから。省略時は標準） */
  routeDrainsOut(rules?: DrainRules): number;
  /** 給水・給湯を床下のヘッダーでつなぐ（案）。つないだ本数を返す。rules: 自治体の給水の値（埋設深さ・水理計算） */
  routeSupplies(rules?: SupplyRules): number;
  /** 汚水・水・湯をまとめてつなぐ（落とす → 排水を外へ → 屋外でマス・公共マスまで → 給水・給湯 → 通気弁）。元に戻す 1 回で全部戻る。足した管の数 */
  autoConnectAll(opts?: AutoConnectOpts): number;
  // 設備機器
  placeFixtureAt(p: Vec2): void;
  /** 置いた器具の種類を変える（配管がつながっていれば変えずに知らせる） */
  changeFixtureType(id: string, type: FixtureType): void;
  rotateFixture(id: string): void;
  setNodeHeight(nodeId: string, z: number): void;
  updateSegment(segId: string, patch: Partial<SegmentAttrs>): void;
  /** 複数の区間をまとめて変える（1 回の取り消しで戻る）。水理計算の口径の提案を反映する */
  updateSegments(patches: Record<string, Partial<SegmentAttrs>>): void;
  deleteSelectedBranch(): void;

  /** 画面に短く出すお知らせ（つなげない配管など）。表示専用 */
  notice: string | null;
  clearNotice(): void;
  /** 使う人に聞いていること（自動の作業がどうしても決められないとき。答えると続きを実行） */
  question: Question | null;
  /** 質問したときの図（元に戻す・別の工事を開いたなどで図が変わったら、答えても続きは実行しない） */
  questionDoc: Doc | null;
  answerQuestion(value: string): void;
  // 下敷き
  /** 操作対象の下敷き（表示状態。保存しない） */
  activeUnderlayId: string | null;
  /** 下敷きを表示するか（表示専用） */
  showUnderlays: boolean;
  setShowUnderlays(v: boolean): void;
  /** 2点で縮尺: 指定済みの点（図面座標） */
  scalePick: { id: string; pts: Vec2[] } | null;
  setActiveUnderlay(id: string | null): void;
  addUnderlay(u: Omit<Underlay, 'id'>): string;
  updateUnderlay(id: string, patch: Partial<Pick<Underlay, 'label' | 'opacity' | 'rotation' | 'center' | 'mmPerPx' | 'hideInside'>>): void;
  /** PDF 図面の縮尺（1/n）を選び直す */
  setUnderlayPaperScale(id: string, n: number): void;
  deleteUnderlay(id: string): void;
  dragUnderlay(id: string, dx: number, dy: number): void;
  /** スライダー操作中の見た目だけの変更（beginDrag〜endDrag で履歴1件） */
  dragUnderlayOpacity(id: string, opacity: number): void;
  startScalePick(id: string): void;
  addScalePoint(p: Vec2): void;
  cancelScalePick(): void;
  /** 2点の実寸(mm)で縮尺を確定 */
  applyScale(realMm: number): boolean;
  /** 建物外形（外壁）と下敷きを1操作で取り込む。外壁が作れなかった辺の数を返す */
  /** underlays: 航空写真と地番図など複数の下敷きを 1 操作で（最後のものを選ぶ） */
  importSite(opts: { polygon?: Vec2[]; underlay?: Omit<Underlay, 'id'>; underlays?: Omit<Underlay, 'id'>[] }): { walls: number; failed: number } | null;
  /**
   * 下敷き（スキャン図面）から読んだ壁の候補を、その下敷きの階に入れる（履歴1件）。壁の端は下敷きの画素の座標。
   * 階に壁があれば replace=true のときだけ消して入れる。縮尺が決まっていない・候補が 0 本・壁があって replace=false なら null
   */
  readUnderlayWalls(underlayId: string, walls: PxWall[], replace: boolean): { walls: number; exterior: number; openings: number } | null;
  /** 写真から作った開口部を1操作で追加。作れなかった数を返す */
  addOpeningsBatch(wallId: string, list: { type: OpeningType; offset: number; width: number; height: number; sill: number }[]): { added: number; failed: number; failedIdx: number[] };

  // 積算
  /** 実測長(mm)。undefined で削除（モデル長に戻す） */
  setSegmentMeasured(segId: string, mm: number | undefined): void;
  /** 区間ごとの余長率。undefined で現場の既定値に戻す */
  setSegmentExtraRate(segId: string, rate: number | undefined): void;
  /** 部品の確定。undefined で自動判定に戻す */
  setNodeFitting(nodeId: string, type: FittingChoice | undefined): void;
  /** 選んだ端点・接続口を一番近いつなげる配管へつなぐ（履歴1件） */
  connectNearest(nodeId: string): void;
  /** 区間の片方の端だけを外す */
  detachSegmentEnd(segId: string, end: 'a' | 'b'): void;
  /** 排水: この点を流末にして勾配をつける（'auto' = 管径別の最小勾配）。履歴1件 */
  setSlopeFromOutlet(nodeId: string, slope: number | 'auto'): void;
  // 申請図面
  /** 現場設定（設計GL・自治体プロファイル）。履歴1件 */
  updateSite(patch: Partial<SiteSettings>): void;
  // 敷地境界・道路（いちばん下の階に描く。選択は siteVertex / siteEdge、id は番号の文字）
  /** 境界を入れる（null で消す）。入れられなければ理由 */
  setSiteBoundary(pts: Vec2[] | null): string | null;
  /** いちばん下の階の壁から 1m 離した四角で境界を作る。壁が無ければ理由 */
  siteRectAroundBuilding(): string | null;
  /** ドラッグ中（beginDrag 後）だけ: 境界の点 i を動かす。交わる位置では動かさずお知らせ */
  dragSiteVertex(i: number, p: Vec2): void;
  insertSiteVertex(edge: number): void;
  removeSiteVertex(i: number): void;
  /** 辺 edge を道路にする・幅員と道路名を直す（null で道路でなくする） */
  setSiteRoad(edge: number, patch: Partial<Omit<SiteRoad, 'edge'>> | null): void;
  /** 区間の設計勾配 1/denominator を設定して固定し、下流端の高さを決める。だめならお知らせ */
  setSegmentSlope(segId: string, denominator: number): void;
  setSegmentSlopeLocked(segId: string, locked: boolean): void;
  /** マスの口径・形状・管底高。履歴1件（管底高の変更は接続口と配管の端を動かす） */
  updateFixtureParams(id: string, patch: Partial<FixtureParams>): void;
  /** 区間の支持金具・取付下地（undefined = 自動・現場の既定） */
  setSegmentSupport(segId: string, patch: { support?: 'saddle' | 'levelBand' | 'tBracket' | 'none' | null; substrate?: 'concrete' | 'wood' | null }): void;
  updateEstimate(patch: Partial<Omit<EstimateSettings, 'prices' | 'extras'>>): void;
  setPrice(key: string, item: PriceItem | undefined): void;
  addExtraItem(): void;
  updateExtraItem(id: string, patch: Partial<Omit<ExtraItem, 'id'>>): void;
  removeExtraItem(id: string): void;

  // ドラッグ（確定時に履歴1件）
  beginDrag(): void;
  dragNode(nodeId: string, pos: Vec3): void;
  dragSegment(segId: string, d: Vec3): void;
  dragFixture(id: string, p: Vec2): void;
  /** ドラッグ中のノードを別のノード・区間に結合（endDrag で履歴1件） */
  dropNode(nodeId: string, target: { type: 'node' | 'segment'; id: string } | null): void;
  dragCorner(cornerId: string, p: Vec2): void;
  dragWall(wallId: string, dx: number, dy: number): void;
  endDrag(): void;
  /** ドラッグを取り消して開始前に戻す（ピンチへの切替・ジェスチャーのキャンセル） */
  cancelDrag(): void;

  // 建物
  addWall(p: Vec2, q: Vec2): void;
  /** 手描きの外形から外壁（寸法未確定）を作り、壁のない他の階にもコピー。成功で寸法入力を開く */
  sketchOutline(raw: Vec2[], tolerance: number): boolean;
  /** 外形の辺に実測の長さを入れる（確定済みの辺を保護。force で強行） */
  setOutlineLength(wallId: string, mm: number, fixed: FixedEnd, force?: boolean): OutlineLengthResult;
  /** 立面で描く対象: 配管 / 建物（窓・ドア・梁・軒・バルコニー・張り出し・階段） */
  elevDraw: 'pipe' | 'build';
  setElevDraw(m: 'pipe' | 'build'): void;
  /** 壁を正面に向けた立面を開く（なければ作る） */
  openWallFace(wallId: string, mode?: 'pipe' | 'build'): string | null;
  /** 立面の四角から 窓・ドア／梁・軒・バルコニー／張り出し・押し込み を作る。失敗はメッセージ */
  addFromFace(elId: string, what: 'door' | 'window' | Exclude<MemberKind, 'stair'> | 'bump' | 'setback', r: FaceRect, size: number): string | null;
  /** 立面の斜め線から外階段 */
  addStairFromFace(elId: string, p: UV, q: UV): string | null;
  updateMember(id: string, patch: Partial<Pick<Member, 'width' | 'z0' | 'z1'>>): void;
  /** 部材にぶつかった区間を迂回する（A 90°×4 / B 45°×4）。失敗はメッセージ */
  avoidObstacle(segId: string, memberId: string, style: DetourStyle): string | null;
  /** 貫通（スリーブ）の印を付け外しする */
  setPenetration(segId: string, memberId: string, on: boolean): void;
  /** 寸法入力（外形の辺を順に）。null で閉じる */
  dimWizard: { floorId: string; index: number } | null;
  openDimWizard(floorId?: string, wallId?: string): boolean;
  setDimIndex(index: number): void;
  closeDimWizard(): void;
  addRoom(p: Vec2, q: Vec2): void;
  addOpening(wallId: string, type: OpeningType, offset: number): void;
  updateWall(wallId: string, patch: Partial<Pick<B.Wall, 'thickness' | 'kind'>>): void;
  /** 壁の位置のロックを切り替える（図面から読み取った壁は最初からロック） */
  setWallsLocked(wallIds: string[], locked: boolean): void;
  updateOpening(id: string, patch: Partial<Pick<B.Opening, 'offset' | 'width' | 'height' | 'sill'>>): void;
  renameRoom(id: string, name: string): void;
  /** p→q の直線で部屋を分割。withWall なら切断線に内壁も作る（1つの履歴） */
  splitRoomAt(roomId: string, p: Vec2, q: Vec2, withWall: boolean): void;
  startMerge(): void;
  cancelMerge(): void;
  mergeRoomWith(otherId: string): void;
  addFloor(copyExterior: boolean): void;
  updateFloor(id: string, patch: Partial<Pick<B.Floor, 'name' | 'height' | 'slabThickness'>>): void;
  deleteFloor(id: string): void;
  deleteSelected(): void;

  // 表示
  setVisibility(cat: VisCategory, mode: VisMode): void;
  /** 配管の端（または接続口）から、つながっていない器具の接続口へ仮のルートでつなぐ（別の階も可） */
  connectToPort(fromId: string, toId: string): void;
  setVisibilityPreset(p: VisPreset): void;
  setElementVisibility(id: string, mode: VisMode): void;
  resetElementVisibility(): void;

  undo(): void;
  redo(): void;
};

export const useStore = create<State>((set, get) => {
  /** 新しい Doc を履歴付きで確定。変化がなければ何もしない */
  const commit = (next0: Doc, extra: Partial<State> = {}) => {
    const { doc, past } = get();
    let next = next0;
    // 排水: 平面ルート・属性・ピンから管底高を計算し直す（同じ履歴に入れる）
    if (next.network !== doc.network || next.fixtures !== doc.fixtures || next.building !== doc.building || next.site !== doc.site) {
      const r = solveDoc(next, doc);
      next = syncNotes(r.doc, doc);
      set({ drainIssues: r.issues });
    }
    if (next.notes === doc.notes && next.building === doc.building && next.network === doc.network && next.fixtures === doc.fixtures && next.estimate === doc.estimate && next.underlays === doc.underlays && next.elevations === doc.elevations && next.site === doc.site) return false;
    set({ doc: next, past: [...past, doc].slice(-HISTORY_LIMIT), future: [], revision: get().revision + 1, ...extra });
    // 新しく描いた・動かした配管が梁・軒などにぶつかったらお知らせ
    if (next.network !== doc.network && next.building.members && Object.keys(next.building.members).length) {
      const changed = Object.values(next.network.segments).filter((x) => {
        const o = doc.network.segments[x.id];
        if (!o) return true;
        const pa = doc.network.nodes[o.a]?.pos, pb = doc.network.nodes[o.b]?.pos, qa = next.network.nodes[x.a].pos, qb = next.network.nodes[x.b].pos;
        return !pa || !pb || pa.x !== qa.x || pa.y !== qa.y || pa.z !== qa.z || pb.x !== qb.x || pb.y !== qb.y || pb.z !== qb.z;
      }).map((x) => x.id);
      const hits = changed.length ? findHits(next, changed) : [];
      if (hits.length) {
        const kinds = [...new Set(hits.map((h) => MEMBER_LABEL[h.kind]))].join('・');
        const msg = `配管が${kinds}にぶつかっています（区間を選ぶと避け方を選べます）`;
        const cur = get().notice;
        if (!cur?.includes(msg)) set({ notice: [cur, msg].filter(Boolean).join('。') });
      }
    }
    if (get().activeElevationId && !next.elevations?.[get().activeElevationId!]) set({ activeElevationId: null });
    return true;
  };
  /** 新しいノードには所属階を付ける（つながった同じ高さのノード → 現在の階 → 高さから判定） */
  const withNet = (network: Network): Doc => {
    const { doc, activeFloorId } = get();
    return network === doc.network ? doc : { ...doc, network: tagNodeFloors(network, doc.building.floors, activeFloorId) };
  };
  /** 配管ノードのうち、設備の接続口でないもの（接続口は器具と一緒にしか動かさない） */
  const movable = (net: Network, ids: string[]) => ids.filter((id) => net.nodes[id] && !net.nodes[id].fixtureId);
  /** 下敷きを追加できるか（大きさ・合計）。だめなら理由 */
  /** pending: 同じ操作で先に足す下敷きの大きさ（まだ doc に入っていない分） */
  const underlayRoom = (src: string, excludeElevationId?: string, pending = 0): string | null => {
    if (src.length > MAX_UNDERLAY_SRC) return '画像が大きすぎて保存できません';
    const total = Object.values(get().doc.underlays ?? {}).reduce((a, x) => a + x.src.length, 0)
      + Object.values(get().doc.elevations ?? {}).reduce((a, x) => a + (x.id === excludeElevationId ? 0 : x.photo?.src.length ?? 0), 0);
    return total + pending + src.length > MAX_UNDERLAYS_TOTAL ? 'この現場の下敷きが多すぎます。不要な下敷きを削除してください' : null;
  };
  /** 描画の終点を既存の配管につなぐ前に種類を確認。つなげないなら接続しない */
  const checkEnd = (system: SystemType, endNodeId?: string, endSegId?: string): { endNodeId?: string; endSegId?: string; notice?: string } => {
    const { network: net, fixtures } = get().doc;
    if (endNodeId) {
      const c = conflictAt(net, fixtures, endNodeId, system);
      if (c) return { notice: `${conflictMessage(system, c)}（終点は接続していません）` };
    }
    if (endSegId && net.segments[endSegId] && !canJoin(net.segments[endSegId].system, system)) {
      return { endNodeId, notice: `${conflictMessage(system, net.segments[endSegId].system)}（終点は接続していません）` };
    }
    return { endNodeId, endSegId };
  };
  const connectEnd = (net: Network, endNodeId: string | undefined, endSegId?: string) =>
    endNodeId && endSegId && net.segments[endSegId] ? connectNodeToSegment(net, endNodeId, endSegId) : net;
  /** 建物の階が変わったときに配管・器具を追従させる。配管が壊れる場合は null */
  const withFloors = (nextBld: Building, removedFloorId?: string): Doc | null => {
    let doc: Doc = get().doc;
    if (removedFloorId) {
      for (const f of Object.values(doc.fixtures)) if (f.floorId === removedFloorId) doc = deleteFixture(doc, f.id);
      if (doc.underlays) doc = { ...doc, underlays: Object.fromEntries(Object.entries(doc.underlays).filter(([, u]) => u.floorId !== removedFloorId)) };
      if (doc.elevations) doc = { ...doc, elevations: Object.fromEntries(Object.entries(doc.elevations).filter(([, e]) => e.floorId !== removedFloorId)) };
      doc = removeNotesOnFloor(doc, removedFloorId);
    }
    const network = followFloors(doc.network, doc.building.floors, nextBld.floors);
    const next = syncAllFixturePorts({ ...doc, building: nextBld, network });
    return validateNetwork(next.network).length ? null : next;
  };
  /** 折れ線を配管として描く（既存の配管から始めるときは種類の確認・引き継ぎ、終点の接続確認つき）。extra: 区間に付ける追加の属性 */
  const drawCore = (points: Vec3[], base: SegmentAttrs, opts?: { startNodeId?: string; endNodeId?: string; endSegId?: string }, extra: Partial<Segment> = {}, startNet?: Network) => {
    if (points.length < 2) return;
    const doc0 = get().doc;
    const doc = startNet ? { ...doc0, network: startNet } : doc0;
    let attrs = base;
    let notice: string | null = null;
    // 既存の配管・接続口から描き始めたら、つながらない種類のときはその配管の種類で描く
    if (opts?.startNodeId) {
      const na = nodeAttrs(doc.network, doc.fixtures, opts.startNodeId);
      const bad = na.systems.find((x) => !canJoin(x, attrs.system));
      if (bad && na.attrs) {
        notice = `${SYSTEM_NAME[attrs.system]}は${SYSTEM_NAME[bad]}につなげないため、${SYSTEM_NAME[na.attrs.system]}として描きました`;
        attrs = na.attrs;
      }
    }
    // 器具の接続口（または接続口から下ろした立て管の端）から描くときは、接続口の口径のまま続ける（径違いを作らない）
    const portDia = opts?.startNodeId ? fixturePipeDiameter(doc, opts.startNodeId) : undefined;
    // 給水・給湯だけ（排水は下流で太くするのが普通なので、選んだ口径のまま）
    if (portDia && (attrs.system === 'water' || attrs.system === 'hotWater') && canJoin(attrs.system, nodeAttrs(doc.network, doc.fixtures, opts!.startNodeId!).systems[0] ?? attrs.system) && portDia !== attrs.diameter) {
      notice = [notice, `接続口に合わせて φ${portDia} で描きました`].filter(Boolean).join('。');
      attrs = { ...attrs, diameter: portDia };
    }
    const end = checkEnd(attrs.system, opts?.endNodeId, opts?.endSegId);
    const r = addPolyline(doc.network, points, { ...attrs, ...extra } as SegmentAttrs, { startNodeId: opts?.startNodeId, endNodeId: end.endNodeId });
    const last = r.segmentIds.at(-1);
    if (!last) return;
    // 「自動」の給水・給湯は、建物の内（床下を含む）を PB・外を HIVP（給湯は PB）に（外周をまたぐ所で分ける）
    // 立面（外壁の面）に描く配管は外周の線の上にあるため自動にしない（未設定 = HIVP/HTVP 扱い）
    const joined = connectEnd(r.net, r.nodeIds.at(-1), end.endSegId);
    const net = extra.face ? joined : autoMat(joined, doc0.network);
    // 外周で分けたときは、描き終わりの側の区間を選ぶ
    const endNode = r.nodeIds.at(-1);
    const selId = net.segments[last] ? last : Object.values(net.segments).find((s) => !doc0.network.segments[s.id] && (s.a === endNode || s.b === endNode))?.id;
    commit(withNet(net), { selection: selId ? { kind: 'segment', id: selId } : null, notice: [notice, end.notice].filter(Boolean).join('。') || null });
  };
  const withBld = (building: Building): Doc => ({ ...get().doc, building });
  /** ドラッグ中: 排水の高さをその場で計算し直して表示（履歴には入れない） */
  const liveSet = (doc: Doc) => { const r = solveDoc(doc); set({ doc: syncNotes(r.doc, get().dragBase ?? undefined), drainIssues: r.issues }); };
  /** before に無かった区間に、自動の管種を付ける */
  const autoMat = (net: Network, before: Network): Network =>
    assignAutoMaterials(net, get().doc.building, Object.keys(net.segments).filter((id) => !before.segments[id]));
  /** 表示中の立面が（Undo・階の削除などで）無くなったら平面図へ */
  /** Undo/Redo 後も外壁が1周つながっていれば寸法入力を続ける（その辺を選び直す） */
  const fixDim = (doc: Doc): Partial<State> => {
    const w = get().dimWizard;
    const loop = w && outlineLoop(doc.building, w.floorId);
    if (!w || !loop) return { dimWizard: null };
    const index = Math.min(w.index, loop.walls.length - 1);
    return { dimWizard: { ...w, index }, selection: { kind: 'wall', id: loop.walls[index] } };
  };
  const fixElev = (doc: Doc) => { const id = get().activeElevationId; return id && doc.elevations?.[id] ? id : null; };
  const fixActiveFloor = (doc: Doc, preferred: string) =>
    doc.building.floors.some((f) => f.id === preferred) ? preferred : doc.building.floors[0]?.id ?? '';
  const resetView = (doc: Doc): Partial<State> => ({
    past: [], future: [], dragBase: null, selection: null, hiddenIds: [], ghostIds: [], trace: null, compare: null, pendingMerge: null,
    section: { mode: 'off', value: 0 }, floorFilter: 'all', activeUnderlayId: null, scalePick: null, activeElevationId: null,
    activeFloorId: doc.building.floors[0]?.id ?? '', tool: 'select', revision: get().revision + 1, dimWizard: null, underFloor: false,
  });

  const initial = emptyDoc();
  return {
    doc: initial,
    past: [],
    future: [],
    meta: null,
    activeFloorId: initial.building.floors[0].id,
    tool: 'select',
    drawAttrs: { system: 'water', diameter: 20 },
    drawHeight: 100,
    underFloor: false,
    orthoSnap: true,
    drainIssues: [],
    dimWizard: null,
    elevDraw: 'pipe',
    fixtureType: 'toilet',
    setFixtureType: (fixtureType) => set({ fixtureType }),
    selection: null,
    planFocus: null,
    visibility: defaultVisibility(),
    hiddenIds: [],
    ghostIds: [],
    compare: null,
    setCompare: (compare) => set({ compare }),
    restoreProject: (p) => {
      const { doc, past } = get();
      // 版には下敷きの画像・外壁の写真を入れていないので、今のものを使う
      const v = projectToDoc(p);
      const elevations = Object.fromEntries(Object.entries(v.elevations ?? {}).map(([k, e]) => [k, e.photo || !doc.elevations?.[k]?.photo ? e : { ...e, photo: doc.elevations[k].photo }]));
      // 排水は版だけで計算し直す（今との差でマスを自動で足さない）。履歴 1 件
      const r = solveDoc({ ...v, underlays: doc.underlays ?? {}, elevations });
      const next = r.doc;
      const floorOk = next.building.floors.some((f) => f.id === get().activeFloorId);
      set({ doc: next, drainIssues: r.issues, past: [...past, doc].slice(-HISTORY_LIMIT), future: [], revision: get().revision + 1,
        selection: null, compare: null, trace: null, hiddenIds: [], ghostIds: [], activeUnderlayId: null, dimWizard: null, pendingMerge: null, dragBase: null,
        activeElevationId: fixElev(next), activeFloorId: floorOk ? get().activeFloorId : next.building.floors[0]?.id ?? '' });
    },
    showNotes: true,
    setShowNotes: (showNotes) => set({ showNotes }),
    placeNoteAt: (p, target) => {
      const doc = get().doc;
      const near = target?.kind === 'segment' && doc.network.segments[target.id]
        ? { ...p, z: (doc.network.nodes[doc.network.segments[target.id].a].pos.z + doc.network.nodes[doc.network.segments[target.id].b].pos.z) / 2 } : undefined;
      const at = target ? noteAnchor(doc, target, near) : null;
      const under = isUnderFloor(get());
      const r = addNote(doc, { floorId: (target && targetFloorId(doc, target)) ?? get().activeFloorId, x: at?.x ?? Math.round(p.x), y: at?.y ?? Math.round(p.y), ...(at ? { z: at.z } : {}), ...(under ? { under } : {}), text: '', ...(target ? { target } : {}) });
      commit(r.doc, { selection: { kind: 'note', id: r.id }, tool: 'select' });
    },
    addNoteFromSelection: () => {
      const { selection: sel, doc, activeFloorId } = get();
      if (!sel || sel.kind === 'note' || sel.kind === 'siteVertex' || sel.kind === 'siteEdge') return;
      const target: NoteTarget = { kind: sel.kind, id: sel.id };
      const at = noteAnchor(doc, target, sel.at);
      const bp = at ? null : buildingNotePoint(doc.building, target);
      if (!at && !bp) return;
      const floorId = targetFloorId(doc, target) ?? activeFloorId;
      const p = at ?? bp!;
      const r = addNote(doc, { floorId, x: p.x, y: p.y, ...(at ? { z: at.z } : {}), ...(!at && isUnderFloor(get()) ? { under: true } : {}), text: '', target });
      commit(r.doc, { selection: { kind: 'note', id: r.id } });
    },
    updateNote: (id, patch) => {
      const cur = get().doc.notes?.[id];
      if (!cur || Object.entries(patch).every(([k, v]) => (cur as Record<string, unknown>)[k] === v || (k === 'done' && !v && !cur.done))) return;
      commit(updateNote(get().doc, id, patch));
    },
    moveNote: (id, p) => {
      if (!get().doc.notes?.[id]) return;
      commit(detachNote(get().doc, id, p));
    },
    dragNote: (id, p) => {
      const base = get().dragBase;
      if (!base?.notes?.[id]) return;
      const b = base.notes[id];
      // 元の場所に戻したら動かしていない（付けた先も外さない・履歴を増やさない）
      if (Math.round(p.x) === Math.round(b.x) && Math.round(p.y) === Math.round(b.y)) { set({ doc: { ...get().doc, notes: base.notes } }); return; }
      set({ doc: detachNote(get().doc, id, p, b.updatedAt) });
    },
    removeNote: (id) => {
      if (!get().doc.notes?.[id]) return;
      const sel = get().selection;
      commit(removeNote(get().doc, id), sel?.kind === 'note' && sel.id === id ? { selection: null } : {});
    },
    trace: null,
    setTrace: (segId) => set({ trace: segId ? traceSeed(get().doc, segId) : null }),
    dragBase: null,
    revision: 0,
    pendingMerge: null,
    splitWithWall: true,
    section: { mode: 'off', value: 0 },
    floorFilter: 'all',
    setSectionMode: (mode) => {
      const { doc, activeFloorId, section } = get();
      if (mode === section.mode) return;
      set({ section: mode === 'off' ? { mode, value: section.value } : { mode, value: defaultSectionValue(doc.building, mode, activeFloorId) } });
    },
    setSectionValue: (value) => set({ section: clampSection(get().doc.building, { ...get().section, value }) }),
    setFloorFilter: (floorFilter) => set({ floorFilter }),
    setSplitWithWall: (splitWithWall) => set({ splitWithWall }),

    openProject: (p) => {
      const doc0 = { building: p.building, network: p.network, fixtures: p.fixtures, estimate: p.estimate, underlays: p.underlays, elevations: p.elevations ?? {}, site: p.site ?? {}, ...(p.notes ? { notes: Object.fromEntries(Object.entries(p.notes).filter(([, n]) => p.building.floors.some((f) => f.id === n.floorId))) } : {}) };
      // 排水の高さは保存された値を使わず、計算し直す（保存された z は計算結果の写し）
      const r = solveDoc(doc0);
      set({ doc: r.doc, drainIssues: r.issues, meta: { id: p.id, name: p.name, address: p.address, createdAt: p.createdAt }, ...resetView(r.doc) });
    },
    newDoc: (doc, meta) => {
      const r = solveDoc({ underlays: {}, elevations: {}, site: {}, ...doc });
      set({ doc: r.doc, drainIssues: r.issues, meta, ...resetView(r.doc) });
    },
    closeProject: () => set({ meta: null, selection: null, dragBase: null, activeElevationId: null, trace: null, compare: null }),
    toProjectData: () => {
      const { meta, doc } = get();
      if (!meta) return null;
      return { schemaVersion: SCHEMA_VERSION, ...meta, updatedAt: Date.now(), building: doc.building, network: doc.network, fixtures: doc.fixtures, estimate: doc.estimate ?? defaultEstimate(), underlays: doc.underlays ?? {}, elevations: doc.elevations ?? {}, site: doc.site ?? {}, ...(doc.notes && Object.keys(doc.notes).length ? { notes: doc.notes } : {}) };
    },
    renameProject: (name, address) => {
      const m = get().meta;
      if (m) set({ meta: { ...m, name, address }, revision: get().revision + 1 });
    },

    setTool: (tool) => set({ tool, pendingMerge: null, ...(tool === 'pipe' ? { elevDraw: 'pipe' as const } : {}), ...(tool !== 'underlay' ? { scalePick: null } : {}) }),
    // 種類を変えたら管種は「自動」に戻す（PB のまま排水を描かない）
    setDrawAttrs: (a) => {
      const cur = get().drawAttrs;
      const next = { ...cur, ...a };
      if (a.system && a.system !== cur.system && !('material' in a)) delete next.material;
      // 排水に切り替えたとき、給水の細い口径のままにしない（器具につながれば管径は自動で決まる）
      if (a.system && a.system !== cur.system && a.diameter === undefined && (a.system === 'drain' || a.system === 'sewage') && next.diameter < 40) next.diameter = a.system === 'sewage' ? 100 : 50;
      set({ drawAttrs: next });
    },
    setDrawHeight: (drawHeight) => set({ drawHeight }),
    setOrthoSnap: (orthoSnap) => set({ orthoSnap }),
    applyDrainFix: (i, j) => {
      const fix = get().drainIssues[i]?.fixes[j];
      if (fix) commit(fix.apply(get().doc), { notice: `${fix.label}。高さを計算し直しました` });
    },
    unpinSegmentDiameter: (segId) => {
      const net = get().doc.network, sg = net.segments[segId];
      if (!sg?.diameterPin) return;
      const { diameterPin: _p, ...rest } = sg;
      commit(withNet({ ...net, segments: { ...net.segments, [segId]: rest } }));
    },
    unpinNodeHeight: (nodeId) => {
      const n = get().doc.network.nodes[nodeId];
      if (!n?.zPin) return;
      const { zPin: _z, ...rest } = n;
      commit(withNet({ ...get().doc.network, nodes: { ...get().doc.network.nodes, [nodeId]: rest } }));
    },
    select: (selection) => set({ selection }),
    locateInPlan: (loc) => {
      const p = focusPoint(get().doc, loc.selection);
      if (!p) return false;
      const st = get();
      if (loc.floorId && st.doc.building.floors.some((f) => f.id === loc.floorId)) st.setActiveFloor(loc.floorId);
      if (get().activeElevationId) get().openElevation(null);
      get().setTool('select');
      set({ selection: loc.selection, planFocus: { ...p, seq: (get().planFocus?.seq ?? 0) + 1 } });
      return true;
    },
    setActiveFloor: (activeFloorId) => set({ activeFloorId, selection: null, pendingMerge: null, underFloor: false, ...(get().underFloor && get().drawHeight < 0 ? { drawHeight: 100 } : {}), ...(get().dimWizard?.floorId !== activeFloorId ? { dimWizard: null } : {}) }),
    setUnderFloor: (on) => {
      if (!on) { set({ underFloor: false, ...(get().underFloor && get().drawHeight < 0 ? { drawHeight: 100 } : {}) }); return; }
      const first = get().doc.building.floors[0];
      if (!first) return;
      set({
        underFloor: true, activeFloorId: first.id, selection: null, pendingMerge: null, activeElevationId: null,
        drawHeight: get().drawHeight < 0 ? get().drawHeight : UNDER_FLOOR_HEIGHT,
        notice: (() => {
          const depth = -(get().drawHeight < 0 ? get().drawHeight : UNDER_FLOOR_HEIGHT);
          const at = glOfDepth(levelSummary(get().doc.building, get().doc.site), depth);
          return `床下（基礎の中）を表示しています。配管は床から ${depth}mm 下${at ? `（${at}）` : ''}に描きます。器具の丸から描き始めると、床下まで下ろしてから続けて描きます`;
        })(),
      });
    },
    drawFromPortDown: (portNodeId, points, opts) => {
      const { doc, drawAttrs } = get();
      if (!doc.network.nodes[portNodeId] || points.length < 2) return;
      const pa = nodeAttrs(doc.network, doc.fixtures, portNodeId).attrs;
      // 管種を指定して描くときは、下ろす立て管も同じ管種（つなぎ目に変換継手を作らない）
      const ra = pa ? { ...pa, ...(drawAttrs.material && pa.system === drawAttrs.system ? { material: drawAttrs.material } : {}) } : drawAttrs;
      const r = addRiser(doc.network, portNodeId, points[0].z, ra);
      if (!r) return;
      const bottom = r.net.nodes[r.nodeId].pos;
      drawCore([{ ...points[0], x: bottom.x, y: bottom.y, z: bottom.z }, ...points.slice(1)], drawAttrs, { ...opts, startNodeId: r.nodeId }, {}, r.net);
    },

    drawPolyline: (points, opts) => drawCore(points, get().drawAttrs, opts),
    activeElevationId: null,
    openElevation: (id) => { const ok = !!(id && get().doc.elevations?.[id]); set({ activeElevationId: ok ? id : null, selection: null, pendingMerge: null, ...(ok ? { tool: 'pipe' as Tool, elevDraw: 'pipe' as const } : {}) }); },
    addElevation: (el0, opts) => {
      let el = el0;
      if (!elevationSchema.safeParse(el).success) return '立面の寸法が正しくありません';
      if (!get().doc.building.floors.some((f) => f.id === el.floorId)) return '階が見つかりません';
      if (el.photo) { const r = underlayRoom(el.photo.src); if (r) return r; }
      const doc = get().doc;
      let building = doc.building;
      if (opts?.createWall) {
        const r = B.addWall(building, el.floorId, { x: 0, y: 0 }, { x: el.width, y: 0 }, { kind: 'exterior' });
        if (!r.wallIds[0]) return '外壁を作れませんでした（既存の壁と重なっています）';
        building = r.b;
        const g = elevationFromWall(building, r.wallIds[0], { width: el.width, height: el.height });
        el = { ...el, wallId: g.wallId, origin: g.origin, dir: g.dir, normal: g.normal, faceOffset: g.faceOffset, baseZ: g.baseZ, label: g.label };
      }
      commit({ ...doc, building, elevations: { ...(doc.elevations ?? {}), [el.id]: el } }, { activeElevationId: el.id, selection: null, tool: 'pipe', elevDraw: 'pipe' });
      return null;
    },
    updateElevation: (id, patch) => {
      const doc = get().doc;
      const cur = doc.elevations?.[id];
      if (!cur) return '立面が見つかりません';
      const next = { ...cur, ...patch };
      if (!elevationSchema.safeParse(next).success) return '値が正しくありません';
      if (patch.photo && patch.photo.src !== cur.photo?.src) { const r = underlayRoom(patch.photo.src, id); if (r) return r; }
      const elevations = { ...doc.elevations, [id]: next };
      const mountChanged = patch.mount && (patch.mount.type !== cur.mount.type || patch.mount.standoff !== cur.mount.standoff);
      const network = mountChanged ? applyMount(doc.network, next) : doc.network;
      if (!network) return 'この取付にすると配管どうしが重なるため変更できません';
      commit({ ...withNet(network), elevations });
      return null;
    },
    deleteElevation: (id) => {
      const doc = get().doc;
      if (!doc.elevations?.[id]) return;
      const elevations = { ...doc.elevations };
      delete elevations[id];
      // その面で描いた配管は残し、面とのひも付けだけ外す
      let segments = doc.network.segments;
      for (const s of Object.values(segments)) if (s.face === id) {
        if (segments === doc.network.segments) segments = { ...segments };
        const t = { ...s }; delete t.face; segments[s.id] = t;
      }
      const network = segments === doc.network.segments ? doc.network : { ...doc.network, segments };
      commit({ ...doc, network, elevations }, { activeElevationId: get().activeElevationId === id ? null : get().activeElevationId, selection: null });
    },
    drawOnFace: (elId, pts, opts) => {
      const el = get().doc.elevations?.[elId];
      if (!el || pts.length < 2) return;
      const attrs = get().drawAttrs;
      const net = get().doc.network;
      // 既存の配管につなぐときは、その配管と同じ壁からの距離で描く（口径が違っても斜めにしない）
      const startPos = opts?.startNodeId ? net.nodes[opts.startNodeId]?.pos : opts?.startSegId && net.segments[opts.startSegId] ? net.nodes[net.segments[opts.startSegId].a].pos : undefined;
      const depth = startPos ? worldToElev(el, startPos).depth : pipeDepth(el, attrs.diameter);
      const points = pts.map((p) => elevToWorld(el, p.u, p.v, attrs.diameter, depth));
      // 配線は支持金具の対象外（取付の自動判定に任せる）
      const extra = isWire(attrs.system) ? { face: el.id } : { face: el.id, support: el.mount.type };
      // 既存の配管の途中から描き始めたら、そこで分けて分岐にする（履歴は1件）
      if (opts?.startSegId && net.segments[opts.startSegId]) {
        const at = projectOnSegment(net, opts.startSegId, points[0]);
        if (at.t > 0.001 && at.t < 0.999) {
          const sp = splitSegment(net, opts.startSegId, at.pos);
          points[0] = sp.net.nodes[sp.nodeId].pos;
          drawCore(points, attrs, { ...opts, startNodeId: sp.nodeId }, extra, sp.net);
          return;
        }
      }
      drawCore(points, attrs, opts, extra);
    },
    branch: (segId, at, path, opts) => {
      const base = get().doc.network.segments[segId];
      if (!base || path.length < 1) return;
      const end = checkEnd(base.system, opts?.endNodeId, opts?.endSegId);
      const r = branchFromSegment(get().doc.network, segId, at, path);
      const last = r.branchSegmentIds.at(-1);
      if (!last) return;
      let net = r.net;
      const endId = net.segments[last].b; // addPolyline は前のノード→新しいノードの順で区間を作る
      if (end.endNodeId && net.nodes[end.endNodeId] && endId !== end.endNodeId) net = mergeNodes(net, end.endNodeId, endId);
      else net = connectEnd(net, endId, end.endSegId);
      commit(withNet(net), { selection: net.segments[last] ? { kind: 'segment', id: last } : null, notice: end.notice });
    },
    notice: null,
    clearNotice: () => set({ notice: null }),
    question: null,
    questionDoc: null,
    answerQuestion: (value) => {
      const q = get().question;
      const same = get().questionDoc === get().doc;
      set({ question: null, questionDoc: null });
      if (q && !same) { set({ notice: '図が変わったので、この質問は取り消しました。もう一度「まとめてつなぐ」を押してください' }); return; }
      if (q?.id === 'header' && value === 'use') get().autoConnectAll({ ...lastAutoOpts, headers: 'use' });
      else if (q) set({ notice: 'このままにしました。つながっていない所は配管の道具でつないでください' });
    },
    cutSelected: () => {
      const sel = get().selection;
      const net = get().doc.network;
      if (sel?.kind !== 'segment' || !net.segments[sel.id]) return;
      const s = net.segments[sel.id];
      const r = cutSegment(net, sel.id, sel.at ?? midpoint(net, s.a, s.b));
      if (r) commit(withNet(r.net), { selection: { kind: 'node', id: r.nodeIds[0] } });
    },
    insertValveAtSelection: () => {
      const sel = get().selection;
      const net = get().doc.network;
      if (sel?.kind !== 'segment' || !net.segments[sel.id]) return;
      const s = net.segments[sel.id];
      const r = insertValve(net, sel.id, sel.at ?? midpoint(net, s.a, s.b));
      if (r) commit(withNet(r.net), { selection: { kind: 'node', id: r.nodeId } });
    },
    detachSelectedNode: () => {
      const sel = get().selection;
      if (sel?.kind === 'node') commit(withNet(detachNode(get().doc.network, sel.id)), { selection: null });
    },
    deleteSelectedFitting: () => {
      const sel = get().selection;
      if (sel?.kind === 'node') commit(withNet(deleteFitting(get().doc.network, sel.id)), { selection: null });
    },
    deleteRun: (segId) => {
      const net = get().doc.network;
      const c = connectedComponent(net, segId);
      if (c.segmentIds.length) commit(withNet(deleteSegments(net, c.segmentIds)), { selection: null });
    },
    duplicateRun: (segId) => {
      const net = get().doc.network;
      const c = connectedComponent(net, segId);
      if (!c.segmentIds.length) return;
      const r = duplicateSegments(net, c.segmentIds, DUPLICATE_OFFSET);
      commit(withNet(r.net), { selection: r.segmentIds[0] ? { kind: 'segment', id: r.segmentIds[0] } : null });
    },
    setRunHeightDelta: (segId, dz) => {
      const net = get().doc.network;
      const c = connectedComponent(net, segId);
      commit(withNet(translateNodes(net, movable(net, c.nodeIds), { x: 0, y: 0, z: dz })));
    },
    setSegmentHeight: (segId, z) => {
      const net = get().doc.network;
      const s = net.segments[segId];
      if (!s) return;
      let cur = net;
      for (const id of movable(net, [s.a, s.b])) cur = moveNode(cur, id, { ...cur.nodes[id].pos, z });
      if (movable(net, [s.a, s.b]).every((id) => cur.nodes[id].pos.z === z)) commit(withNet(cur));
    },
    setSegmentLength: (segId, length) => {
      const net = get().doc.network;
      const s = net.segments[segId];
      if (!s) return;
      // 動かす端は接続口でない方（b が接続口なら向きを入れ替える）
      if (net.nodes[s.b].fixtureId && !net.nodes[s.a].fixtureId) {
        const swapped = { ...net, segments: { ...net.segments, [segId]: { ...s, a: s.b, b: s.a } } };
        const r = setSegLen(swapped, segId, length);
        if (r !== swapped) commit(withNet({ ...r, segments: { ...r.segments, [segId]: { ...r.segments[segId], a: s.a, b: s.b } } }));
        return;
      }
      if (net.nodes[s.b].fixtureId) return;
      commit(withNet(setSegLen(net, segId, length)));
    },
    addRiserFromNode: (nodeId, target) => {
      const { doc, drawHeight, drawAttrs } = get();
      const n = doc.network.nodes[nodeId];
      if (!n) return;
      const floors = doc.building.floors;
      const cur = floors.findIndex((f) => f.id === n.floorId);
      const idx = cur >= 0 ? cur : floorIndexForZ(floors, n.pos.z);
      let z: number;
      let floorId: string | undefined;
      if (target === 'up' || target === 'down') {
        const f = floors[idx + (target === 'up' ? 1 : -1)];
        if (!f) return;
        z = f.elevation + drawHeight;
        floorId = f.id;
      } else z = target;
      // 立て管は元の配管（接続口）と同じ種類・口径で作る
      const r0 = addRiser(doc.network, nodeId, z, nodeAttrs(doc.network, doc.fixtures, nodeId).attrs ?? drawAttrs);
      if (!r0) return;
      const r = { ...r0, net: autoMat(r0.net, doc.network) };
      const net = floorId ? { ...r.net, nodes: { ...r.net.nodes, [r.nodeId]: { ...r.net.nodes[r.nodeId], floorId } } } : r.net;
      commit(withNet(net), { selection: { kind: 'node', id: r.nodeId }, ...(floorId ? { activeFloorId: floorId } : {}) });
    },
    placeFixtureCandidates: (list) => {
      let doc = get().doc, n = 0;
      const ids: (string | null)[] = [];
      for (const c of list) {
        const r = placeFixture(doc, c.floorId, c.type, { x: c.x, y: c.y }, c.rotation, c.label ? { label: c.label } : undefined);
        if (r.fixtureId) { doc = r.doc; n++; }
        ids.push(r.fixtureId ?? null);
      }
      if (n) commit(doc, { selection: null, notice: `器具を ${n} 個置きました。位置は目安です。下の図面の絵に合わせてドラッグで動かしてください` });
      return ids;
    },
    dropFixturePipes: (depth, minDrain) => {
      const d = Math.max(DROP_MIN, Math.min(DROP_MAX, Math.round(depth ?? DEFAULT_DROP_DEPTH)));
      const r = dropPipes(get().doc, d, undefined, minDrain ? { minDrain } : {});
      // withNet: 新しい点にどの階の配管かを付ける（他の配管の操作と同じ）
      if (r.pipes) commit(withNet(autoMat(r.doc.network, get().doc.network)), { selection: null, notice: `${r.fixtures} 個の器具から ${r.pipes} 本の配管を真下（床から ${d}mm 下）へ落としました。3D では表示（スマホは 👁）を「配管だけ」「設備だけ」にすると床下が見えます` });
      else set({ notice: '落とせる配管がありません（器具が無いか、すでに配管がつながっています）' });
      return r.pipes;
    },
    routeDrainsOut: (rules) => {
      // 床下は φ100 の本管にまとめ、公共マスに近い側（無ければ道路側）から 1 か所で外へ
      const r = routeDrainMain(get().doc, rules);
      if (!r.pipes) {
        set({ notice: r.skipped ? '出口を決められませんでした（外壁が途切れている・器具が建物の外にある・置いてあるマスが浅く管底が配管より高い／土かぶりが取れない、など）。配管の道具でつないでください' : 'つなぐ排水がありません。先に「器具の真下に配管を落とす」を押してください' });
        return 0;
      }
      const parts = [(r.main === 'new' || r.main === 'joined') && r.notes.length ? `${r.notes.join('。')}${r.manholes ? `（マスを新しく ${r.manholes} 個）` : ''}（案）` : `排水 ${r.pipes} 本を外の汚水マス${r.manholes ? `（新しく ${r.manholes} 個）` : ''}へつなぎました（案）`, ...(r.main === 'fallback' ? r.notes : []), r.sleeves ? `基礎の立上りの貫通 ${r.sleeves} か所` : '', r.buried ? `外では基礎を出てすぐ地中へ下ろし、土かぶり ${(rules?.cover ?? DEFAULT_COVER) / 10}cm 以上・最小勾配でマスへ下げています。床下は基礎を出る所（起点）から器具へ勾配をつけています` : '',
        r.unsloped ? `${r.unsloped} か所は床下に勾配をつけられませんでした（流末の点を選んで勾配をつけてください）` : '', r.skipped ? `${r.skipped} 本は出口を決められず、そのままです` : '', 'マスの位置（敷地境界・他の設備との離れ）・マスどうしの接続・勾配は現場に合わせて直してください'];
      commit({ ...r.doc, network: tagNodeFloors(r.doc.network, r.doc.building.floors, get().activeFloorId) }, { selection: null, notice: parts.filter(Boolean).join('。') });
      return r.pipes;
    },
    routeSupplies: (rulesIn) => {
      const rules = rulesIn ?? resolveSupplyRules({ address: get().meta?.address });
      const r = routeSuppliesUnder(get().doc, { burial: rules.burial.v });
      if (r.error) { set({ notice: r.error }); return 0; }
      if (!r.pipes && !r.headers) { set({ notice: [r.notes.length ? 'つなぐ給水・給湯がありません' : 'つなぐ給水・給湯がありません（器具の給水・給湯口はすでにつながっています）', ...r.notes].join('。') }); return 0; }
      // できた案の水理計算（給水）の判定もすぐ知らせる
      const c = calcSupply(r.doc, rules, readSuiriSettings(r.doc.site?.application));
      const verdict = 'error' in c ? `水理計算: できませんでした（${c.error}）`
        : `水理計算: ${c.ok ? '適当' : '不適当'}（全所要水頭 ${c.total.toFixed(2)}m ＋ 余裕 ${c.margin.toFixed(2)}m ${c.required <= c.available ? '≦' : '＞'} 設計水圧 ${c.pressure}MPa（${c.available.toFixed(2)}m））${c.unverified.length ? '・設計水圧は要確認' : ''}${c.ok ? '' : ' → 申請画面の「水理計算書」で口径の提案を使ってください'}`;
      const parts = [`給水 ${r.connected.water} 本・給湯 ${r.connected.hot} 本を床下のヘッダーでつなぎました（案）`, r.headers ? `ヘッダーを ${r.headers} 台、床下に置きました` : '', r.valves ? `止水栓を ${r.valves} 個入れました（器具・給湯器の給水・給湯の口のすぐ先）` : '', r.sleeves ? `外周の基礎の貫通 ${r.sleeves} か所` : '', r.crossings ? `内部の立上りの貫通 ${r.crossings} か所` : '', verdict, ...r.notes, '3D で確かめて、合わない所は直してください'];
      commit({ ...r.doc, network: tagNodeFloors(r.doc.network, r.doc.building.floors, get().activeFloorId) }, { selection: null, notice: parts.filter(Boolean).join('。') });
      return r.pipes;
    },
    autoConnectAll: (opts = {}) => {
      lastAutoOpts = opts;
      const doc = get().doc;
      const rules = opts.supply ?? resolveSupplyRules({ address: get().meta?.address });
      const r = autoConnect(doc, { drainRules: opts.drainRules, burial: rules.burial.v, dropDepth: opts.dropDepth, ...(opts.headers ? { headers: opts.headers } : {}) });
      set({ question: null, questionDoc: null });
      const added = Object.keys(r.doc.network.segments).filter((id) => !doc.network.segments[id]);
      if (r.doc === doc || !added.length) { set({ notice: ['新しくつなぐ配管はありませんでした', ...r.summary].join('。'), question: r.questions[0] ?? null, questionDoc: get().doc }); return 0; }
      // 管種の付いていない新しい管に、屋内・屋外の自動の管種（ほかのボタンと同じ）
      const noMat = added.filter((id) => !r.doc.network.segments[id].material);
      const net = assignAutoMaterials(r.doc.network, r.doc.building, noMat);
      const c = r.supplies ? calcSupply({ ...r.doc, network: net }, rules, readSuiriSettings(r.doc.site?.application)) : null;
      // 判定は短く先頭へ。できなかった理由・不適当のときの直し方は後ろの詳しい内容へ
      const verdict = !c ? '' : 'error' in c ? '水理計算: できませんでした' : `水理計算: ${c.ok ? '適当' : '不適当'}`;
      const verdictMore = !c ? '' : 'error' in c ? `水理計算ができなかった理由: ${c.error}` : c.ok ? '' : '水理計算が不適当です。申請画面の「水理計算書」で口径の提案を使ってください';
      commit({ ...r.doc, network: tagNodeFloors(net, r.doc.building.floors, get().activeFloorId) }, { selection: null });
      // 分岐でつなげない所があれば質問（いまの図に対して。図が変わったら答えても実行しない）
      set({ question: r.questions[0] ?? null, questionDoc: r.questions.length ? get().doc : null });
      const issues = get().drainIssues.length;
      // 先頭は件数の一文（スマホは 2 行だけ見せる）。水理計算の判定・排水の注意の件数はそこに入れ、後ろは詳しい内容
      const head = connectHeadline(doc.network, get().doc.network, { verdict, issues });
      set({ notice: [head, ...r.summary, verdictMore, issues ? '排水の注意は申請の「📂 提出書類一式」で、場所へ移動・直し方を選べます' : '', '元に戻す 1 回で全部戻せます。3D で確かめて、合わない所は直してください'].filter(Boolean).join('。') });
      return added.length;
    },
    placeFixtureAt: (p) => {
      const { doc, activeFloorId, fixtureType } = get();
      // 床下ではヘッダーを床下に置く（出口が描く高さに来るように）。他の器具は床の上に置く
      const under = isUnderFloor(get());
      const mount = under && isHeader(fixtureType) ? Math.max(-1000, get().drawHeight - HEADER_PORT_DZ) : undefined;
      const r = placeFixture(doc, activeFloorId, fixtureType, p, 0, mount !== undefined ? { mountZ: mount } : undefined);
      if (!r.fixtureId) return;
      // 置いたら選択（☝️）に戻す（まちがって次々に置かないように。続けて置くときは「器具」をもう一度押す）
      const label = FIXTURE_CATALOG[fixtureType].label;
      const msg = under && mount === undefined ? `${label}は床の上に置きました（床下に置けるのはヘッダーです）` : `${label}を置きました`;
      commit(r.doc, { selection: { kind: 'fixture', id: r.fixtureId }, tool: 'select', notice: `${msg}（続けて置くときは「器具」をもう一度）` });
    },
    changeFixtureType: (id, type) => {
      const next = changeFixtureTypeOf(get().doc, id, type);
      if (!next) { set({ notice: '配管がつながっているため種類を変えられません（配管を外してから変えてください）' }); return; }
      if (next !== get().doc) commit(next, { selection: { kind: 'fixture', id } });
    },
    rotateFixture: (id) => {
      const f = get().doc.fixtures[id];
      if (f) commit(moveFixture(get().doc, id, f, ((f.rotation + 90) % 360) as Rotation));
    },
    setNodeHeight: (nodeId, z) => {
      const net = get().doc.network, n = net.nodes[nodeId];
      // 設備の接続口の高さは器具で決まるので単独では変えない
      if (!n || n.fixtureId) return;
      const moved = propagateLockedSlopes(net, moveNode(net, nodeId, { ...n.pos, z }), nodeId);
      // 排水の点は手で決めた高さを固定する（自動計算で変えない。📌）
      const drain = segmentsAt(net, nodeId).some((x) => x.system === 'drain' || x.system === 'sewage');
      const next = drain && moved.nodes[nodeId] ? { ...moved, nodes: { ...moved.nodes, [nodeId]: { ...moved.nodes[nodeId], zPin: true } } } : moved;
      commit(withNet(next), lockedCount(next) < lockedCount(net) ? { notice: UNLOCK_NOTICE } : {});
    },
    setSiteBoundary: (pts) => {
      const r = S.setBoundary(get().doc.site ?? {}, pts);
      if (typeof r === 'string') { set({ notice: r }); return r; }
      commit({ ...get().doc, site: r }, { selection: null });
      return null;
    },
    siteRectAroundBuilding: () => {
      const pts = S.rectAroundBuilding(get().doc.building);
      if (!pts) return 'いちばん下の階に壁がありません（壁を描いてから作るか、指でなぞって描いてください）';
      return get().setSiteBoundary(pts);
    },
    dragSiteVertex: (i, p) => {
      if (!get().dragBase) return;
      const r = S.moveVertex(get().doc.site ?? {}, i, p);
      if (typeof r === 'string') { if (get().notice !== r) set({ notice: r }); return; }
      set({ doc: { ...get().doc, site: r } });
    },
    insertSiteVertex: (edge) => {
      const r = S.insertVertex(get().doc.site ?? {}, edge);
      if (typeof r === 'string') { set({ notice: r }); return; }
      commit({ ...get().doc, site: r }, { selection: { kind: 'siteVertex', id: String(edge + 1) } });
    },
    removeSiteVertex: (i) => {
      const r = S.removeVertex(get().doc.site ?? {}, i);
      if (typeof r === 'string') { set({ notice: r }); return; }
      commit({ ...get().doc, site: r }, { selection: null });
    },
    setSiteRoad: (edge, patch) => {
      commit({ ...get().doc, site: S.setRoad(get().doc.site ?? {}, edge, patch) });
    },
    updateSite: (patch) => {
      const doc = get().doc;
      let next: Doc = { ...doc, site: { ...doc.site, ...patch } };
      // 設計GL を手で決めたら「仮」の印を外す
      if ('designGL' in patch && next.site?.glAssumed) { const { glAssumed: _, ...site } = next.site; next = { ...next, site }; }
      // 確認の質問の答えを他の画面（申請書の入力・道路・確認申請書の読み込み）で手で変えたら、その項目の
      // 「答えたときの図面からのおすすめ」を消す（手で決めた答えを、図面が変わったからと聞き直さない）
      const basis = doc.site?.confirmBasis;
      if (patch.application && !('confirmBasis' in patch) && basis) {
        const old = doc.site?.application ?? {};
        const kept = Object.fromEntries(Object.entries(basis).filter(([k]) => (patch.application![k] ?? '') === (old[k] ?? '')));
        if (Object.keys(kept).length !== Object.keys(basis).length) next = { ...next, site: { ...next.site, confirmBasis: kept } };
      }
      // 設計GL が変わると、管底高が既定（GL−600）のマスの接続口が動く。固定勾配の区間も追従させる
      if ('designGL' in patch && patch.designGL !== doc.site?.designGL) {
        next = syncAllFixturePorts(next);
        let network = next.network;
        for (const n of Object.values(network.nodes)) if (n.fixtureId && n.pos.z !== doc.network.nodes[n.id]?.pos.z) network = propagateLockedSlopes(doc.network, network, n.id);
        next = network === next.network ? next : { ...next, network };
      }
      commit(next, lockedCount(next.network) < lockedCount(doc.network) ? { notice: UNLOCK_NOTICE } : {});
    },
    updateFixtureParams: (id, patch) => {
      const doc = get().doc, f = doc.fixtures[id];
      if (!f) return;
      if (patch.diameter !== undefined && !(patch.diameter > 0)) return;
      // 管底を手で入れたマスは固定（📌。自動計算で変えない）
      if (patch.invertZ !== undefined && isManhole(f.type) && patch.invertPin === undefined) patch = { ...patch, invertPin: true };
      const next = moveFixture(doc, id, f, undefined, patch);
      if (next === doc) { set({ notice: patch.mountZ !== undefined || 'mountZ' in patch ? 'この高さにすると配管の長さが 0 になるため変えられません' : '管底高を変えると配管がつながらなくなります' }); return; }
      // 管底が動いたら、固定勾配の区間の上流端も追従させる
      let network = next.network;
      // 管底（または落差）が変わったら、固定勾配の区間の上流端も追従させる
      for (const n of Object.values(next.network.nodes)) if (n.fixtureId === id && (n.pos.z !== doc.network.nodes[n.id]?.pos.z || n.dropIn !== doc.network.nodes[n.id]?.dropIn)) network = propagateLockedSlopes(doc.network, network, n.id);
      commit(network === next.network ? next : { ...next, network }, lockedCount(network) < lockedCount(doc.network) ? { notice: UNLOCK_NOTICE } : {});
    },
    setSegmentSlope: (segId, denominator) => {
      const net = get().doc.network;
      if (!net.segments[segId] || !(denominator > 0)) return;
      const doc = get().doc, ratio = 1 / denominator;
      // 排水・汚水: 勾配を固定（📌）するだけ。高さは自動計算が決める
      const s0 = net.segments[segId];
      if (s0.system === 'drain' || s0.system === 'sewage') {
        let next: Doc = withNet({ ...net, segments: { ...net.segments, [segId]: { ...s0, slope: ratio, slopeLocked: true } } });
        // 後から決めた勾配を優先: 上流端の高さの固定（点・マスの管底）を外す
        const t = buildDrainTrees(doc).find((x) => x.parent.get(s0.a) === segId || x.parent.get(s0.b) === segId);
        const up = t ? (t.parent.get(s0.a) === segId ? s0.a : s0.b) : undefined;
        const un = up ? unpinNode(up)(next) : next;
        const freed = un !== next && (un.network !== next.network || un.fixtures !== next.fixtures);
        commit(un, freed ? { notice: '勾配を固定し、上流の端の高さの固定（📌）を外しました' } : {});
        return;
      }
      const isOutlet = (id: string) => isOutletNode(doc, id);
      const next = setSlopeRatio(net, segId, ratio, isOutlet);
      if (next !== net) {
        // 動いた端から下流へ固定区間を連鎖させる
        const seg0 = net.segments[segId];
        let out = next;
        for (const id of [seg0.a, seg0.b]) if (out.nodes[id].pos.z !== net.nodes[id].pos.z) out = propagateLockedSlopes(net, out, id, { skip: [segId] });
        commit(withNet(out), lockedCount(out) < lockedCount(net) ? { notice: UNLOCK_NOTICE } : {});
        return;
      }
      // 上流端がマス（管底高は器具で決まる）: そのマスの管底高を 下流端 + 勾配×距離 に変える
      const seg = net.segments[segId];
      const down = downstreamEnd(net, seg, isOutlet);
      const upId = down === 'a' ? seg.b : seg.a, downId = down === 'a' ? seg.a : seg.b;
      const upMh = manholeAt(doc, upId);
      if (upMh) {
        const z = Math.round((net.nodes[downId].pos.z + ratio * planLength(net, seg)) * 10) / 10;
        const moved = moveFixture(doc, upMh.id, upMh, undefined, { invertZ: z });
        if (moved !== doc) {
          let mnet: Network = { ...moved.network, segments: { ...moved.network.segments, [segId]: { ...moved.network.segments[segId], slope: ratio, slopeLocked: true } } };
          // 動いたマスの管底につながる他の固定区間も追従させる
          for (const n of Object.values(mnet.nodes)) if (n.fixtureId === upMh.id && n.pos.z !== net.nodes[n.id]?.pos.z) mnet = propagateLockedSlopes(net, mnet, n.id, { skip: [segId] });
          commit({ ...moved, network: mnet }, lockedCount(mnet) < lockedCount(net) ? { notice: UNLOCK_NOTICE } : {});
          return;
        }
      }
      set({ notice: '勾配をつけると配管がつながらなくなります（端の高さを確認してください）' });
    },
    setSegmentSlopeLocked: (segId, locked) => {
      const net = get().doc.network, s = net.segments[segId];
      if (!s || isSlopePinned(s) === locked) return;
      if (locked) { get().setSegmentSlope(segId, s.slope ? Math.round(1 / s.slope) : Math.round(1 / defaultSlopeFor(s.diameter))); return; }
      // 外す: 以前の slopeLocked も新しい slopePin も外す（自動に戻す）
      const { slopePin: _p, ...rest } = s;
      commit(withNet({ ...net, segments: { ...net.segments, [segId]: { ...rest, slopeLocked: false } } }));
    },
    updateSegment: (segId, patch) => {
      const net = get().doc.network;
      const s = net.segments[segId];
      if (!s || (patch.diameter !== undefined && !(patch.diameter > 0))) return;
      // 排水の管径を手で決めたら固定（📌。自動で変えない）
      const pin = patch.diameter !== undefined && patch.diameter !== s.diameter && (s.system === 'drain' || s.system === 'sewage') ? { diameterPin: true } : {};
      commit(withNet({ ...net, segments: { ...net.segments, [segId]: { ...s, ...patch, ...pin } } }));
    },
    updateSegments: (patches) => {
      const net = get().doc.network;
      const entries = Object.entries(patches).filter(([id]) => net.segments[id]);
      if (!entries.length || entries.some(([, p]) => p.diameter !== undefined && !(p.diameter > 0))) return;
      const segments = { ...net.segments };
      for (const [id, p] of entries) segments[id] = { ...segments[id], ...p };
      commit(withNet({ ...net, segments }));
    },
    activeUnderlayId: null,
    showUnderlays: true,
    setShowUnderlays: (showUnderlays) => set({ showUnderlays }),
    scalePick: null,
    setActiveUnderlay: (activeUnderlayId) => set({ activeUnderlayId, scalePick: null }),
    addUnderlay: (u) => {
      const id = newId('u');
      const doc = get().doc;
      const room = underlayRoom(u.src);
      if (room) { set({ notice: room }); return ''; }
      commit({ ...doc, underlays: { ...(doc.underlays ?? {}), [id]: { ...u, id } } }, { activeUnderlayId: id });
      return id;
    },
    updateUnderlay: (id, patch) => {
      const doc = get().doc;
      const u = doc.underlays?.[id];
      if (!u) return;
      const n = { ...u, ...patch };
      if (!(n.mmPerPx > 0) || !(n.opacity >= 0 && n.opacity <= 1) || !Number.isFinite(n.rotation)) return;
      if (Object.keys(patch).every((k) => (patch as Record<string, unknown>)[k] === (u as Record<string, unknown>)[k])) return;
      commit({ ...doc, underlays: { ...doc.underlays, [id]: n } });
    },
    setUnderlayPaperScale: (id, n) => {
      const doc = get().doc;
      const u = doc.underlays?.[id];
      const next = u && applyPaperScale(u, n);
      if (!next || (next.mmPerPx === u.mmPerPx && u.scaled)) return;
      commit({ ...doc, underlays: { ...doc.underlays, [id]: next } }, { scalePick: null });
    },
    deleteUnderlay: (id) => {
      const doc = get().doc;
      if (!doc.underlays?.[id]) return;
      const underlays = { ...doc.underlays };
      delete underlays[id];
      commit({ ...doc, underlays }, { activeUnderlayId: get().activeUnderlayId === id ? null : get().activeUnderlayId, scalePick: null });
    },
    dragUnderlay: (id, dx, dy) => {
      const base = get().dragBase;
      const u = base?.underlays?.[id];
      if (!base || !u) return;
      set({ doc: { ...get().doc, underlays: { ...get().doc.underlays, [id]: { ...u, center: { x: u.center.x + dx, y: u.center.y + dy } } } } });
    },
    dragUnderlayOpacity: (id, opacity) => {
      const base = get().dragBase;
      const u = get().doc.underlays?.[id];
      if (!base || !u || !(opacity >= 0 && opacity <= 1)) return;
      set({ doc: { ...get().doc, underlays: { ...get().doc.underlays, [id]: { ...u, opacity } } } });
    },
    startScalePick: (id) => { if (get().doc.underlays?.[id]) set({ scalePick: { id, pts: [] }, activeUnderlayId: id, tool: 'underlay' }); },
    addScalePoint: (p) => {
      const sp = get().scalePick;
      if (sp) set({ scalePick: { ...sp, pts: sp.pts.length >= 2 ? [p] : [...sp.pts, p] } });
    },
    cancelScalePick: () => set({ scalePick: null }),
    applyScale: (realMm) => {
      const sp = get().scalePick;
      const doc = get().doc;
      const u = sp && doc.underlays?.[sp.id];
      if (!sp || !u || sp.pts.length !== 2) return false;
      const n = rescaleByTwoPoints(u, sp.pts[0], sp.pts[1], realMm);
      if (!n) return false;
      commit({ ...doc, underlays: { ...doc.underlays, [u.id]: n } }, { scalePick: null });
      return true;
    },
    importSite: ({ polygon, underlay: one, underlays: many }) => {
      const doc = get().doc;
      const floorId = get().activeFloorId;
      let b = doc.building, walls = 0, failed = 0;
      if (polygon) {
        polygon.forEach((p, i) => {
          const r = B.addWall(b, floorId, p, polygon[(i + 1) % polygon.length], { kind: 'exterior' });
          if (r.wallIds.length) { b = r.b; walls += r.wallIds.length; } else failed++;
        });
      }
      let underlays = doc.underlays ?? {};
      let activeUnderlayId = get().activeUnderlayId;
      const list = [...(one ? [one] : []), ...(many ?? [])];
      let pending = 0;
      for (const underlay of list) {
        const room = underlayRoom(underlay.src, undefined, pending);
        pending += underlay.src.length;
        if (room) { set({ notice: room }); return null; }
        const id = newId('u');
        underlays = { ...underlays, [id]: { ...underlay, id } };
        activeUnderlayId = id;
      }
      if (!walls && !list.length) return null;
      commit({ ...doc, building: b, underlays }, { activeUnderlayId, selection: null });
      return { walls, failed };
    },
    readUnderlayWalls: (underlayId, walls, replace) => {
      const doc = get().doc;
      const u = doc.underlays?.[underlayId];
      if (!u || !u.scaled || !walls.length) return null;
      let b = doc.building;
      const existing = B.wallsOnFloor(b, u.floorId);
      if (existing.length && !replace) return null;
      const locked = existing.filter((w) => w.locked).length;
      if (locked) { set({ notice: `この階にはロック中の壁が ${locked} 本あります（図面から読み取った壁）。置き換えるときは、壁を選んで「🔒 位置をロック」を外してください` }); return null; }
      for (const w of existing) b = B.deleteWall(b, w.id);
      const specs = walls.map((w) => ({ ...w, a: pxToWorld(u, w.a), b: pxToWorld(u, w.b) }));
      let added = 0;
      for (const w of specs) { const r = B.addWall(b, u.floorId, w.a, w.b, { thickness: w.thickness, kind: w.kind }); if (r.wallIds.length) { b = r.b; added++; } }
      if (!added) return null;
      const op = addSpecOpenings(b, u.floorId, specs);
      commit(withBld(op.b), { selection: null });
      // 本数は入れた後のこの階の壁（T でつながる所で分かれた後。画面の「この階の壁 N 本」と同じ数え方）
      const now = B.wallsOnFloor(op.b, u.floorId);
      return { walls: now.length, exterior: now.filter((w) => w.kind === 'exterior').length, openings: op.count };
    },
    addOpeningsBatch: (wallId, list) => {
      let b = get().doc.building, added = 0;
      const failedIdx: number[] = [];
      list.forEach((o, i) => {
        const r = B.addOpening(b, wallId, o.type, o.offset, { width: o.width, height: o.height, sill: o.sill });
        if (r.openingId) { b = r.b; added++; } else failedIdx.push(i);
      });
      if (added) commit(withBld(b), { selection: { kind: 'wall', id: wallId } });
      return { added, failed: failedIdx.length, failedIdx };
    },
    setSegmentMeasured: (segId, mm) => {
      const net = get().doc.network;
      const s = net.segments[segId];
      if (!s || (mm !== undefined && !(Number.isFinite(mm) && mm > 0))) return;
      const { measuredLength: _m, measuredApprox: _a, ...rest } = s;
      if (mm === s.measuredLength && !s.measuredApprox) return;
      const seg: Segment = mm === undefined ? rest : { ...rest, measuredLength: mm };
      commit({ ...get().doc, network: { ...net, segments: { ...net.segments, [segId]: seg } } });
    },
    setSegmentExtraRate: (segId, rate) => {
      const net = get().doc.network;
      const s = net.segments[segId];
      if (!s || (rate !== undefined && !(Number.isFinite(rate) && rate >= 0 && rate <= 10)) || s.extraRate === rate) return;
      const { extraRate: _e, ...rest } = s;
      commit({ ...get().doc, network: { ...net, segments: { ...net.segments, [segId]: rate === undefined ? rest : { ...rest, extraRate: rate } } } });
    },
    setNodeFitting: (nodeId, type) => {
      const net = get().doc.network;
      const n = net.nodes[nodeId];
      if (!n) return;
      const degree = Object.values(net.segments).filter((s) => s.a === nodeId || s.b === nodeId).length;
      const { fitting: _f, ...rest } = n;
      const node = type === undefined ? rest : { ...rest, fitting: { type, degree } };
      if (type === undefined && !n.fitting) return;
      commit({ ...get().doc, network: { ...net, nodes: { ...net.nodes, [nodeId]: node } } });
    },
    connectNearest: (nodeId) => {
      const { network, fixtures } = get().doc;
      const c = findConnectCandidate(network, fixtures, nodeId);
      if (!c) { set({ notice: '近く（60cm以内）につなげる同じ種類の配管がありません' }); return; }
      const next = connectToCandidate(network, nodeId, c);
      if (next === network) { set({ notice: 'この位置ではつなげません（配管が重なる・短すぎるなど）' }); return; }
      commit(withNet(next), { selection: null, notice: c.type === 'segment' ? '配管の途中につなぎました（分岐）' : '配管の端どうしをつなぎました' });
    },
    detachSegmentEnd: (segId, end) => {
      const net = get().doc.network;
      const next = detachSegEnd(net, segId, end);
      if (next === net) { set({ notice: 'この端は外せません（区間が短すぎる・他につながっていない）' }); return; }
      commit(withNet(next), { selection: { kind: 'segment', id: segId } });
    },
    setSlopeFromOutlet: (nodeId, slope) => {
      const r = applySlope(get().doc.network, nodeId, slope);
      if (!r) { set({ notice: '流末には排水の横管の端（立て管・器具とのつなぎ目を含む）を選んでください。横管の途中の点や、配管が重なる場合は変更できません' }); return; }
      // 選んだ点を下流の出口として高さを固定し（📌）、勾配を選んだときはその勾配も固定する
      const out = r.net.nodes[nodeId];
      let net = { ...r.net, nodes: { ...r.net.nodes, [nodeId]: { ...out, zPin: true } } };
      if (slope !== 'auto') net = { ...net, segments: Object.fromEntries(Object.entries(net.segments).map(([id, x]) => [id, r.net.segments[id].slope === slope && get().doc.network.segments[id]?.slope !== slope ? { ...x, slopePin: true } : x])) };
      commit(withNet(net), { notice: `${r.segments}区間に勾配をつけ、${r.nodes}点の高さを変えました（出口の高さを固定 📌）` });
    },
    setSegmentSupport: (segId, patch) => {
      const net = get().doc.network;
      const s0 = net.segments[segId];
      if (!s0) return;
      const s = { ...s0 };
      if (patch.support !== undefined) { if (patch.support === null) delete s.support; else s.support = patch.support; }
      if (patch.substrate !== undefined) { if (patch.substrate === null) delete s.substrate; else s.substrate = patch.substrate; }
      if (s.support === s0.support && s.substrate === s0.substrate) return;
      commit({ ...get().doc, network: { ...net, segments: { ...net.segments, [segId]: s } } });
    },
    updateEstimate: (patch) => {
      const doc = get().doc;
      const next = { ...(doc.estimate ?? defaultEstimate()), ...patch };
      // 保存形式の範囲外は受け付けない（保存失敗を防ぐ）
      if (!estimateSchema.safeParse(next).success) return;
      commit({ ...doc, estimate: next });
    },
    setPrice: (key, item) => {
      if (item && !estimateSchema.shape.prices.valueType.safeParse(item).success) return;
      const doc = get().doc;
      const e = doc.estimate ?? defaultEstimate();
      const prices = { ...e.prices };
      if (item) prices[key] = item;
      else delete prices[key];
      commit({ ...doc, estimate: { ...e, prices } });
    },
    addExtraItem: () => {
      const doc = get().doc;
      const e = doc.estimate ?? defaultEstimate();
      commit({ ...doc, estimate: { ...e, extras: [...e.extras, { id: newId('x'), name: 'その他', quantity: 1, unit: '式', unitPrice: 0 }] } });
    },
    updateExtraItem: (id, patch) => {
      const doc = get().doc;
      const e = doc.estimate ?? defaultEstimate();
      if ((patch.quantity !== undefined && !Number.isFinite(patch.quantity)) || (patch.unitPrice !== undefined && !Number.isFinite(patch.unitPrice))) return;
      commit({ ...doc, estimate: { ...e, extras: e.extras.map((x) => (x.id === id ? { ...x, ...patch } : x)) } });
    },
    removeExtraItem: (id) => {
      const doc = get().doc;
      const e = doc.estimate ?? defaultEstimate();
      commit({ ...doc, estimate: { ...e, extras: e.extras.filter((x) => x.id !== id) } });
    },
    deleteSelectedBranch: () => {
      const sel = get().selection;
      if (sel?.kind !== 'segment') return;
      const net = get().doc.network;
      const tee = findUpstreamBranchPoint(net, sel.id);
      if (!tee) return;
      commit(withNet(deleteBranch(net, tee.nodeId, tee.segmentId)), { selection: null });
    },

    beginDrag: () => set({ dragBase: get().doc }),
    // ドラッグ中（beginDrag 後）だけ有効。途中で Undo 等により終了したドラッグの続きは無視する
    dragNode: (nodeId, pos) => {
      const base = get().dragBase;
      const n0 = base?.network.nodes[nodeId];
      if (!base || !n0 || n0.fixtureId) return;
      // 元の位置に戻した（動かしていない）: ドラッグ前のまま（履歴を増やさない）
      if (Math.hypot(pos.x - n0.pos.x, pos.y - n0.pos.y, pos.z - n0.pos.z) < 0.01) { set({ doc: base }); return; }
      let moved = propagateLockedSlopes(base.network, moveNode(get().doc.network, nodeId, pos), nodeId);
      // 排水の点を上下に動かしたら、その高さで固定（📌）。平面だけの移動は高さを自動のまま
      const drain = segmentsAt(base.network, nodeId).some((x) => x.system === 'drain' || x.system === 'sewage');
      if (drain && moved.nodes[nodeId] && Math.abs(pos.z - n0.pos.z) > 0.5) moved = { ...moved, nodes: { ...moved.nodes, [nodeId]: { ...moved.nodes[nodeId], zPin: true } } };
      liveSet(withNet(moved));
    },
    dragSegment: (segId, d) => {
      const base = get().dragBase;
      const s = base?.network.segments[segId];
      if (!base || !s) return;
      const ids = movable(base.network, [s.a, s.b]);
      if (ids.length) liveSet({ ...get().doc, network: translateNodes(base.network, ids, d) });
    },
    dragFixture: (id, p) => {
      if (!get().dragBase) return;
      const f = get().doc.fixtures[id];
      // 自動で置いたマスを動かしたら、そのマスは使う人のもの（自動で扱わない）
      const params = f?.params?.auto && isManhole(f.type) ? { auto: undefined } : undefined;
      liveSet(moveFixture(get().doc, id, p, undefined, params));
    },
    dropNode: (nodeId, target) => {
      const { network: net, fixtures } = get().doc;
      if (!get().dragBase || !target || !net.nodes[nodeId]) return;
      const bad = target.type === 'node'
        ? conflictBetween(net, fixtures, target.id, nodeId)
        : (() => { const t = net.segments[target.id]; const c = t && conflictAt(net, fixtures, nodeId, t.system); return c && t ? [c, t.system] as const : null; })();
      if (bad) { set({ notice: conflictMessage(bad[0], bad[1]) }); return; }
      const next = target.type === 'node' ? mergeNodes(net, target.id, nodeId) : connectNodeToSegment(net, nodeId, target.id);
      if (next !== net) set({ doc: withNet(next), selection: null });
    },
    dragCorner: (cornerId, p) => {
      if (!get().dragBase) return;
      const next = B.moveCorner(get().doc.building, cornerId, p);
      if (B.lockedWallsMoved(get().doc.building, next)) { if (get().notice !== WALL_LOCK_NOTICE) set({ notice: WALL_LOCK_NOTICE }); return; }
      set({ doc: withBld(next) });
    },
    dragWall: (wallId, dx, dy) => {
      const base = get().dragBase;
      if (!base) return;
      const next = B.moveWall(base.building, wallId, dx, dy);
      if (B.lockedWallsMoved(base.building, next)) { if (get().notice !== WALL_LOCK_NOTICE) set({ notice: WALL_LOCK_NOTICE }); return; }
      set({ doc: { ...get().doc, building: next } });
    },
    cancelDrag: () => {
      const base = get().dragBase;
      if (base) set({ doc: base, dragBase: null, drainIssues: solveDoc(base).issues });
    },
    endDrag: () => {
      const { dragBase, past } = get();
      if (!dragBase) return;
      // 終わりに排水を計算し直す（ドラッグ中は置かなかったマスもここで。壁・角を動かすと床下・建物の内外が変わる）
      if (get().doc !== dragBase) { const r = solveDoc(get().doc, dragBase); set({ doc: syncNotes(r.doc, dragBase), drainIssues: r.issues }); }
      const doc = get().doc;
      const changed = dragBase.building !== doc.building || dragBase.network !== doc.network || dragBase.fixtures !== doc.fixtures || dragBase.underlays !== doc.underlays || dragBase.elevations !== doc.elevations || dragBase.site !== doc.site || dragBase.notes !== doc.notes;
      set({ dragBase: null, ...(changed ? { past: [...past, dragBase].slice(-HISTORY_LIMIT), future: [], revision: get().revision + 1 } : {}), ...(changed && lockedCount(doc.network) < lockedCount(dragBase.network) ? { notice: UNLOCK_NOTICE } : {}) });
    },

    sketchOutline: (raw, tolerance) => {
      const st = get(), floorId = st.activeFloorId, b0 = st.doc.building;
      if (B.wallsOnFloor(b0, floorId).some((w) => w.kind === 'exterior')) {
        set({ notice: 'この階にはもう外壁があります。描き直すときは外壁を消してからなぞってください' });
        return false;
      }
      const poly = straightenOutline(raw, { tolerance, ortho: st.orthoSnap });
      if (!poly) { set({ notice: '形になりませんでした。建物の外周を1周なぞってください' }); return false; }
      const r = addOutlineWalls(b0, floorId, poly);
      if (!r.wallIds.length) { set({ notice: '外壁を作れませんでした（既存の壁と重なっています）' }); return false; }
      const b = copyOutlineToEmptyFloors(r.b, floorId);
      const copied = b.floors.filter((f) => f.id !== floorId && B.wallsOnFloor(r.b, f.id).length === 0 && B.wallsOnFloor(b, f.id).length > 0).length;
      commit(withBld(b), {
        tool: 'select', selection: null,
        notice: `外形を作りました${copied ? `（${copied}つの上の階にも同じ外壁）` : ''}。実測の寸法を入れましょう`,
      });
      get().openDimWizard(floorId);
      return true;
    },
    setOutlineLength: (wallId, mm, fixed, force = false) => {
      const r = applyOutlineLength(get().doc, wallId, mm, fixed, force);
      if (r.ok && B.lockedWallsMoved(get().doc.building, r.doc.building)) { set({ notice: WALL_LOCK_NOTICE }); return { ok: false, error: WALL_LOCK_NOTICE }; }
      if (r.ok) commit(r.doc, { selection: { kind: 'wall', id: wallId } });
      return r;
    },
    openDimWizard: (floorId, wallId) => {
      const f = floorId ?? get().activeFloorId;
      const loop = outlineLoop(get().doc.building, f);
      if (!loop) { set({ notice: '外壁が1周つながっていないため、順番に寸法を入れられません' }); return false; }
      const index = Math.max(0, wallId ? loop.walls.indexOf(wallId) : loop.walls.findIndex((id) => get().doc.building.walls[id].lengthSet === false));
      set({ dimWizard: { floorId: f, index }, activeFloorId: f, tool: 'select', selection: { kind: 'wall', id: loop.walls[index] } });
      return true;
    },
    setDimIndex: (index) => {
      const w = get().dimWizard;
      const loop = w && outlineLoop(get().doc.building, w.floorId);
      if (!w || !loop) { set({ dimWizard: null }); return; }
      const i = ((index % loop.walls.length) + loop.walls.length) % loop.walls.length;
      set({ dimWizard: { ...w, index: i }, selection: { kind: 'wall', id: loop.walls[i] } });
    },
    closeDimWizard: () => set({ dimWizard: null }),
    setElevDraw: (elevDraw) => set({ elevDraw, tool: elevDraw === 'pipe' ? 'pipe' : 'select', selection: null }),
    openWallFace: (wallId, mode = 'build') => {
      const doc = get().doc;
      if (!doc.building.walls[wallId]) return '壁が見つかりません';
      const ex = Object.values(doc.elevations ?? {}).find((e) => e.wallId === wallId);
      if (ex) get().openElevation(ex.id);
      else { const err = get().addElevation(elevationFromWall(doc.building, wallId)); if (err) return err; }
      get().setElevDraw(mode);
      return null;
    },
    addFromFace: (elId, what, r, size) => {
      const doc = get().doc, el = doc.elevations?.[elId];
      if (!el) return '立面が見つかりません';
      const b = doc.building;
      if (what === 'door' || what === 'window') {
        const u0 = Math.min(r.u0, r.u1), u1 = Math.max(r.u0, r.u1), v0 = Math.min(r.v0, r.v1), v1 = Math.max(r.v0, r.v1);
        const fw = faceWallAt(b, el, (u0 + u1) / 2, v0 + 1);
        if (!fw) return '四角を外壁の上に描いてください';
        const f = B.floorById(b, fw.floorId)!;
        const sill = what === 'door' ? 0 : Math.max(0, Math.round(el.baseZ + v0 - f.elevation));
        const height = Math.round(v1 - (what === 'door' ? f.elevation - el.baseZ : v0));
        const res = B.addOpening(b, fw.wall.id, what, fw.offset, { width: Math.round(u1 - u0), height, sill });
        if (!res.openingId) return `${what === 'door' ? 'ドア' : '窓'}を付けられません（壁からはみ出す・天井より高い・他と重なる）`;
        commit(withBld(res.b), { selection: { kind: 'opening', id: res.openingId } });
        return null;
      }
      const res = what === 'bump' || what === 'setback'
        ? bumpFace(b, el, r, what === 'bump' ? size : -size)
        : addFaceMember(b, el, what, r, size);
      if (!res.ok) return res.error;
      // 押し込み・張り出しで、位置をロックした壁は動かさない
      if ((what === 'bump' || what === 'setback') && (B.lockedWallsMoved(b, res.b) || Object.values(b.walls).some((w) => w.locked && !res.b.walls[w.id]))) return WALL_LOCK_NOTICE;
      let elevations = doc.elevations;
      if (what === 'bump' || what === 'setback') {
        // 立面の元の壁が分割・移動したら、立面をこの面の上の壁に付け替える（面の位置も合わせる）
        const nb = res.b;
        const own = el.wallId ? nb.walls[el.wallId] : undefined;
        let next = el;
        if (own && el.wallId) {
          const g = elevationFromWall(nb, el.wallId);
          next = { ...el, origin: g.origin, dir: g.dir, normal: g.normal };
        } else if (el.wallId) {
          const onFace = B.wallsOnFloor(nb, el.floorId).find((w) => {
            if (w.kind !== 'exterior') return false;
            const da = worldToElev(el, { ...nb.corners[w.a], z: 0 }).depth, db = worldToElev(el, { ...nb.corners[w.b], z: 0 }).depth;
            return Math.abs(da + el.faceOffset) <= 60 && Math.abs(db + el.faceOffset) <= 60;
          });
          next = { ...el, wallId: onFace?.id };
          if (!onFace) delete next.wallId;
        }
        if (next !== el) elevations = { ...elevations, [el.id]: next };
      }
      commit({ ...withBld(res.b), elevations }, { selection: what === 'bump' || what === 'setback' ? null : { kind: 'member', id: res.ids[0] } });
      return null;
    },
    addStairFromFace: (elId, p, q) => {
      const doc = get().doc, el = doc.elevations?.[elId];
      if (!el) return '立面が見つかりません';
      const res = addFaceStair(doc.building, el, p, q);
      if (!res.ok) return res.error;
      commit(withBld(res.b), { selection: { kind: 'member', id: res.ids[0] } });
      return null;
    },
    updateMember: (id, patch) => commit(withBld(updateMember(get().doc.building, id, patch))),
    avoidObstacle: (segId, memberId, style) => {
      const doc = get().doc;
      const hit = findHits(doc, [segId]).find((h) => h.memberId === memberId);
      if (!hit) return 'ぶつかっていません';
      const r = applyDetour(doc, hit, style);
      if (!r.ok) return r.error;
      commit(r.doc, { selection: { kind: 'segment', id: r.segIds[2] ?? r.segIds[0] }, notice: style === 'square' ? '90°エルボ4つで回りました' : '45°エルボ4つで回りました' });
      return null;
    },
    setPenetration: (segId, memberId, on) => {
      const doc = get().doc;
      const s = doc.network.segments[segId];
      if (!s) return;
      const m = doc.building.members?.[memberId];
      commit(markPenetration(doc, { segId, memberId, kind: m?.kind ?? 'beam', t0: 0, t1: 0 }, on), { notice: on ? '貫通（スリーブ）にしました。構造の確認が必要です（積算の要確認に出ます）' : null });
    },
    addWall: (p, q) => {
      const r = B.addWall(get().doc.building, get().activeFloorId, p, q);
      if (r.wallIds[0]) commit(withBld(r.b), { selection: { kind: 'wall', id: r.wallIds[0] } });
    },
    addRoom: (p, q) => {
      if (Math.abs(p.x - q.x) < 300 || Math.abs(p.y - q.y) < 300) return;
      const n = Object.values(get().doc.building.rooms).filter((r) => r.floorId === get().activeFloorId).length + 1;
      const r = B.addRoomRect(get().doc.building, get().activeFloorId, p, q, `部屋${n}`);
      commit(withBld(r.b), { selection: { kind: 'room', id: r.roomId } });
    },
    addOpening: (wallId, type, offset) => {
      const r = B.addOpening(get().doc.building, wallId, type, offset);
      if (r.openingId) commit(withBld(r.b), { selection: { kind: 'opening', id: r.openingId } });
    },
    updateWall: (id, patch) => { commit(withBld(B.updateWall(get().doc.building, id, patch))); },
    setWallsLocked: (ids, locked) => {
      const next = B.setWallsLocked(get().doc.building, ids, locked);
      if (next !== get().doc.building) commit(withBld(next));
    },
    updateOpening: (id, patch) => { commit(withBld(B.updateOpening(get().doc.building, id, patch))); },
    renameRoom: (id, name) => { commit(withBld(B.renameRoom(get().doc.building, id, name))); },
    splitRoomAt: (roomId, p, q, withWall) => {
      const r = splitRoom(get().doc.building, roomId, p, q);
      if (!r.roomIds.length) return;
      let b = r.b;
      if (withWall) for (const [p0, p1] of r.cuts) b = B.addWall(b, b.rooms[r.roomIds[0]].floorId, p0, p1).b;
      commit(withBld(b), { selection: { kind: 'room', id: r.roomIds[0] } });
    },
    startMerge: () => {
      const sel = get().selection;
      if (sel?.kind === 'room') set({ pendingMerge: sel.id });
    },
    cancelMerge: () => set({ pendingMerge: null }),
    mergeRoomWith: (otherId) => {
      const a = get().pendingMerge;
      set({ pendingMerge: null });
      if (!a) return;
      const r = mergeRooms(get().doc.building, a, otherId);
      if (r.roomId) commit(withBld(r.b), { selection: { kind: 'room', id: r.roomId } });
    },
    addFloor: (copyExterior) => {
      const r = B.addFloor(get().doc.building, copyExterior ? { copyExteriorFrom: get().activeFloorId } : {});
      commit(withBld(r.b), { activeFloorId: r.floorId, selection: null });
    },
    updateFloor: (id, patch) => {
      const nb = B.updateFloor(get().doc.building, id, patch);
      if (nb === get().doc.building) return;
      const next = withFloors(nb);
      if (next) commit(next);
    },
    deleteFloor: (id) => {
      const nb = B.deleteFloor(get().doc.building, id);
      if (nb === get().doc.building) return;
      const next = withFloors(nb, id);
      if (next) commit(next, { activeFloorId: fixActiveFloor(next, get().activeFloorId), selection: null });
    },
    deleteSelected: () => {
      const sel = get().selection;
      if (!sel) return;
      const { building, network } = get().doc;
      let next: Doc | null = null;
      if (sel.kind === 'note') { get().removeNote(sel.id); return; }
      if (sel.kind === 'segment') next = withNet(deleteSegment(network, sel.id));
      else if (sel.kind === 'node') next = withNet(deleteFitting(network, sel.id));
      else if (sel.kind === 'fixture') {
        const f = get().doc.fixtures[sel.id];
        next = deleteFixture(get().doc, sel.id);
        // 自動で置いたマスを消したら、そこには自動で置き直さない
        if (f && isManhole(f.type) && f.params?.auto) next = { ...next, site: { ...(next.site ?? {}), manholeSuppressed: [...(next.site?.manholeSuppressed ?? []), { x: f.x, y: f.y }] } };
      }
      else if (sel.kind === 'wall') {
        if (building.walls[sel.id]?.locked) { set({ notice: WALL_LOCK_NOTICE }); return; }
        next = withBld(B.deleteWall(building, sel.id));
      }
      else if (sel.kind === 'opening') next = withBld(B.deleteOpening(building, sel.id));
      else if (sel.kind === 'room') next = withBld(B.deleteRoom(building, sel.id));
      else if (sel.kind === 'member') next = withBld(deleteMember(building, sel.id));
      if (next) commit(next, { selection: null });
    },

    setVisibility: (cat, mode) => set({ visibility: { ...get().visibility, [cat]: mode } }),
    setVisibilityPreset: (p) => set({ visibility: presetVisibility(p) }),
    connectToPort: (fromId, toId) => {
      const { doc } = get();
      if (!portCandidates(doc, fromId, Infinity).some((c) => c.nodeId === toId)) {
        set({ notice: 'この接続口にはつなげません（同じ器具・種類や向きが合わない・すでにつながっている）' });
        return;
      }
      const attrs = nodeAttrs(doc.network, doc.fixtures, fromId).attrs;
      if (!attrs) return;
      const prev = get().selection;
      drawCore(routeToPort(doc.network.nodes[fromId].pos, doc.network.nodes[toId].pos), attrs, { startNodeId: fromId, endNodeId: toId });
      if (get().doc.network === doc.network) {
        if (!get().notice) set({ notice: 'ルートを作れませんでした。配管ツールでなぞってつないでください' });
        return;
      }
      // 器具のパネルからつないだときは器具を選んだままにする（続けて別の接続口もつなげるように）
      const toPort = portCandidates(doc, fromId, Infinity).find((c) => c.nodeId === toId);
      const dia = toPort?.diameterNote ? `。口径が違います（${toPort.diameterNote}）。径違いの継手を確認してください` : '';
      const slope = isDrain(attrs.system) ? '。排水は区間を選んで「勾配」を設定してください' : '';
      set({ notice: `仮のルートでつなぎました。点をドラッグすると経路を直せます${dia}${slope}`, ...(prev?.kind === 'fixture' ? { selection: prev } : {}) });
    },
    setElementVisibility: (id, mode) => {
      const hiddenIds = get().hiddenIds.filter((x) => x !== id);
      const ghostIds = get().ghostIds.filter((x) => x !== id);
      if (mode === 'hide') hiddenIds.push(id);
      if (mode === 'ghost') ghostIds.push(id);
      set({ hiddenIds, ghostIds });
    },
    resetElementVisibility: () => set({ hiddenIds: [], ghostIds: [] }),

    undo: () => {
      get().endDrag();
      const { past, doc, future } = get();
      const prev = past.at(-1);
      if (!prev) return;
      set({ doc: prev, drainIssues: solveDoc(prev).issues, past: past.slice(0, -1), future: [doc, ...future], revision: get().revision + 1, selection: null, pendingMerge: null, activeFloorId: fixActiveFloor(prev, get().activeFloorId), activeElevationId: fixElev(prev), ...fixDim(prev) });
    },
    redo: () => {
      get().endDrag();
      const { past, doc, future } = get();
      const next = future[0];
      if (!next) return;
      set({ doc: next, drainIssues: solveDoc(next).issues, past: [...past, doc], future: future.slice(1), revision: get().revision + 1, selection: null, pendingMerge: null, activeFloorId: fixActiveFloor(next, get().activeFloorId), activeElevationId: fixElev(next), ...fixDim(next) });
    },
  };

});

const midpoint = (net: Network, a: string, b: string): Vec3 => {
  const p = net.nodes[a].pos, q = net.nodes[b].pos;
  return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 };
};

/** 器具の接続口、または接続口から真下へ下ろしただけの立て管の端なら、その口径 */
function fixturePipeDiameter(doc: Doc, nodeId: string): number | undefined {
  const net = doc.network, n = net.nodes[nodeId];
  if (!n) return undefined;
  const segs = Object.values(net.segments).filter((sg) => sg.a === nodeId || sg.b === nodeId);
  if (n.fixtureId) return segs.length ? undefined : nodeAttrs(net, doc.fixtures, nodeId).attrs?.diameter;
  if (segs.length !== 1) return undefined;
  const o = net.nodes[segs[0].a === nodeId ? segs[0].b : segs[0].a];
  const dropped = Math.hypot(o.pos.x - n.pos.x, o.pos.y - n.pos.y) < 1 && o.pos.z > n.pos.z;
  return o.fixtureId && dropped ? segs[0].diameter : undefined;
}

/** 床下を表示中か（床下の階 = いちばん下の階を表示しているときだけ） */
export const isUnderFloor = (st: { underFloor: boolean; activeFloorId: string; doc: Doc }) =>
  st.underFloor && st.doc.building.floors[0]?.id === st.activeFloorId;

/** 現在の階の床高さ(mm) */
export const activeFloorElevation = () => {
  const s = useStore.getState();
  return B.floorById(s.doc.building, s.activeFloorId)?.elevation ?? 0;
};

/** 区間から配管をたどり、片側にだけある最寄りの分岐点（次数3以上）と、そこから枝側へ出る区間を返す */
export function findUpstreamBranchPoint(net: Network, segId: string): { nodeId: string; segmentId: string } | null {
  const start = net.segments[segId];
  if (!start) return null;
  const found: { nodeId: string; segmentId: string }[] = [];
  for (const startNode of [start.a, start.b]) {
    let seg = start;
    let node = startNode;
    const seen = new Set<string>();
    while (!seen.has(seg.id)) {
      seen.add(seg.id);
      const segs = Object.values(net.segments).filter((s) => s.a === node || s.b === node);
      if (segs.length >= 3) { found.push({ nodeId: node, segmentId: seg.id }); break; }
      if (segs.length !== 2) break;
      seg = segs[0].id === seg.id ? segs[1] : segs[0];
      node = seg.a === node ? seg.b : seg.a;
    }
  }
  // 両側に分岐点がある（本管の途中）場合はどちらを消すか曖昧なので対象なし
  return found.length === 1 ? found[0] : null;
}

/** 「枝管ごと削除」で消える区間ID（対象なしなら null） */
export function branchDeletionPreview(net: Network, segId: string): string[] | null {
  const tee = findUpstreamBranchPoint(net, segId);
  return tee ? collectBranch(net, tee.nodeId, tee.segmentId) : null;
}
