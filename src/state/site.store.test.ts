import { beforeEach, describe, expect, it } from 'vitest';
import { emptyDoc, useStore } from './store';
import { addWall } from '../model/building';

const s = () => useStore.getState();
const sq = [{ x: -2000, y: -2000 }, { x: 10000, y: -2000 }, { x: 10000, y: 8000 }, { x: -2000, y: 8000 }];
beforeEach(() => s().newDoc(emptyDoc(), { id: 'p', name: '敷地テスト', createdAt: 1 }));

describe('共通ストア: 敷地境界・道路', () => {
  it('境界を入れる・消す（元に戻せる）。入れられない形は理由を返して何もしない', () => {
    expect(s().setSiteBoundary(sq)).toBeNull();
    expect(s().doc.site?.boundary).toHaveLength(4);
    expect(s().doc.site?.boundaryFrom).toBe('hand');
    expect(s().setSiteBoundary(sq.slice(0, 2))).toMatch(/3 つ以上/);
    expect(s().doc.site?.boundary).toHaveLength(4);
    s().undo();
    expect(s().doc.site?.boundary).toBeUndefined();
  });

  it('「建物のまわりに四角で作る」: いちばん下の階の壁から 1m 離した四角。壁が無ければ理由', () => {
    expect(s().siteRectAroundBuilding()).toMatch(/壁/);
    const b = addWall(s().doc.building, s().doc.building.floors[0].id, { x: 0, y: 0 }, { x: 6000, y: 4000 }).b;
    useStore.setState({ doc: { ...s().doc, building: b } });
    expect(s().siteRectAroundBuilding()).toBeNull();
    expect(s().doc.site?.boundary).toEqual([{ x: -1000, y: -1000 }, { x: 7000, y: -1000 }, { x: 7000, y: 5000 }, { x: -1000, y: 5000 }]);
  });

  it('点のドラッグは 1 回の操作で元に戻せ、ねじれる位置ではそれ以上動かない（お知らせ）', () => {
    s().setSiteBoundary(sq);
    s().beginDrag();
    s().dragSiteVertex(2, { x: 11000, y: 8500 });
    s().dragSiteVertex(2, { x: 12000, y: 9000 });
    s().dragSiteVertex(2, { x: -5000, y: 3000 }); // 交わる → 前の位置のまま
    expect(s().doc.site?.boundary?.[2]).toEqual({ x: 12000, y: 9000 });
    expect(s().notice).toMatch(/交わ/);
    s().endDrag();
    s().undo();
    expect(s().doc.site?.boundary?.[2]).toEqual({ x: 10000, y: 8000 });
  });

  it('辺に点を足すと新しい点を選び、点を消すと選択をやめる。道路は辺についてくる', () => {
    s().setSiteBoundary(sq);
    s().setSiteRoad(1, { width: 4000 });
    s().insertSiteVertex(0);
    expect(s().doc.site?.boundary).toHaveLength(5);
    expect(s().selection).toEqual({ kind: 'siteVertex', id: '1' });
    expect(s().doc.site?.roads).toEqual([{ edge: 2, width: 4000 }]);
    s().removeSiteVertex(1);
    expect(s().doc.site?.boundary).toHaveLength(4);
    expect(s().doc.site?.roads).toEqual([{ edge: 1, width: 4000 }]);
    expect(s().selection).toBeNull();
  });

  it('道路の辺・幅員・道路名を直す（道路でなくするとその辺の道路だけ消える）', () => {
    s().setSiteBoundary(sq);
    s().setSiteRoad(2, {});
    s().setSiteRoad(2, { width: 5000, name: '町道292号' });
    s().setSiteRoad(0, { width: 4000 });
    expect(s().doc.site?.roads).toEqual([{ edge: 0, width: 4000 }, { edge: 2, width: 5000, name: '町道292号' }]);
    s().setSiteRoad(0, null);
    expect(s().doc.site?.roads).toEqual([{ edge: 2, width: 5000, name: '町道292号' }]);
  });
});
