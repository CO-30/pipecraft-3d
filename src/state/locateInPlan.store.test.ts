/** 「図面で見る」（ストア）: 階・選択・平面図へ寄せる合図を一度に */
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from './store';
import { createBuildingFromDims } from '../model/building';
import { emptyNetwork } from '../model/network';

const s = () => useStore.getState();
const v = (x: number, y: number, z: number) => ({ x, y, z });

describe('locateInPlan', () => {
  beforeEach(() => {
    const b = createBuildingFromDims({ width: 8000, depth: 6000, floors: 2, floorHeight: 2900, wallThickness: 150, slabThickness: 200 });
    s().newDoc({ building: b, network: emptyNetwork(), fixtures: {} }, { id: 'p', name: 'テスト', createdAt: 1 });
    s().setDrawAttrs({ system: 'sewage', diameter: 100 });
    s().drawPolyline([v(1000, 1000, -300), v(3000, 1000, -300)]);
  });

  it('階を切り替え、選ぶ道具で選び、配管の中点へ寄せる合図を出す。押すたびに合図が変わる', () => {
    const seg = Object.values(s().doc.network.segments)[0];
    const f2 = s().doc.building.floors[1].id;
    s().setActiveFloor(f2);
    s().setTool('pipe');
    expect(s().locateInPlan({ floorId: s().doc.building.floors[0].id, selection: { kind: 'segment', id: seg.id } })).toBe(true);
    expect(s().activeFloorId).toBe(s().doc.building.floors[0].id);
    expect(s().tool).toBe('select');
    expect(s().selection).toEqual({ kind: 'segment', id: seg.id });
    const p1 = s().planFocus!;
    expect([p1.x, p1.y]).toEqual([2000, 1000]);
    s().locateInPlan({ selection: { kind: 'segment', id: seg.id } });
    expect(s().planFocus!.seq).toBeGreaterThan(p1.seq);
  });

  it('立面図を開いていたら平面図に戻す', () => {
    useStore.setState({ activeElevationId: 'e1' });
    const seg = Object.values(s().doc.network.segments)[0];
    s().locateInPlan({ selection: { kind: 'segment', id: seg.id } });
    expect(s().activeElevationId).toBeNull();
  });

  it('もう無いものは何も変えない', () => {
    const before = s().planFocus;
    expect(s().locateInPlan({ selection: { kind: 'segment', id: 'gone' } })).toBe(false);
    expect(s().planFocus).toBe(before);
  });

  it('寄せる合図は保存データに入らない', () => {
    const seg = Object.values(s().doc.network.segments)[0];
    s().locateInPlan({ selection: { kind: 'segment', id: seg.id } });
    expect(JSON.stringify(s().doc)).not.toContain('planFocus');
  });
});
