/**
 * 様式ごとの必須の欄: 空のままだと申請書に空欄で印刷される欄を、書類ごとに調べる純関数。
 * 自治体の基準を決めつけない（「空欄のまま印刷されます」という事実だけを伝える）。値を勝手に埋めない。
 * 様式に無い項目は調べない。設置場所・申込者の氏名と住所は共通の理由（docCenter.ts）で調べるので、ここでは扱わない。
 * 義務者の氏名・住所は、空なら申込者（南風原町は所有者）が印刷されるので、申込者が入っていれば空欄にならない（申込者の未入力として共通の理由に出る）。
 */
import type { ApplicationValues, FormSet } from './types';

export type RequiredDoc = 'water' | 'nanbu' | 'sewer';

type Rule = {
  /** 調べる項目（様式にあるものだけ）。どれかが入っていればよい */
  ids: string[];
  label: string;
  /** この条件のときだけ調べる */
  when?: (v: ApplicationValues) => boolean;
};

const blank = (v: ApplicationValues, id: string) => !(v[id] ?? '').trim();
const is = (id: string, ...vals: string[]) => (v: ApplicationValues) => vals.includes((v[id] ?? '').trim());
const userOther = is('userSame', '別');

const RULES: Record<RequiredDoc, Rule[]> = {
  // 沖縄市の給水装置申込及び工事申請書
  water: [
    { ids: ['waterWorkKind'], label: '工事の種類' },
    { ids: ['useType'], label: '使用形態' },
    { ids: ['useTypeOther'], label: '使用形態「その他」の内容', when: is('useType', 'その他') },
    { ids: ['supplyType'], label: '給水方式' },
    { ids: ['purpose'], label: '用途別' },
    { ids: ['diameter'], label: '口径' },
    { ids: ['userName'], label: '使用者の氏名', when: userOther },
    { ids: ['userAddress'], label: '使用者の住所', when: userOther },
  ],
  // 南部水道企業団の給水申込書・工事申請書・誓約書
  nanbu: [
    { ids: ['workKind'], label: '工事の区分（新設など）' },
    { ids: ['supplyKind'], label: '給水の種別（専用給水など）' },
    { ids: ['useKind'], label: '用途（一般用など）' },
    { ids: ['buildingUse'], label: '建物の種類（住宅など）' },
    { ids: ['drainTo'], label: '排水放流先' },
    { ids: ['diameter'], label: 'メーター口径' },
    { ids: ['tempUntil'], label: '臨時給水の使用期限', when: (v) => (v.tempSupply ?? '有り').trim() === '有り' },
    { ids: ['userName'], label: '使用者の氏名・会社名', when: userOther },
    { ids: ['userAddress'], label: '使用者の住所', when: userOther },
  ],
  // 下水道の排水設備計画確認申請書（沖縄市・南風原町）
  sewer: [
    { ids: ['sewerConnection'], label: '接続先' },
    { ids: ['sewerWorkKind'], label: '工事の種別' },
    { ids: ['waterSource'], label: '使用水の種別' },
    { ids: ['waterSourceOther'], label: '使用水の種別「その他」の内容', when: is('waterSource', 'その他') },
    { ids: ['sewerBuildingUse'], label: '建物の用途' },
    { ids: ['sewerBuildingUseOther'], label: '建物の用途「その他」の内容', when: is('sewerBuildingUse', 'その他') },
    { ids: ['sewerBuildingUseNote'], label: '建物の使途（一般家庭・アパート以外のとき）', when: (v) => !blank(v, 'sewerBuildingUse') && !is('sewerBuildingUse', '一般家庭', 'アパート')(v) },
    // 世帯数・人員: 印刷は アパートなら「アパートの欄 || 一般の欄」、それ以外は一般の欄（sewerPdf.ts・haebaruSewer.ts と同じ）
    { ids: ['sewerHouseholds', 'households'], label: '世帯数', when: is('sewerBuildingUse', '一般家庭') },
    { ids: ['people'], label: '人員', when: is('sewerBuildingUse', '一般家庭') },
    { ids: ['apartmentHouseholds', 'sewerHouseholds', 'households'], label: 'アパートの世帯数', when: is('sewerBuildingUse', 'アパート') },
    { ids: ['apartmentPeople', 'people'], label: 'アパートの人員', when: is('sewerBuildingUse', 'アパート') },
    { ids: ['workFrom'], label: '工事予定期間の「自」' },
    { ids: ['workTo'], label: '工事予定期間の「至」' },
    { ids: ['lending'], label: '貸付状況（有り・無し）' },
    { ids: ['pretreatment'], label: '除害施設の有無' },
    { ids: ['pretreatmentNote'], label: '除害施設の内容', when: is('pretreatment', '有り') },
  ],
};

/** どの書類にも共通の必須の項目（書類センターの共通の理由。様式にその項目があるときだけ調べる） */
export const COMMON_REQUIRED: { ids: string[]; label: string }[] = [
  { ids: ['siteAddress'], label: '設置場所' },
  { ids: ['applicantName', 'ownerName'], label: '申込者の氏名' },
  { ids: ['applicantAddress', 'ownerAddress'], label: '申込者の住所' },
];

/** 空のままの規則（様式にある項目だけ。ids が複数なら、どれかが入っていればよい＝印刷で補う元を含む） */
function missingRules(rules: Rule[], has: Set<string>, v: ApplicationValues): Rule[] {
  return rules.filter((r) => r.ids.some((id) => has.has(id)) && (!r.when || r.when(v)) && r.ids.every((id) => blank(v, id)));
}

const REVERSED = '工事予定期間の「至」が「自」より前になっています';
const reversed = (has: Set<string>, v: ApplicationValues) => {
  if (!has.has('workFrom') || !has.has('workTo')) return false;
  const from = (v.workFrom ?? '').trim(), to = (v.workTo ?? '').trim();
  return !!from && !!to && to < from;
};

/** 書類 1 種類の、空欄のまま印刷される欄と、日付の前後の逆転（無ければ空） */
export function formRequiredReasons(doc: RequiredDoc, set: FormSet, v: ApplicationValues): string[] {
  const has = new Set(set.fields.map((f) => f.id));
  const missing = missingRules(RULES[doc], has, v).map((r) => r.label);
  const out: string[] = [];
  if (missing.length) out.push(`${missing.join('・')}が未入力です（空欄のまま印刷されます。申請書の入力で入れてください）`);
  if (doc === 'sewer' && reversed(has, v)) out.push(REVERSED);
  return out;
}

/** この様式で作る書類（書類センターの並びと同じ: 南部水道企業団なら給水一式＋南風原町の下水道、ほかは給水＋下水道） */
export function requiredDocsOf(set: FormSet): RequiredDoc[] {
  return set.water === 'nanbu' ? ['nanbu', ...(set.sewer === 'haebaru' ? ['sewer' as const] : [])] : ['water', 'sewer'];
}

/**
 * 入力画面の「未入力」の印: 欄の id → 理由。共通の欄と、この様式で作る書類の規則を合わせて見る。
 * ids が複数の規則は、様式にある最初の欄だけに印を付ける（どれかが入れば消える）。
 * 工事予定期間の前後が逆なら「至」の欄に印（下水道の書類を作る様式だけ）。
 */
export type BlankMark = { kind: 'blank' | 'reversed'; reason: string };
export function blankPrintedFields(set: FormSet, v: ApplicationValues): Map<string, BlankMark> {
  const has = new Set(set.fields.map((f) => f.id));
  const docs = requiredDocsOf(set);
  const out = new Map<string, BlankMark>();
  const rules: Rule[] = [...COMMON_REQUIRED, ...docs.flatMap((d) => RULES[d])];
  for (const r of missingRules(rules, has, v)) {
    const id = r.ids.find((x) => has.has(x))!;
    if (!out.has(id)) out.set(id, { kind: 'blank', reason: `${r.label}が未入力です。空欄のまま印刷されます` });
  }
  if (docs.includes('sewer') && reversed(has, v) && !out.has('workTo')) out.set('workTo', { kind: 'reversed', reason: REVERSED });
  return out;
}
