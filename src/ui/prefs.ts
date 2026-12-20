/** 端末ごとの表示設定（工事データには含めない） */
import { create } from 'zustand';

export type LengthUnit = 'mm' | 'm';
const KEY = 'pipecraft3d.lengthUnit';
const GUIDE_KEY = 'pipecraft3d.guideHidden';
const MODE_KEY = 'pipecraft3d.guideMode';
const SKIP_KEY = 'pipecraft3d.connectSkip';
const LEFT_KEY = 'pipecraft3d.connectLeft';
const ISSUER_KEY = 'pipecraft3d.lastIssuer';
/** 前の現場の見積書の発行者・条件（次の現場で「前の現場と同じ」を入れる。端末ごと。宛名・見積番号は覚えない） */
export type IssuerMemo = { issuer?: string; regNo?: string; payment?: string; validity?: string; seal?: boolean };
const readIssuer = (): IssuerMemo | null => {
  try {
    const v = JSON.parse(get(ISSUER_KEY) ?? 'null');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x : undefined);
    const m: IssuerMemo = { issuer: str(v.issuer), regNo: str(v.regNo), payment: str(v.payment), validity: str(v.validity), seal: v.seal === true ? true : undefined };
    return Object.values(m).some((x) => x !== undefined) ? m : null;
  } catch { return null; }
};
/** 手順ガイドの並び: 見積まで（estimate）／申請の書類まで（shinsei） */
export type GuideMode = 'estimate' | 'shinsei';
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 保存できない環境では今回のみ */ } };

/** 「自動でつなぐ」の後にも残った口と、そのとき自動でつないだ配管（元に戻すで消えたら無効。多いときは一部だけ） */
export type ConnectLeft = { ports: string[]; segs: string[] };
/** 工事ごとに覚えるのは新しい方から この件数まで（端末に残り続けないように） */
const MAX_PROJECTS = 50;
const readMap = <T,>(key: string, ok: (v: unknown) => v is T): Record<string, T> => {
  try {
    const v = JSON.parse(get(key) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => ok(x))) as Record<string, T> : {};
  } catch { return {}; }
};
const isKeys = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isLeft = (v: unknown): v is ConnectLeft => !!v && typeof v === 'object' && isKeys((v as ConnectLeft).ports) && isKeys((v as ConnectLeft).segs);
/** 工事 id の値を入れ直して新しい方へ。古い方から MAX_PROJECTS を超えた分を捨てる */
const putRecent = <T,>(map: Record<string, T>, id: string, value: T): Record<string, T> => {
  const { [id]: _old, ...rest } = map;
  const entries = [...Object.entries(rest), [id, value] as [string, T]];
  return Object.fromEntries(entries.slice(-MAX_PROJECTS));
};

export const usePrefs = create<{
  lengthUnit: LengthUnit; setLengthUnit(u: LengthUnit): void; guideHidden: boolean; setGuideHidden(v: boolean): void; guideMode: GuideMode; setGuideMode(m: GuideMode): void;
  /** 申請の手順「自動でつなぐ」で「つながず次へ」を選んだときの残りの口（工事ID → 器具ID:口ID の一覧）。端末ごと */
  connectSkip: Record<string, string[]>;
  setConnectSkip(projectId: string, keys: string[]): void;
  /** 「自動でつなぐ」の後にも残った口（工事ID → 器具ID:口ID の一覧）。端末ごと */
  connectLeft: Record<string, ConnectLeft>;
  setConnectLeft(projectId: string, left: ConnectLeft): void;
  /** 前の現場の見積書の発行者・条件 */
  lastIssuer: IssuerMemo | null;
  /** 入れた欄だけ覚え直す（空にした欄は前の値のまま。印の欄は入れたとおり） */
  rememberIssuer(patch: IssuerMemo): void;
  /** 覚えた発行者・条件を端末から消す（共用の端末など） */
  forgetIssuer(): void;
}>((set, getState) => ({
  lengthUnit: get(KEY) === 'm' ? 'm' : 'mm',
  setLengthUnit: (lengthUnit) => { set({ lengthUnit }); put(KEY, lengthUnit); },
  /** 作業手順ガイドを隠す（慣れた人向け） */
  guideHidden: get(GUIDE_KEY) === '1',
  setGuideHidden: (guideHidden) => { set({ guideHidden }); put(GUIDE_KEY, guideHidden ? '1' : '0'); },
  guideMode: get(MODE_KEY) === 'shinsei' ? 'shinsei' : 'estimate',
  setGuideMode: (guideMode) => { set({ guideMode }); put(MODE_KEY, guideMode); },
  connectSkip: readMap(SKIP_KEY, isKeys),
  setConnectSkip: (projectId, keys) => { const connectSkip = putRecent(getState().connectSkip, projectId, keys); set({ connectSkip }); put(SKIP_KEY, JSON.stringify(connectSkip)); },
  connectLeft: readMap(LEFT_KEY, isLeft),
  setConnectLeft: (projectId, left) => { const connectLeft = putRecent(getState().connectLeft, projectId, left); set({ connectLeft }); put(LEFT_KEY, JSON.stringify(connectLeft)); },
  lastIssuer: readIssuer(),
  rememberIssuer: (patch) => {
    const m: IssuerMemo = { ...(getState().lastIssuer ?? {}) };
    for (const k of ['issuer', 'regNo', 'payment', 'validity'] as const) if (patch[k]?.trim()) m[k] = patch[k];
    if (patch.seal !== undefined) m.seal = patch.seal || undefined;
    if (![m.issuer, m.regNo, m.payment, m.validity].some((x) => x?.trim()) && !m.seal) return;
    set({ lastIssuer: m });
    put(ISSUER_KEY, JSON.stringify(m));
  },
  forgetIssuer: () => {
    set({ lastIssuer: null });
    try { localStorage.removeItem(ISSUER_KEY); } catch { /* 消せない環境では今回のみ */ }
  },
}));
