import { describe, expect, it } from 'vitest';
import { blankPrintedFields, COMMON_REQUIRED, formRequiredReasons, requiredDocsOf } from './required';
import { FORM_SETS } from './formSets';
import type { Doc } from '../model/doc';
import { addFloor, emptyBuilding } from '../model/building';
import { emptyNetwork } from '../model/network';
import { withDefaults } from './types';

const ok = FORM_SETS['okinawa-city'];
const hae = FORM_SETS.haebaru;
const doc: Doc = { building: addFloor(emptyBuilding(), { height: 3000 }).b, network: emptyNetwork(), fixtures: {}, site: {} };
const full = (set: typeof ok, over: Record<string, string> = {}) => ({ ...withDefaults(set, doc, { name: 'x' }), applicantName: '太郎', applicantAddress: '住所', ownerName: '太郎', ownerAddress: '住所', people: '4', workFrom: '2026-12-01', workTo: '2026-12-20', tempUntil: '2027-03-31', diameter: '20', drainTo: '公共下水道', ...over });
const j = (a: string[]) => a.join('|');

describe('様式ごとの必須項目（空欄のまま印刷される欄）', () => {
  it('既定値と人員・工事予定期間が入った普通の新築は、どの書類も理由なし', () => {
    expect(formRequiredReasons('water', ok, full(ok))).toEqual([]);
    expect(formRequiredReasons('sewer', ok, full(ok))).toEqual([]);
    expect(formRequiredReasons('nanbu', hae, full(hae))).toEqual([]);
    expect(formRequiredReasons('sewer', hae, full(hae))).toEqual([]);
  });

  it('下水道: 工事予定期間・人員が空なら「空欄のまま印刷されます」と出す（既定値だけの状態）', () => {
    const r = formRequiredReasons('sewer', hae, { ...full(hae), people: '', workFrom: '', workTo: ' ' });
    expect(j(r)).toContain('工事予定期間');
    expect(j(r)).toContain('人員');
    expect(j(r)).toContain('空欄のまま印刷されます');
  });

  it('下水道: 選ぶ欄（接続先・工事の種別・使用水の種別・建物の用途）が空なら出す', () => {
    const r = formRequiredReasons('sewer', ok, { ...full(ok), sewerConnection: '', sewerWorkKind: '', waterSource: '', sewerBuildingUse: '' });
    for (const s of ['接続先', '工事の種別', '使用水の種別', '建物の用途']) expect(j(r)).toContain(s);
  });

  it('義務者: 空でも申込者（南風原町は所有者）が印刷されるので、ここでは出さない（申込者の未入力は共通の理由で出る）', () => {
    expect(j(formRequiredReasons('sewer', ok, { ...full(ok), obligorName: '', obligorAddress: '', applicantName: '' }))).not.toContain('義務者');
    expect(j(formRequiredReasons('sewer', hae, { ...full(hae), obligorName: '', ownerName: '', ownerAddress: '' }))).not.toContain('義務者');
  });

  it('条件つき: 「その他」の内容・使途・除害施設の内容', () => {
    const r = formRequiredReasons('sewer', ok, { ...full(ok), waterSource: 'その他', waterSourceOther: '', sewerBuildingUse: '会社', sewerBuildingUseNote: '', pretreatment: '有り', pretreatmentNote: '' });
    expect(j(r)).toContain('使用水の種別「その他」の内容');
    expect(j(r)).toContain('使途');
    expect(j(r)).toContain('除害施設の内容');
    expect(formRequiredReasons('sewer', ok, { ...full(ok), waterSource: 'その他', waterSourceOther: '雨水再利用', sewerBuildingUse: 'アパート', apartmentHouseholds: '6', apartmentPeople: '12', pretreatment: '無し' })).toEqual([]);
    // アパートの欄が空でも、一般の世帯数・人員が印刷される（印刷と同じ補い方）
    expect(formRequiredReasons('sewer', ok, { ...full(ok), sewerBuildingUse: 'アパート' })).toEqual([]);
    expect(j(formRequiredReasons('sewer', ok, { ...full(ok), sewerBuildingUse: 'アパート', households: '', people: '' }))).toContain('アパートの世帯数・アパートの人員');
    expect(j(formRequiredReasons('sewer', hae, { ...full(hae), sewerBuildingUse: 'アパート', sewerHouseholds: '', people: '' }))).toContain('アパートの世帯数・アパートの人員');
  });

  it('工事予定期間の「至」が「自」より前なら出す（同じ日は出さない）', () => {
    expect(j(formRequiredReasons('sewer', hae, { ...full(hae), workFrom: '2026-12-20', workTo: '2026-12-01' }))).toContain('「至」が「自」より前');
    expect(formRequiredReasons('sewer', hae, { ...full(hae), workFrom: '2026-12-01', workTo: '2026-12-01' })).toEqual([]);
  });

  it('給水（沖縄市）: 工事の種類・使用形態・給水方式・用途別・口径。使用者が別なら氏名・住所', () => {
    const r = formRequiredReasons('water', ok, { ...full(ok), waterWorkKind: '', useType: '', supplyType: '', purpose: '', diameter: '', userSame: '別', userName: '', userAddress: '' });
    for (const s of ['工事の種類', '使用形態', '給水方式', '用途別', '口径', '使用者の氏名', '使用者の住所']) expect(j(r)).toContain(s);
    expect(j(formRequiredReasons('water', ok, { ...full(ok), useType: 'その他', useTypeOther: '' }))).toContain('使用形態「その他」の内容');
  });

  it('給水（南部）: 工事・種別・用途・建物・排水放流先・メーター口径。臨時給水が有りなら使用期限', () => {
    const r = formRequiredReasons('nanbu', hae, { ...full(hae), workKind: '', supplyKind: '', useKind: '', buildingUse: '', drainTo: '', diameter: '', tempSupply: '有り', tempUntil: '' });
    for (const s of ['工事', '種別', '用途', '建物', '排水放流先', 'メーター口径', '臨時給水の使用期限']) expect(j(r)).toContain(s);
    expect(j(formRequiredReasons('nanbu', hae, { ...full(hae), tempSupply: '無し', tempUntil: '' }))).not.toContain('使用期限');
  });

  it('様式に無い項目は調べない（南部の給水に下水道の欄は無い → 八重瀬町は下水道の理由を出さない）', () => {
    expect(formRequiredReasons('sewer', FORM_SETS.yaese, full(FORM_SETS.yaese, { people: '' }))).toEqual([]);
  });

  it('世帯数（南風原は sewerHouseholds、沖縄市は households）・貸付状況・除害施設の有無が空なら出す', () => {
    expect(j(formRequiredReasons('sewer', hae, { ...full(hae), sewerHouseholds: '' }))).toContain('世帯数');
    expect(j(formRequiredReasons('sewer', ok, { ...full(ok), households: '' }))).toContain('世帯数');
    const r = j(formRequiredReasons('sewer', ok, { ...full(ok), lending: '', pretreatment: '' }));
    expect(r).toContain('貸付状況');
    expect(r).toContain('除害施設の有無');
  });
});

describe('入力画面の「未入力」の印（blankPrintedFields）', () => {
  it('普通の新築は印なし（沖縄市・南風原町）', () => {
    expect([...blankPrintedFields(ok, full(ok, { siteAddress: '沖縄市1' })).keys()]).toEqual([]);
    expect([...blankPrintedFields(hae, full(hae, { siteAddress: '南風原町1' })).keys()]).toEqual([]);
  });

  it('沖縄市: 給水と下水道の両方の欄、共通の欄（設置場所・申込者）に印。理由は「空欄のまま印刷されます」', () => {
    const m = blankPrintedFields(ok, { ...full(ok), siteAddress: ' ', applicantName: '', ownerName: '', waterWorkKind: '', sewerConnection: '' });
    for (const id of ['siteAddress', 'applicantName', 'waterWorkKind', 'sewerConnection']) expect(m.has(id)).toBe(true);
    expect(m.get('waterWorkKind')?.reason).toContain('空欄のまま印刷されます');
  });

  it('ids が複数の規則: 様式にある最初の欄だけに印。どれかが入れば消える', () => {
    // 沖縄市のアパート: 世帯数は apartmentHouseholds → households で補う
    const apt = { ...full(ok, { siteAddress: 'x' }), sewerBuildingUse: 'アパート', apartmentHouseholds: '', households: '', apartmentPeople: '5' };
    expect([...blankPrintedFields(ok, apt).keys()]).toEqual(['apartmentHouseholds']);
    expect(blankPrintedFields(ok, { ...apt, households: '2' }).size).toBe(0);
    expect(blankPrintedFields(ok, { ...apt, apartmentHouseholds: '2' }).size).toBe(0);
    // 南風原町: 申込者は所有者の欄（ownerName）に印。一般家庭の世帯数は sewerHouseholds に印
    const h = { ...full(hae, { siteAddress: 'x' }), ownerName: '', applicantName: '', sewerBuildingUse: '一般家庭', sewerHouseholds: '', households: '' };
    const hm = blankPrintedFields(hae, h);
    expect(hm.has('ownerName')).toBe(true);
    expect(hm.has(hae.fields.some((f) => f.id === 'sewerHouseholds') ? 'sewerHouseholds' : 'households')).toBe(true);
    expect(blankPrintedFields(hae, { ...h, ownerName: '太郎', households: '1' }).size).toBe(0);
  });

  it('作る書類: 南部水道企業団は南風原町だけ下水道も、沖縄市は給水と下水道', () => {
    expect(requiredDocsOf(ok)).toEqual(['water', 'sewer']);
    expect(requiredDocsOf(hae)).toEqual(['nanbu', 'sewer']);
    expect(requiredDocsOf(FORM_SETS.yaese)).toEqual(['nanbu']);
  });

  it('提出書類一式の理由と食い違わない: 印があるのは「未入力」の理由があるときだけ（全様式・いろいろな空き方）', () => {
    const variants: Record<string, string>[] = [{}, { siteAddress: '' }, { applicantName: '', ownerName: '' }, { workFrom: '' }, { drainTo: '' }, { waterWorkKind: '' }, { userSame: '別', userName: '' }, { sewerBuildingUse: 'アパート', apartmentHouseholds: '', households: '', sewerHouseholds: '' }, { sewerBuildingUse: 'その他', sewerBuildingUseOther: '' }, { workFrom: '2026-12-20', workTo: '2026-12-01' }];
    for (const [name, set] of Object.entries(FORM_SETS)) {
      if (!set) continue;
      for (const over of variants) {
        const v: Record<string, string> = full(set, { siteAddress: 'x', ...over });
        const marks = blankPrintedFields(set, v);
        const reasons = [
          ...requiredDocsOf(set).flatMap((d) => formRequiredReasons(d, set, v)),
          ...COMMON_REQUIRED.filter((r) => r.ids.some((id) => set.fields.some((f) => f.id === id)) && r.ids.every((id) => !(v[id] ?? '').trim())).map((r) => r.label),
        ];
        expect(marks.size > 0, `${name} ${JSON.stringify(over)}`).toBe(reasons.length > 0);
      }
    }
  });

  it('条件つき: 使用者が「別」になったら使用者の欄に印、「同じ」なら無し', () => {
    expect(blankPrintedFields(ok, { ...full(ok), userSame: '別', userName: '', userAddress: '' }).has('userName')).toBe(true);
    expect(blankPrintedFields(ok, { ...full(ok), userSame: '同じ', userName: '' }).has('userName')).toBe(false);
  });

  it('南風原町（南部水道企業団＋下水道）: 両方の規則を見る', () => {
    const m = blankPrintedFields(hae, { ...full(hae), drainTo: '', workFrom: '' });
    expect(m.has('drainTo')).toBe(true);
    expect(m.has('workFrom')).toBe(true);
  });

  it('工事予定期間の「至」が「自」より前なら「至」の欄に印（未入力とは別の文）', () => {
    const m = blankPrintedFields(ok, { ...full(ok), workFrom: '2026-12-20', workTo: '2026-12-01' });
    expect(m.get('workTo')).toEqual({ kind: 'reversed', reason: expect.stringContaining('「自」より前') });
  });
});
