/** 「図面で見る」で平面図を寄せる位置（純関数。ストアと画面の両方から使う） */
import type { Doc } from './doc';

/** 配管は中点、点はその位置、器具は置いた位置。もう無いものは null */
export function focusPoint(doc: Doc, sel: { kind: 'segment' | 'node' | 'fixture'; id: string }): { x: number; y: number } | null {
  const net = doc.network;
  if (sel.kind === 'segment') {
    const s = net.segments[sel.id];
    const a = s && net.nodes[s.a]?.pos, b = s && net.nodes[s.b]?.pos;
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  }
  if (sel.kind === 'node') {
    const n = net.nodes[sel.id];
    return n ? { x: n.pos.x, y: n.pos.y } : null;
  }
  const f = doc.fixtures[sel.id];
  return f ? { x: f.x, y: f.y } : null;
}
