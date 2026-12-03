/** 「図面で見る」: 選んだ所へ平面図を寄せる（中央・小さすぎれば拡大） */
import { describe, expect, it } from 'vitest';
import { FOCUS_SCALE, focusView } from './planFocus';
import { focusPoint } from './drainLocate';
import type { Doc } from '../model/doc';

const size = { w: 400, h: 600 };
const screen = (v: { scale: number; ox: number; oy: number }, p: { x: number; y: number }) => ({ x: p.x * v.scale + v.ox, y: -p.y * v.scale + v.oy });

describe('focusView', () => {
  it('選んだ点が画面のまん中に来る', () => {
    const v = focusView({ scale: 0.2, ox: 10, oy: 500 }, size, { x: 3000, y: 2000 });
    const q = screen(v, { x: 3000, y: 2000 });
    expect(q.x).toBeCloseTo(200);
    expect(q.y).toBeCloseTo(300);
  });
  it('小さすぎる表示（建物全体）は 1m が 120px まで拡大する', () => {
    expect(FOCUS_SCALE).toBe(0.12);
    expect(focusView({ scale: 0.03, ox: 0, oy: 0 }, size, { x: 0, y: 0 }).scale).toBe(0.12);
  });
  it('もう大きく見ているなら倍率は変えない（縮小しない）', () => {
    expect(focusView({ scale: 0.5, ox: 0, oy: 0 }, size, { x: 0, y: 0 }).scale).toBe(0.5);
    expect(focusView({ scale: 3, ox: 0, oy: 0 }, size, { x: 0, y: 0 }).scale).toBe(3);
  });
});

const doc = {
  building: { floors: [{ id: 'f1' }] },
  fixtures: { m1: { id: 'm1', floorId: 'f1', type: 'masu', x: 700, y: 800, rotation: 0 } },
  network: {
    nodes: { a: { id: 'a', pos: { x: 0, y: 0, z: 0 } }, b: { id: 'b', pos: { x: 1000, y: 2000, z: -300 } } },
    segments: { s1: { id: 's1', a: 'a', b: 'b', system: 'sewage', diameter: 100 } },
  },
} as unknown as Doc;

describe('focusPoint', () => {
  it('配管は中点・点はその位置・器具は置いた位置', () => {
    expect(focusPoint(doc, { kind: 'segment', id: 's1' })).toEqual({ x: 500, y: 1000 });
    expect(focusPoint(doc, { kind: 'node', id: 'b' })).toEqual({ x: 1000, y: 2000 });
    expect(focusPoint(doc, { kind: 'fixture', id: 'm1' })).toEqual({ x: 700, y: 800 });
  });
  it('もう無いものは null', () => {
    expect(focusPoint(doc, { kind: 'segment', id: 'gone' })).toBeNull();
    expect(focusPoint(doc, { kind: 'fixture', id: 'gone' })).toBeNull();
  });
});
