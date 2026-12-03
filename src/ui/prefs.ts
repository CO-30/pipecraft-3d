/** 端末ごとの表示設定（工事データには含めない） */
import { create } from 'zustand';

export type LengthUnit = 'mm' | 'm';
const KEY = 'pipecraft3d.lengthUnit';
const GUIDE_KEY = 'pipecraft3d.guideHidden';
const MODE_KEY = 'pipecraft3d.guideMode';
const SKIP_KEY = 'pipecraft3d.connectSkip';
const LEFT_KEY = 'pipecraft3d.connectLeft';
/** 手順ガイドの並び: 見積まで（estimate）／申請の書類まで（shinsei） */
export type GuideMode = 'estimate' | 'shinsei';
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 保存できない環境では今回のみ */ } };

const readKeys = (key: string): Record<string, string[]> => {
  try {
    const v = JSON.parse(get(key) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, xs]) => Array.isArray(xs))) as Record<string, string[]> : {};
  } catch { return {}; }
};

export const usePrefs = create<{
  lengthUnit: LengthUnit; setLengthUnit(u: LengthUnit): void; guideHidden: boolean; setGuideHidden(v: boolean): void; guideMode: GuideMode; setGuideMode(m: GuideMode): void;
  /** 申請の手順「自動でつなぐ」で「このまま次へ」を選んだときの残りの口（工事ID → 器具ID:口ID の一覧）。端末ごと */
  connectSkip: Record<string, string[]>;
  setConnectSkip(projectId: string, keys: string[]): void;
  /** 「自動でつなぐ」の後にも残った口（工事ID → 器具ID:口ID の一覧）。端末ごと */
  connectLeft: Record<string, string[]>;
  setConnectLeft(projectId: string, keys: string[]): void;
}>((set, getState) => ({
  lengthUnit: get(KEY) === 'm' ? 'm' : 'mm',
  setLengthUnit: (lengthUnit) => { set({ lengthUnit }); put(KEY, lengthUnit); },
  /** 作業手順ガイドを隠す（慣れた人向け） */
  guideHidden: get(GUIDE_KEY) === '1',
  setGuideHidden: (guideHidden) => { set({ guideHidden }); put(GUIDE_KEY, guideHidden ? '1' : '0'); },
  guideMode: get(MODE_KEY) === 'shinsei' ? 'shinsei' : 'estimate',
  setGuideMode: (guideMode) => { set({ guideMode }); put(MODE_KEY, guideMode); },
  connectSkip: readKeys(SKIP_KEY),
  setConnectSkip: (projectId, keys) => { const connectSkip = { ...getState().connectSkip, [projectId]: keys }; set({ connectSkip }); put(SKIP_KEY, JSON.stringify(connectSkip)); },
  connectLeft: readKeys(LEFT_KEY),
  setConnectLeft: (projectId, keys) => { const connectLeft = { ...getState().connectLeft, [projectId]: keys }; set({ connectLeft }); put(LEFT_KEY, JSON.stringify(connectLeft)); },
}));
