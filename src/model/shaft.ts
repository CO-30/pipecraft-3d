/**
 * パイプスペース（PS。2026-12-23 大底邸の受理図: 2 階の給水・給湯は 1 階の「PS」を通して上げている）。
 * 床下点検口と同じく図面・3D のメモ（文字が「パイプスペース」）として持つ。画面で動かせ、申請図面には出ない。
 * 図面の取込で 1 階平面図の「PS」の文字から置き、2 階の器具の立て管をそこへ集める（upperRiser.ts）。
 */
import type { Vec2 } from './building';
import type { Doc } from './doc';
import { addPointNotes, pointNotesOn, readPoints } from './hatch';

export const SHAFT_TEXT = 'パイプスペース';
export const isShaftText = (s: string) => /^(PS|P\.S\.?|パイプスペース|パイプシャフト)$/.test(s.normalize('NFKC').replace(/\s+/g, '').toUpperCase());

/** 図面の文字（図面座標 mm）から PS の位置 */
export const readShafts = (texts: { x: number; y: number; s: string }[], area?: { x0: number; x1: number; y0: number; y1: number }): Vec2[] => readPoints(texts, isShaftText, area);
/** PS のメモを置く */
export const addShaftNotes = (doc: Doc, floorId: string, pts: Vec2[]): Doc => addPointNotes(doc, floorId, pts, { text: SHAFT_TEXT, is: isShaftText });
/** その階の PS（メモの文字が PS のもの） */
export const shaftsOn = (doc: Pick<Doc, 'notes'>, floorId: string): Vec2[] => pointNotesOn(doc, floorId, isShaftText);
