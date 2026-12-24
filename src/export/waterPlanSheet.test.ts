import { describe, expect, it } from 'vitest';
import { BUILTIN_PROFILES, STANDARD_PROFILE } from '../model/municipality';
import { renderWaterPlanSheet } from './waterPlanSheet';
import { renderDrainPlanSheet } from './drainPlanSheet';
import type { Doc } from '../model/doc';
import { addFloor, addWall, emptyBuilding } from '../model/building';
import { placeFixture } from '../model/fixtures';
import { addPolyline, emptyNetwork } from '../model/network';
import { findTextOutside, findTextOverlaps, segHitsRect } from './labelLayout';
import { crowdedWater } from './noOverlap.test';
import { headerHouse } from './testWaterHouse';
import type { Op, Sheet } from './sheet';

const meta = { siteName: 'テスト工事', date: new Date(2026, 11, 1) };
const lot = [{ x: -3000, y: -3000 }, { x: 12000, y: -3000 }, { x: 12000, y: 8000 }, { x: -3000, y: 8000 }];

const textsOf = (doc: Doc, p = STANDARD_PROFILE) => renderWaterPlanSheet(doc, p, meta)!.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);

describe('給水平面図（実物の書き方: 南部水道企業団で受理された給水平面図）', () => {
  it('給水・給湯の配管が無ければ作らない', () => {
    const doc: Doc = { building: addFloor(emptyBuilding(), { height: 3000 }).b, network: emptyNetwork(), fixtures: {}, site: { designGL: 0 } };
    expect(renderWaterPlanSheet(doc, STANDARD_PROFILE, meta)).toBeUndefined();
  });

  it('管に「HI20×長さ」。PB は長い管なら管に沿って「PB13×長さ」、短い管や混んだ所は「PB13」「長さ」の 2 段。ヘッダーは出口の数（給水ヘッダー3P）と量水器の口径を箱に書く', () => {
    const ts = textsOf(headerHouse());
    expect(ts.some((s) => /^HI20×\d+\.\d$/.test(s))).toBe(true);
    expect(ts.some((s) => /^PB13(×\d+\.\d)?$/.test(s))).toBe(true);
    // 2 段で書いたときは、長さも必ず書く
    expect(ts.filter((s) => /^\d+\.\d$/.test(s)).length).toBeGreaterThanOrEqual(ts.filter((s) => s === 'PB13').length);
    expect(ts).toContain('給水ヘッダー3P');
    expect(ts).toContain('給湯ヘッダー1P');
    expect(ts.some((s) => /^量水器\d+mm$/.test(s))).toBe(true);
    expect(ts).toContain('給水平面図');
  });

  it('縦の長い管の文字は、管と平行に（下から上へ読む向き）書く（受理された実物の HI20×3.2）', () => {
    const f = addFloor(emptyBuilding(), { height: 3000 });
    const net = addPolyline(emptyNetwork(), [{ x: 0, y: 0, z: -300 }, { x: 0, y: 9000, z: -300 }], { system: 'water', diameter: 20 }).net;
    const sheet = renderWaterPlanSheet({ building: f.b, network: net, fixtures: {}, site: { designGL: 0 } }, STANDARD_PROFILE, meta)!;
    const t = sheet.ops.find((o) => o.t === 'text' && /×9\.0$/.test(o.s)) as { rotate?: number };
    expect(Math.abs(t.rotate ?? 0)).toBe(90);
  });

  it('給湯は一点鎖線（白黒でも給水と見分けられる）。凡例に給水・給湯と「※単位はmm 管長はm」', () => {
    const doc = headerHouse();
    const sheet = renderWaterPlanSheet(doc, STANDARD_PROFILE, meta)!;
    const red = STANDARD_PROFILE.colors.newWork;
    const lines = sheet.ops.filter((o) => o.t === 'line' && o.color === red) as { x1: number; y1: number; x2: number; y2: number }[];
    // 一点鎖線は 0.3mm の点を並べる
    expect(lines.filter((l) => Math.abs(Math.hypot(l.x2 - l.x1, l.y2 - l.y1) - 0.3) < 0.01).length).toBeGreaterThan(5);
    const ts = sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    expect(ts).toEqual(expect.arrayContaining(['凡例', '給水', '給湯']));
    expect(ts.some((s) => s.includes('管長はm'))).toBe(true);
  });

  it('敷地境界・道路・GL を排水平面図と同じ書き方で描く', () => {
    const doc = headerHouse();
    const d: Doc = { ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000, name: '町道292号' }] } };
    const ts = textsOf(d);
    expect(ts).toContain('道路境界線 15.000');
    expect(ts).toContain('道路幅員 5,000');
    expect(ts).toContain('町道292号');
    expect(ts).toContain('道路中心線');
    expect(ts).toContain('GL±0');
    expect(ts).toContain('GL−900');
    expect(textsOf(doc).some((s) => /境界線/.test(s))).toBe(false);
  });

  it('全自治体で文字が重ならず、用紙からはみ出さない', () => {
    for (const profile of BUILTIN_PROFILES) {
      for (const base of [headerHouse(), crowdedWater().doc]) {
        for (const doc of [base, { ...base, site: { ...base.site, boundary: lot, roads: [{ edge: 0, width: 5000, name: '町道292号' }] } }]) {
          const sheet = renderWaterPlanSheet(doc, profile, meta)!;
          expect(findTextOverlaps(sheet), profile.name).toEqual([]);
          expect(findTextOutside(sheet).filter((s) => !s.startsWith('本図は')), profile.name).toEqual([]);
        }
      }
    }
  });

  it('排水平面図の敷地の描き方は変わらない（共通化の確認）', () => {
    const doc = headerHouse();
    expect(renderDrainPlanSheet(doc, STANDARD_PROFILE, meta)).toBeUndefined();
  });

  it('階をまたぐ縦管の長さは 1 回だけ数える（下の階の管にだけ足す）。上の階には点だけ描く', () => {
    let b = addFloor(emptyBuilding(), { height: 3000 }).b;
    b = addFloor(b, { height: 2800 }).b;
    const z2 = b.floors[1].elevation + 500;
    // 1 階を 2m → 2 階まで立ち上げ → 2 階を 2m
    const pts = [{ x: 0, y: 0, z: 200 }, { x: 2000, y: 0, z: 200 }, { x: 2000, y: 0, z: z2 }, { x: 4000, y: 0, z: z2 }];
    const doc: Doc = { building: b, network: addPolyline(emptyNetwork(), pts, { system: 'water', diameter: 20, material: 'HI' }).net, fixtures: {}, site: { designGL: 0 } };
    const ts = renderWaterPlanSheet(doc, STANDARD_PROFILE, meta)!.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s).filter((s) => s.startsWith('HI20×'));
    const rise = (z2 - 200) / 1000;
    expect(ts.sort()).toEqual([`HI20×${(2 + rise).toFixed(1)}`, 'HI20×2.0'].sort());
  });

  it('階が無い工事でも、地中の管を落とさない', () => {
    const doc: Doc = { building: emptyBuilding(), network: addPolyline(emptyNetwork(), [{ x: 0, y: 0, z: -600 }, { x: 5000, y: 0, z: -600 }], { system: 'water', diameter: 20, material: 'HI' }).net, fixtures: {}, site: { designGL: 0 } };
    expect(textsOf(doc)).toContain('HI20×5.0');
  });
});

describe('給水の取出し（配水管・サドル分水栓・引込・メーター注記枠）: 実物3邸の書き方', () => {
  const uruma = BUILTIN_PROFILES.find((p) => p.id === 'uruma')!;
  const yaese = BUILTIN_PROFILES.find((p) => p.id === 'yaese')!;
  const withRoad = (doc = headerHouse()): Doc => ({ ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000 }] } });

  it('配水管の線（黒）と「市配水管」「HIVPφ50」、サドル分水栓、引込「HI20×3.3」を描く', () => {
    const sheet = renderWaterPlanSheet(withRoad(), STANDARD_PROFILE, meta)!;
    const ts = sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    expect(ts).toContain('市配水管');
    expect(ts).toContain('HIVPφ50');
    expect(ts).toContain('サドル分水栓');
    expect(ts).toContain('HIVP50×20');
    expect(ts).toContain('HI20×3.25'); // 引込 3250mm。長さは m 小数2桁（末尾の0は1桁）
  });

  it('引込の長さは m 小数2桁・末尾0は1桁（3.25）。管種の手直し（DIP75・SUS）が文字に出る', () => {
    const doc = withRoad();
    const d: Doc = { ...doc, site: { ...doc.site, waterIntake: { main: { material: 'DIP', diameter: 75 }, service: { material: 'SUS' } } } };
    const ts = renderWaterPlanSheet(d, STANDARD_PROFILE, meta)!.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    expect(ts).toContain('DIPφ75');
    expect(ts).toContain('DIP75×20');
    expect(ts).toContain('SUS20×3.25');
  });

  it('八重瀬町は線の脇に「配水管」、凡例に「町配水管」', () => {
    const ts = renderWaterPlanSheet(withRoad(), yaese, meta)!.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    expect(ts).toContain('配水管');
    expect(ts.filter((s) => s === '町配水管')).toHaveLength(1);
    expect(ts).not.toContain('市配水管');
  });

  it('うるま市はメーター部材の注記枠（4行・実物の文言）。「量水器20mm」の単独行は出さない', () => {
    const ts = renderWaterPlanSheet(withRoad(), uruma, meta)!.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    for (const line of ['G型伸縮止水栓20mm', '量水器20mm(壁埋込型)', '逆止弁付ｼﾓｸ20mm', 'ｸﾞﾛｰﾌﾞﾊﾞﾙﾌﾞ20mm']) expect(ts).toContain(line);
    expect(ts.some((s) => /^量水器\d+mm$/.test(s))).toBe(false);
  });

  it('描けない工事（幅員なし・量水器なし・境界なし）では取出しを一切描かない', () => {
    const noWidth: Doc = (() => { const doc = headerHouse(); return { ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0 }] } }; })();
    for (const doc of [headerHouse(), noWidth]) {
      const ts = textsOf(doc);
      expect(ts).not.toContain('サドル分水栓');
      expect(ts.some((s) => s.includes('配水管'))).toBe(false);
    }
  });

  it('竣工図（lengthOf・題名変更）でも取出しを描ける', () => {
    const sheet = renderWaterPlanSheet(withRoad(), uruma, { ...meta, lengthOf: () => 1234, title: '給水平面図（竣工）' })!;
    const ts = sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    expect(ts).toContain('サドル分水栓');
    expect(ts).toContain('給水平面図（竣工）');
  });

  it('取出しがあっても全自治体で文字が重ならない', () => {
    for (const profile of BUILTIN_PROFILES) {
      const sheet = renderWaterPlanSheet(withRoad(), profile, meta)!;
      expect(findTextOverlaps(sheet), profile.name).toEqual([]);
      expect(findTextOutside(sheet).filter((s) => !s.startsWith('本図は')), profile.name).toEqual([]);
    }
  });
});

describe('独立レビューの指摘の修正', () => {
  const uruma2 = BUILTIN_PROFILES.find((p) => p.id === 'uruma')!;
  it('方位記号がメーター注記枠に重ならない（ヘッダーの無い工事・北の向きあり）', () => {
    const { doc } = crowdedWater(); // ヘッダー無し → 上の枠の行は「量水器」だけ → 注記枠で置き換わり notes が空になる形
    const d: Doc = { ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000 }], north: 15 } };
    const sheet = renderWaterPlanSheet(d, uruma2, meta)!;
    const rects = sheet.ops.filter((o) => o.t === 'rect' && (o as { h: number }).h === 5.2) as { x: number; y: number; w: number; h: number }[];
    expect(rects.length).toBeGreaterThanOrEqual(4); // 注記枠 4 行
    const circles = sheet.ops.filter((o) => o.t === 'circle' && (o as { r: number }).r > 3) as { cx: number; cy: number; r: number }[];
    expect(circles.length).toBe(1); // 方位記号の丸
    const n = circles[0];
    for (const r of rects) {
      const overlap = n.cx + 9 > r.x && n.cx - 9 < r.x + r.w && n.cy + 9 > r.y && n.cy - 9 < r.y + r.h;
      expect(overlap, `方位記号(${n.cx},${n.cy})が枠(${r.x},${r.y},${r.w})に重なる`).toBe(false);
    }
  });
});

describe('分水栓の位置出し（実物3邸: うるま市=境界からの寸法・糸満市=汚水枡からの三斜）', () => {
  const uruma3 = BUILTIN_PROFILES.find((p) => p.id === 'uruma')!;
  const itoman = BUILTIN_PROFILES.find((p) => p.id === 'itoman')!;
  const haebaru = BUILTIN_PROFILES.find((p) => p.id === 'haebaru')!;
  const withRoad2 = (doc = headerHouse()): Doc => ({ ...doc, site: { ...doc.site, boundary: lot, roads: [{ edge: 0, width: 5000 }] } });
  /** 三斜用: 汚水枡 2 つ（分水栓 (-1500,-4250) から 3000・4000mm） */
  const withManholes = (doc: Doc): Doc => {
    let d = doc;
    for (const pos of [{ x: 1500, y: -4250 }, { x: -1500, y: -250 }]) {
      const r = placeFixture(d, d.building.floors[0].id, 'manholeSewage', pos);
      d = r.doc;
    }
    return d;
  };

  it('うるま市: 境界からの寸法（mm カンマ区切り）を 2 つ描く', () => {
    const ts = textsOf(withRoad2(), uruma3);
    expect(ts).toContain('1,500'); // 道路境界の端点 → 垂線の足
    expect(ts).toContain('1,250'); // 足 → 分水栓（幅員 5000 の 1/4）
  });
  it('糸満市: 汚水枡からの三斜距離（m）と枡の「汚」を描く', () => {
    const ts = textsOf(withManholes(withRoad2()), itoman);
    expect(ts).toContain('3.0m');
    expect(ts).toContain('4.0m');
    expect(ts.filter((s) => s === '汚')).toHaveLength(2);
  });
  it('糸満市: 汚水枡が 2 つ未満なら境界からの寸法に切り替える', () => {
    const ts = textsOf(withRoad2(), itoman);
    expect(ts).toContain('1,500');
    expect(ts).toContain('1,250');
  });
  it('tapLocate の無い自治体（南風原町）には描かない', () => {
    const ts = textsOf(withManholes(withRoad2()), haebaru);
    expect(ts).not.toContain('1,500');
    expect(ts.some((s) => /^\d+(\.\d+)?m$/.test(s))).toBe(false);
    expect(ts).not.toContain('汚');
  });
  it('位置出しがあっても文字が重ならない（うるま・糸満。枡が近接・分水栓を端まで動かしても）', () => {
    const crowded = (() => {
      let d = withManholes(withRoad2());
      const r = placeFixture(d, d.building.floors[0].id, 'manholeSewage', { x: 1800, y: -4100 }); // 既存の枡のすぐ横
      d = r.doc;
      return { ...d, site: { ...d.site, waterIntake: { tapOffset: -999999 } } } as Doc;
    })();
    for (const p of [uruma3, itoman]) {
      for (const doc of [withManholes(withRoad2()), crowded]) {
        const s2 = renderWaterPlanSheet(doc, p, meta)!;
        expect(findTextOverlaps(s2), p.name).toEqual([]);
        expect(findTextOutside(s2).filter((s) => !s.startsWith('本図は')), p.name).toEqual([]);
      }
      const sheet = renderWaterPlanSheet(withManholes(withRoad2()), p, meta)!;
      expect(findTextOverlaps(sheet), p.name).toEqual([]);
      expect(findTextOutside(sheet).filter((s) => !s.startsWith('本図は')), p.name).toEqual([]);
    }
  });
});

describe('他の階への立て管の旗記号（実物: 赤い三角＋「2階／PB13」）', () => {
  /** 1 階の床下から 2 階へ立ち上げ、2 階を 2m */
  const twoStory = (): Doc => {
    let b = addFloor(emptyBuilding(), { height: 3000 }).b;
    b = addFloor(b, { height: 2800 }).b;
    const z2 = b.floors[1].elevation + 500;
    const pts = [{ x: 0, y: 0, z: -300 }, { x: 2000, y: 0, z: -300 }, { x: 2000, y: 0, z: z2 }, { x: 4000, y: 0, z: z2 }];
    return { building: b, network: addPolyline(emptyNetwork(), pts, { system: 'water', diameter: 13, material: 'PB' }).net, fixtures: {}, site: { designGL: 0 } };
  };
  /** 赤い塗りの三角（旗） */
  const flags = (sheet: Sheet) => sheet.ops.filter((o): o is Extract<Op, { t: 'poly' }> => o.t === 'poly' && !!o.fill && o.fill !== '#ffffff' && o.pts.length === 3 && !!o.close);
  it('下の階に「2階」、上の階に「1階」と管種口径を書き、旗を両方の平面に描く。凡例に旗の行', () => {
    const sheet = renderWaterPlanSheet(twoStory(), STANDARD_PROFILE, meta)!;
    const ts = sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    // 平面の下の階の名前（各 1）に加えて、旗の文字（各 1）
    expect(ts.filter((s) => s === '2階')).toHaveLength(2);
    expect(ts.filter((s) => s === '1階')).toHaveLength(2);
    expect(ts).toContain('他の階への立て管');
    // 平面 2 つ＋凡例の見本 1 つ
    expect(flags(sheet)).toHaveLength(3);
  });
  it('3 階建て: 間の階（2 階）の平面に別の給水があっても、旗はその平面の範囲の中', () => {
    let b = addFloor(emptyBuilding(), { height: 3000 }).b;
    b = addFloor(b, { height: 3000 }).b;
    b = addFloor(b, { height: 3000 }).b;
    const [, f2, f3] = b.floors;
    // 1 階床下 → 3 階へ（x=8000）。2 階には離れた所（x=0〜1000）に別の給水
    let net = addPolyline(emptyNetwork(), [{ x: 8000, y: 0, z: -300 }, { x: 8000, y: 0, z: f3.elevation + 500 }, { x: 9000, y: 0, z: f3.elevation + 500 }], { system: 'water', diameter: 13, material: 'PB' }).net;
    net = addPolyline(net, [{ x: 0, y: 0, z: f2.elevation + 500 }, { x: 1000, y: 0, z: f2.elevation + 500 }], { system: 'water', diameter: 13, material: 'PB' }).net;
    const doc: Doc = { building: b, network: net, fixtures: {}, site: { designGL: 0 } };
    const sheet = renderWaterPlanSheet(doc, STANDARD_PROFILE, { ...meta, inside: 'walls' })!;
    const fs = flags(sheet).slice(0, -1); // 最後は凡例の見本
    expect(fs).toHaveLength(3); // 1・2・3 階
    // 旗は自分の平面の範囲の中。平面は 1 階を上に縦に並び（受理図: 2 階は 1 階のすぐ下・間 12mm）、範囲は管・旗のまわり 1200mm。
    // 各階の左右はそろえるので旗は同じ横位置、縦は 1200/縮尺×2＋12mm 以上離れる
    const scale = Number(sheet.ops.find((o): o is Extract<Op, { t: 'text' }> => o.t === 'text' && o.s.startsWith('S=1/'))!.s.slice(4));
    const [p1, p2, p3] = fs.map((f) => f.pts[0]);
    const m = 1200 / scale;
    expect(Math.abs(p1[0] - p2[0])).toBeLessThan(0.01);
    expect(Math.abs(p2[0] - p3[0])).toBeLessThan(0.01);
    expect(p2[1]).toBeGreaterThanOrEqual(p1[1] + m + 12 + m - 0.01);
    expect(p3[1]).toBeGreaterThanOrEqual(p2[1] + m + 12 + m - 0.01);
    expect(findTextOverlaps(sheet)).toEqual([]);
  });
  /** 2 階の床下（1 階の天井裏）を横に引き、PS から 1 階の床下へ下ろす 2 本（まとめてつなぐの形。点の所属階は 2 階） */
  const viaShaft = (): Doc => {
    const d = twoStory(), b = d.building, [, f2] = b.floors;
    let net = emptyNetwork();
    for (const y of [0, 120]) {
      const r = addPolyline(net, [{ x: 4000, y, z: f2.elevation + 500 }, { x: 4000, y, z: f2.elevation - 300 }, { x: 1000, y, z: f2.elevation - 300 }, { x: 1000, y, z: -300 }, { x: -2000, y, z: -300 }], { system: 'water', diameter: 13, material: 'PB' });
      net = r.net;
      for (const id of r.nodeIds.slice(0, 3)) net = { ...net, nodes: { ...net.nodes, [id]: { ...net.nodes[id], floorId: f2.id } } };
    }
    return { ...d, network: net };
  };
  it('2 階の床下を横に引く管は 2 階の平面に描き、旗は PS（1 階から上がる所）だけに立てる', () => {
    const sheet = renderWaterPlanSheet(viaShaft(), STANDARD_PROFILE, meta)!;
    const fs = flags(sheet).slice(0, -1);
    // PS の 2 本はひとまとまりなので、旗は各階に 1 つ
    expect(fs).toHaveLength(2);
    const [f1, f2] = fs.map((f) => f.pts[0]);
    // 2 階の平面（下）で、PS の旗から右へ 3m の線がある
    const scale = Number(sheet.ops.find((o): o is Extract<Op, { t: 'text' }> => o.t === 'text' && o.s.startsWith('S=1/'))!.s.slice(4));
    const run = sheet.ops.filter((o): o is Extract<Op, { t: 'line' }> => o.t === 'line' && Math.abs(Math.abs(o.x2 - o.x1) - 3000 / scale) < 0.01 && Math.abs(o.y1 - o.y2) < 0.01);
    expect(run.filter((o) => Math.abs(o.y1 - f2[1]) < 5)).toHaveLength(2);
    // 1 階の平面の 3m の線は床下の 2 本だけ（左へ）
    expect(run.filter((o) => Math.abs(o.y1 - f1[1]) < 5).every((o) => Math.max(o.x1, o.x2) <= f1[0] + 0.01)).toBe(true);
    const ts = sheet.ops.filter((o) => o.t === 'text').map((o) => (o as { s: string }).s);
    expect(ts.filter((s) => s === '2階')).toHaveLength(2);
    expect(findTextOverlaps(sheet)).toEqual([]);
  });
  it('建物の中を空白（選べる）: 2 階は 1 階のすぐ下。外壁だけ描き、間仕切り・器具の外形は描かない（器具の名前は書く）', () => {
    let b = addFloor(emptyBuilding(), { height: 3000 }).b;
    b = addFloor(b, { height: 2800 }).b;
    const [f1, f2] = b.floors;
    for (const f of [f1, f2]) {
      const pts = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
      for (let k = 0; k < 4; k++) b = addWall(b, f.id, pts[k], pts[(k + 1) % 4], { kind: 'exterior' }).b;
      b = addWall(b, f.id, { x: 4000, y: 0 }, { x: 4000, y: 6000 }, { kind: 'interior' }).b;
    }
    let doc: Doc = { building: b, network: emptyNetwork(), fixtures: {}, site: { designGL: 0 } };
    doc = placeFixture(doc, f2.id, 'washbasin', { x: 2000, y: 3000 }).doc;
    const z2 = f2.elevation + 500;
    doc = { ...doc, network: addPolyline(emptyNetwork(), [{ x: 1000, y: 1000, z: -300 }, { x: 2000, y: 1000, z: -300 }, { x: 2000, y: 1000, z: z2 }, { x: 2000, y: 3000, z: z2 }], { system: 'water', diameter: 13, material: 'PB' }).net };
    const blank = renderWaterPlanSheet(doc, STANDARD_PROFILE, { ...meta, inside: 'blank' })!;
    const walls = renderWaterPlanSheet(doc, STANDARD_PROFILE, meta)!; // 既定は壁・器具も描く（受理図どおり）
    const names = (sh: Sheet) => sh.ops.filter((o): o is Extract<Op, { t: 'text' }> => o.t === 'text' && /^[12]階$/.test(o.s));
    const wallLines = (sh: Sheet) => sh.ops.filter((o) => o.t === 'line' && (o as { color?: string }).color === '#6b7280');
    // 階の名前（図の下）: 空白は 2 階が 1 階より下（旗の「2階」も 1 階の図の中なので、いちばん下の「2階」で比べる）
    const y = (sh: Sheet, s: string) => names(sh).filter((t) => t.s === s).map((t) => t.y);
    expect(Math.max(...y(blank, '2階'))).toBeGreaterThan(Math.max(...y(blank, '1階')) + 20);
    // 縦に並べたとき、1 階から 2 階への立て管の旗は 1 階・2 階で同じ横位置（各階の左右の範囲をそろえる）
    const fl = flags(blank).slice(0, -1).map((f) => f.pts[0][0]);
    expect(fl).toHaveLength(2);
    expect(Math.abs(fl[0] - fl[1])).toBeLessThan(0.01);
    // 外壁だけ（間仕切りは描かない）。壁ありは間仕切りも
    const ext = Object.values(doc.building.walls).filter((w) => w.kind === 'exterior').length;
    expect(wallLines(blank)).toHaveLength(ext);
    expect(wallLines(walls)).toHaveLength(Object.keys(doc.building.walls).length);
    // 器具の外形（灰の線の多角形）は描かないが、名前は書く
    const fixPolys = (sh: Sheet) => sh.ops.filter((o) => o.t === 'poly' && (o as { color?: string }).color === '#9ca3af');
    expect(fixPolys(blank)).toHaveLength(0);
    expect(fixPolys(walls).length).toBeGreaterThan(0);
    expect(blank.ops.some((o) => o.t === 'text' && o.s === '洗面器')).toBe(true); // 図面の呼び方（受理図: 洗面器）
    expect(findTextOverlaps(blank)).toEqual([]);
    expect(findTextOutside(blank).filter((s) => !s.startsWith('本図は'))).toEqual([]);
  });
  it('1 階建て・同じ階の中の立ち上がりには旗を描かない', () => {
    expect(flags(renderWaterPlanSheet(headerHouse(), STANDARD_PROFILE, meta)!)).toHaveLength(0);
    expect(textsOf(headerHouse())).not.toContain('他の階への立て管');
  });
  it('旗があっても全自治体で文字が重ならない・はみ出さない', () => {
    for (const p of BUILTIN_PROFILES) {
      const sheet = renderWaterPlanSheet(twoStory(), p, meta)!;
      expect(findTextOverlaps(sheet), p.name).toEqual([]);
      expect(findTextOutside(sheet).filter((s) => !s.startsWith('本図は')), p.name).toEqual([]);
    }
  });
});

describe('南部水道企業団の取出しの書き方（受理された給水平面図で丸の付いた 5 か所）', () => {
  const yaese = BUILTIN_PROFILES.find((p) => p.id === 'yaese')!;
  const uruma = BUILTIN_PROFILES.find((p) => p.id === 'uruma')!;
  const road = (site: Partial<NonNullable<Doc['site']>> = {}, doc = headerHouse()): Doc => ({ ...doc, site: { ...doc.site, municipalityProfileId: 'yaese', boundary: lot, roads: [{ edge: 0, width: 6000 }], ...site } });
  type T = Extract<Op, { t: 'text' }>;
  const texts = (sh: Sheet) => sh.ops.filter((o): o is T => o.t === 'text');
  const find = (sh: Sheet, s: string) => texts(sh).find((t) => t.s === s)!;
  const polys = (sh: Sheet) => sh.ops.filter((o): o is Extract<Op, { t: 'poly' }> => o.t === 'poly');
  /** 量水器の箱（細長い白塗りの四角） */
  const boxes = (sh: Sheet) => polys(sh).filter((o) => o.fill === '#ffffff' && o.close && o.pts.length === 4);

  it('配水管「HIVPφ75」、分水栓「サドル分水栓／75×20」、引込「PE20／3.5」を書く', () => {
    const sh = renderWaterPlanSheet(road(), yaese, meta)!;
    const ts = texts(sh).map((t) => t.s);
    for (const s of ['配水管', 'HIVPφ75', 'サドル分水栓', '75×20', 'PE20', '3.5']) expect(ts).toContain(s);
    expect(ts).not.toContain('HIVP75×20');
    // 引込は 2 段（PE20 のすぐ下に長さ）
    const a = find(sh, 'PE20'), b = find(sh, '3.5');
    expect(b.y - a.y).toBeGreaterThan(0);
    expect(b.y - a.y).toBeLessThan(4);
  });

  it('「サドル分水栓」と「75×20」の間に引出しの横線を引く', () => {
    const sh = renderWaterPlanSheet(road(), yaese, meta)!;
    const a = find(sh, 'サドル分水栓'), b = find(sh, '75×20');
    const under = sh.ops.filter((o): o is Extract<Op, { t: 'line' }> => o.t === 'line' && Math.abs(o.y1 - o.y2) < 1e-6 && o.y1 > a.y && o.y1 < b.y && Math.min(o.x1, o.x2) <= a.x + 0.5 && Math.max(o.x1, o.x2) >= a.x + 5);
    expect(under.length).toBeGreaterThan(0);
  });

  it('量水器は「止水栓・量水器・逆止弁」の記号を並べた箱にし、灰色の「量水器」の名前は書かない', () => {
    const sh = renderWaterPlanSheet(road(), yaese, meta)!;
    expect(boxes(sh)).toHaveLength(1);
    expect(texts(sh).map((t) => t.s)).not.toContain('量水器');
    // 箱は引込に沿って細長い
    const pts = boxes(sh)[0].pts;
    const w = Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])), h = Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
    expect(h).toBeGreaterThan(w * 2);
    // 引出線が記号の上を通らないよう、箱はどの線よりも後に描く
    const at = sh.ops.indexOf(boxes(sh)[0]);
    const xs = boxes(sh)[0].pts.map((p) => p[0]), ys = boxes(sh)[0].pts.map((p) => p[1]);
    const rect = { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
    expect(sh.ops.slice(at).some((o) => o.t === 'line' && segHitsRect(o, rect))).toBe(false);
    // ほかの自治体は今までどおり名前で書く
    const u = renderWaterPlanSheet(road(), uruma, meta)!;
    expect(boxes(u)).toHaveLength(0);
    expect(texts(u).map((t) => t.s)).toContain('量水器');
  });

  it('メーター部材の表は 4 行', () => {
    const ts = texts(renderWaterPlanSheet(road(), yaese, meta)!).map((t) => t.s);
    for (const s of ['逆止弁付シモク20', '量水器20㎜', '伸縮止水栓20㎜', '壁埋込']) expect(ts).toContain(s);
  });

  it('量水器が道路に近くて箱が入らないときは、今までどおり名前で書く', () => {
    const doc = road({ waterIntake: { mainOffset: 100 }, boundary: lot.map((p) => (p.y < 0 ? { ...p, y: -1100 } : p)) });
    const sh = renderWaterPlanSheet(doc, yaese, meta)!;
    expect(boxes(sh)).toHaveLength(0);
    expect(texts(sh).map((t) => t.s)).toContain('量水器');
  });

  it('分水栓が道路の端にあっても配水管の線は両側に延び、文字は重ならない', () => {
    for (const waterIntake of [undefined, { tapOffset: -999999 }, { tapOffset: 999999 }, { mainOffset: 1000 }]) {
      for (const base of [headerHouse(), crowdedWater().doc]) {
        const sh = renderWaterPlanSheet(road({ waterIntake }, base), yaese, meta)!;
        expect(findTextOverlaps(sh)).toEqual([]);
        expect(findTextOutside(sh).filter((s) => !s.startsWith('本図は'))).toEqual([]);
      }
    }
  });
});
