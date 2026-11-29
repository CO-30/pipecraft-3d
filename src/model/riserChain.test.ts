import { describe, expect, it } from 'vitest';
import { addFloor, createBuildingFromDims } from './building';
import type { Doc } from './doc';
import { placeFixture, portNodes } from './fixtures';
import { addPolyline, emptyNetwork } from './network';
import { droppedEnd, riserTop } from './riserChain';

const house = () => {
  const b = addFloor(createBuildingFromDims({ width: 8000, depth: 6000, floors: 1, floorHeight: 2900, wallThickness: 150, slabThickness: 200 }), { height: 2900 });
  const doc = { building: b.b, network: emptyNetwork(), fixtures: {} } as unknown as Doc;
  const t = placeFixture(doc, b.floorId, 'toilet', { x: 2500, y: 3000 });
  const p = portNodes(t.doc.network, t.fixtureId!).find((n) => n.portId === 'sewage')!;
  return { doc: t.doc, p };
};
const attrs = { system: 'sewage' as const, diameter: 75 };

describe('器具から下ろした立て管の形（まっすぐ・下・横・下）', () => {
  it('下・横・下は立て管。下の端から上へたどると器具の口', () => {
    const { doc, p } = house();
    const r = addPolyline(doc.network, [p.pos, { ...p.pos, z: 2600 }, { x: 3880, y: p.pos.y, z: 2600 }, { x: 3880, y: p.pos.y, z: -300 }], attrs, { startNodeId: p.id });
    const end = r.nodeIds.at(-1)!;
    expect(riserTop(r.net, end)?.port.id).toBe(p.id);
    expect(droppedEnd(r.net, p.id)?.end.id).toBe(end);
  });
  it('横の管に勾配が付いていても（排水）立て管', () => {
    const { doc, p } = house();
    const r = addPolyline(doc.network, [p.pos, { ...p.pos, z: 2600 }, { x: 3880, y: p.pos.y, z: 2570 }, { x: 3880, y: p.pos.y, z: -300 }], attrs, { startNodeId: p.id });
    expect(droppedEnd(r.net, p.id)?.end.id).toBe(r.nodeIds.at(-1));
  });
  it('使う人が描いた別の形（横から始まる・横が 2 本・上へ戻る）は立て管とみなさない', () => {
    const { doc, p } = house();
    const shapes = [
      [p.pos, { ...p.pos, x: p.pos.x + 500 }, { ...p.pos, x: p.pos.x + 500, z: -300 }],
      [p.pos, { ...p.pos, z: 2600 }, { x: 3000, y: p.pos.y, z: 2600 }, { x: 3000, y: p.pos.y + 500, z: 2600 }, { x: 3000, y: p.pos.y + 500, z: -300 }],
      [p.pos, { ...p.pos, z: 2600 }, { x: 3000, y: p.pos.y, z: 2600 }, { x: 3000, y: p.pos.y, z: 3000 }],
    ];
    for (const pts of shapes) {
      const r = addPolyline(doc.network, pts, attrs, { startNodeId: p.id });
      expect(riserTop(r.net, r.nodeIds.at(-1)!)).toBeNull();
      expect(droppedEnd(r.net, p.id)).toBeNull();
    }
  });
});
