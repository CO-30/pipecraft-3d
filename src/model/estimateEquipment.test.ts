/**
 * 器具・ます（メーター・ヘッダー・水栓・マスなど）を見積の金額に入れる。
 * 材料集計表と同じ器具を、既設を除いて数える。単価は現場で入れる（メーカー参考単価なし）。
 */
import { describe, expect, it } from 'vitest';
import { addFloor, emptyBuilding } from './building';
import type { Doc } from './doc';
import { computeEstimate, defaultEstimate, type EstimateSettings } from './estimate';
import { placeFixture } from './fixtures';
import { emptyNetwork } from './network';
import { defaultSupportSettings } from './supports';

function site(s: Partial<EstimateSettings> = {}): Doc {
  const building = addFloor(emptyBuilding()).b;
  let doc: Doc = { building, network: emptyNetwork(), fixtures: {}, estimate: { ...defaultEstimate(), supports: { ...defaultSupportSettings(), enabled: false }, consumables: { enabled: false, tapeRoll: 15, glueCan: 500 }, kisoSleeve: { enabled: false, antiTermite: true }, ...s } };
  const f = building.floors[0].id;
  doc = placeFixture(doc, f, 'toilet', { x: 2000, y: 2000 }).doc;
  doc = placeFixture(doc, f, 'manholeSewage', { x: -2000, y: 1000 }).doc;
  doc = placeFixture(doc, f, 'manholeSewage', { x: -2000, y: 3000 }).doc;
  doc = placeFixture(doc, f, 'manholeSewage', { x: -2000, y: 5000 }, 0, { existing: true }).doc; // 既設は数えない
  doc = placeFixture(doc, f, 'manholeSewage', { x: -4000, y: 5000 }, 0, { shape: 'square', diameter: 350 }).doc;
  return doc;
}
const find = (e: ReturnType<typeof computeEstimate>, name: string) => e.equipment.find((l) => `${l.name} ${l.spec}`.trim() === name);

describe('器具・ます', () => {
  it('器具は種類ごと、マスは種類・形・口径ごとに数える。既設のマスは数えない', () => {
    const e = computeEstimate(site());
    expect(find(e, 'トイレ')).toMatchObject({ count: 1, unit: '台', key: 'fix|toilet' });
    expect(find(e, '汚水マス φ300')).toMatchObject({ count: 2, unit: '個', key: 'fix|manholeSewage|round|300' });
    expect(find(e, '汚水マス □350')).toMatchObject({ count: 1, key: 'fix|manholeSewage|square|350' });
    expect(find(e, '汚水マス φ300')!.note).toContain('既設 1個は除く');
  });

  it('単価が無ければ「単価未登録」。入れた単価は材料費・施工費の行と合計に入る', () => {
    const e0 = computeEstimate(site());
    expect(e0.issues.filter((i) => i.kind === 'noPrice' && i.target.id.startsWith('fix|'))).toHaveLength(3);
    const e = computeEstimate(site({ prices: { 'fix|manholeSewage|round|300': { material: 4500, labor: 6000 } } }));
    expect(e.lines.find((l) => l.section === 'material' && l.priceKey === 'fix|manholeSewage|round|300')).toMatchObject({ name: '汚水マス', spec: 'φ300', quantity: 2, unit: '個', unitPrice: 4500, amount: 9000 });
    expect(e.lines.find((l) => l.section === 'labor' && l.priceKey === 'fix|manholeSewage|round|300')).toMatchObject({ name: '汚水マス 設置', quantity: 2, amount: 12000 });
    expect(e.materialTotal).toBe(9000);
    expect(e.laborTotal).toBe(12000);
    expect(e.issues.some((i) => i.target.id === 'fix|manholeSewage|round|300')).toBe(false);
  });

  it('材料単価 0・施工単価ありの器具（施主支給など）は、材料費に ¥0 の行を出さず取付だけ載せる', () => {
    const e = computeEstimate(site({ prices: { 'fix|toilet': { material: 0, labor: 8000 } } }));
    expect(e.lines.filter((l) => l.priceKey === 'fix|toilet').map((l) => [l.section, l.name, l.amount])).toEqual([['labor', 'トイレ 取付', 8000]]);
  });

  it('「器具・ますを見積に入れる」を外すと数えない（前の見積と同じ）', () => {
    const e = computeEstimate(site({ equipment: { enabled: false } }));
    expect(e.equipment).toEqual([]);
    expect(e.issues.some((i) => i.target.id.startsWith('fix|'))).toBe(false);
  });
});

describe('器具・ます（レビューの指摘）', () => {
  const docWith = (types: Parameters<typeof placeFixture>[2][], s: Partial<EstimateSettings> = {}) => {
    const building = addFloor(emptyBuilding()).b;
    let doc: Doc = { building, network: emptyNetwork(), fixtures: {}, estimate: { ...defaultEstimate(), ...s } };
    types.forEach((t, i) => { doc = placeFixture(doc, building.floors[0].id, t, { x: 1000 * i, y: 3000 }).doc; });
    return doc;
  };

  it('単価の無い器具・ますは見積書の行に出さない（¥0 の行を出さない）。単価未登録として知らせる', () => {
    const e = computeEstimate(docWith(['toilet', 'manholeSewage']));
    expect(e.lines.some((l) => l.priceKey?.startsWith('fix|'))).toBe(false);
    const msgs = e.issues.filter((i) => i.target.id.startsWith('fix|')).map((i) => i.message);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toContain('見積書には載りません');
    // 材料・施工とも 0 を入れたときも載せない
    const e0 = computeEstimate(docWith(['toilet'], { prices: { 'fix|toilet': { material: 0, labor: 0 } } }));
    expect(e0.lines.some((l) => l.priceKey === 'fix|toilet')).toBe(false);
  });

  it('公共マス（自治体の桝への接続点）と電気・空調の器具は数えない', () => {
    const e = computeEstimate(docWith(['publicSewage', 'publicRain', 'panel', 'outlet', 'light', 'aircon', 'waterMeter']));
    expect(e.equipment.map((l) => l.name)).toEqual(['水道メーター']);
  });

  it('階の無い器具は数えない（材料集計表と同じ）。全部が既設の種類は載せない', () => {
    let doc = docWith(['toilet']);
    const id = Object.keys(doc.fixtures)[0];
    doc = { ...doc, fixtures: { [id]: { ...doc.fixtures[id], floorId: 'nofloor' } } };
    expect(computeEstimate(doc).equipment).toEqual([]);
    const ex = docWith(['manholeRain']);
    const mid = Object.keys(ex.fixtures)[0];
    expect(computeEstimate({ ...ex, fixtures: { [mid]: { ...ex.fixtures[mid], params: { ...ex.fixtures[mid].params, existing: true } } } }).equipment).toEqual([]);
  });

  it('同じ種類のマスは口径の小さい順（数で比べる）。仕様の書き方は材料集計表と同じ', async () => {
    const building = addFloor(emptyBuilding()).b;
    const f = building.floors[0].id;
    let doc: Doc = { building, network: emptyNetwork(), fixtures: {}, estimate: defaultEstimate() };
    doc = placeFixture(doc, f, 'manholeSewage', { x: 0, y: 0 }, 0, { diameter: 1000 }).doc;
    doc = placeFixture(doc, f, 'manholeSewage', { x: 2000, y: 0 }, 0, { diameter: 300 }).doc;
    doc = placeFixture(doc, f, 'manholeSewage', { x: 4000, y: 0 }, 0, { diameter: 350, shape: 'square' }).doc;
    const specs = computeEstimate(doc).equipment.map((l) => l.spec);
    expect(specs).toEqual(['φ300', 'φ1000', '□350']);
    const { materialSummary } = await import('./materialSummary');
    const ms = materialSummary(doc, 'status').sections.flatMap((s) => s.items).filter((i) => i.kind === 'manhole').map((i) => i.spec).sort();
    expect([...specs].sort()).toEqual(ms);
  });
});

describe('保存形式（見積の新しい欄）', () => {
  it('器具・ますの設定と見積書の欄（見積番号・有効期限・支払条件・登録番号・印の欄）は保存して読み戻せる。無い古いデータもそのまま読める', async () => {
    const { estimateSchema } = await import('./schema');
    const next = { ...defaultEstimate(), equipment: { enabled: false }, quoteNo: 'Q-2026-012', validity: '発行日から30日', payment: '完了後 月末締め翌月末払い', regNo: 'T1234567890123', seal: true };
    expect(estimateSchema.parse(next)).toMatchObject({ equipment: { enabled: false }, quoteNo: 'Q-2026-012', validity: '発行日から30日', payment: '完了後 月末締め翌月末払い', regNo: 'T1234567890123', seal: true });
    expect(estimateSchema.safeParse(defaultEstimate()).success).toBe(true);
  });
});

describe('参考単価', () => {
  it('器具・ますのキーには金具の参考単価を混ぜない（種類名がサドルなどと重なっても）', async () => {
    const { catalogSupportPrice } = await import('./priceCatalog');
    expect(catalogSupportPrice('fix|saddle|20')).toBeUndefined();
    expect(catalogSupportPrice('sup|saddle|20')).toBe(159);
  });
});
