/**
 * 自治体プロファイル。申請図面（排水縦断図・給水立面図）の体裁・記号・基準値を JSON で持ち、
 * 自治体ごとの違いをコードを変えずに吸収する。同梱は `standard`（下水道協会方式を参考にした標準）のみ。
 * 個別自治体は公開の手引きを確認してから追加し、確認できなかった項目は `unverified` に入れて図面に「要確認」と出す。
 */
import { cityUnverifiedDrainage, drainageSchema, NAHA_DRAINAGE } from './drainRules';
import { z } from 'zod';
import { newId } from './id';

export const PROFILE_ROW_KEYS = ['distance', 'cumDistance', 'groundLevel', 'invertLevel', 'cover', 'slope', 'pipeSpec', 'manhole'] as const;
export type ProfileRowKey = (typeof PROFILE_ROW_KEYS)[number];
export const PROFILE_ROW_LABEL: Record<ProfileRowKey, string> = {
  distance: '距離', cumDistance: '累加距離', groundLevel: '地盤高', invertLevel: '管底高', cover: '土被り', slope: '勾配', pipeSpec: '管種・口径', manhole: 'マス',
};

/** 図面で使える記号の ID */
export const SYMBOL_IDS = ['circle', 'square', 'circleDot', 'squareCross', 'triangle', 'meter', 'valve', 'faucet'] as const;
export type SymbolId = (typeof SYMBOL_IDS)[number];
export const SYMBOL_LABEL: Record<SymbolId, string> = {
  circle: '○', square: '□', circleDot: '◎（点）', squareCross: '□に×', triangle: '△', meter: 'メーター（M）', valve: 'バルブ（蝶）', faucet: '水栓',
};

/** 色は #rrggbb だけ（SVG の属性にそのまま入るので、他の形式や文字列は受け付けない） */
export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, '色は #rrggbb の形式');

export const municipalityProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  source: z.object({ title: z.string(), url: z.string().optional(), checkedAt: z.string().optional() }),
  unverified: z.array(z.string()),
  symbols: z.record(z.string(), z.string()),
  profileTable: z.object({
    rows: z.array(z.object({ key: z.enum(PROFILE_ROW_KEYS), label: z.string() })).min(1),
    /** 勾配の書き方: 1/100・10.0‰・1.00%・1.0/100（沖縄市の図面） */
    slopeFormat: z.enum(['ratio', 'permille', 'percent', 'per100']),
    hScale: z.number().positive(),
    vScale: z.number().positive(),
    /** 口径(mm) → 最小勾配の分母 */
    minSlopeByDiameter: z.record(z.string(), z.number().positive()),
    minCover: z.number().nonnegative(),
    unit: z.enum(['m', 'mm']).default('m'),
    /** 高さの基準: absolute＝1階 FL 基準の絶対値、publicInvert＝下流端（公共桝）の管底を ±0 */
    datum: z.enum(['absolute', 'publicInvert']).default('absolute'),
    /** 管種口径の書き方: VUφ100 ／ 100VU */
    pipeSpecFormat: z.enum(['materialFirst', 'diameterFirst']).default('materialFirst'),
    /** 距離（m）の小数桁 */
    lengthDecimals: z.union([z.literal(2), z.literal(3)]).default(3),
    /** 桝の名前・口径・深さを表に書く（table）か、図の上に書く（above。上流から NO.1, NO.2…） */
    manholeLabel: z.enum(['table', 'above']).default('table'),
    /** 下流端（公共桝）を図のどちらに描くか。沖縄市の実例は左。省略時は右 */
    downstreamSide: z.enum(['left', 'right']).default('right'),
    /** 縦断図の上に排水のアイソメ図（立面図・展開図）を描く（沖縄市の様式） */
    drainageIsometric: z.boolean().default(false),
    /** 桝の径・深さの書き方: φ150 H410（沖縄市）／ 内径150深410（南風原町。φ200 以下の汚水桝は「小口径桝」、公共は「既設公共桝」） */
    manholeText: z.enum(['phiH', 'naikeiFuka']).default('phiH'),
    /** 図の上の桝名: 縦書き（vertical）／ 斜め 30° の引出線の先に書く（slanted。南風原町） */
    manholeLeader: z.enum(['vertical', 'slanted']).default('vertical'),
    /** GL の差: 桝ごとに (−600)（perManhole）／ 左端の (±0) と段差のところだけ (+900)（steps。南風原町） */
    glMarks: z.enum(['perManhole', 'steps']).default('perManhole'),
    /** 縦断図の図名（省略時は「排水設備 縦断図」） */
    title: z.string().optional(),
  }),
  riser: z.object({
    /** single＝平らな系統図、isometric＝アイソメ図（3D を斜めから見た展開図） */
    lineStyle: z.enum(['single', 'isometric']),
    diameterLabelPos: z.enum(['above', 'side']),
    showFloorLines: z.boolean(),
    heightLabel: z.enum(['FL+', 'GL+']),
  }),
  paper: z.object({
    size: z.enum(['A3', 'A4']),
    orientation: z.enum(['landscape', 'portrait']),
    titleBlockFields: z.array(z.string()),
    /** 右上の受付欄（沖縄市: 受付番号・水道番号・縮尺）。空なら描かない。省略可 */
    headerFields: z.array(z.string()).default([]),
    /** 凡例: 1 行の文（line）／ 線の見本の箱（box。南風原町: 既設管・新設管・町下水道管と「※単位はmm 管長はm」） */
    legend: z.enum(['line', 'box']).optional(),
    /** 箱の凡例の公共下水道の名前（南風原町は「町下水道管」） */
    publicPipeLabel: z.string().optional(),
    /** 受理された申請図面（指定工事店「夢設備」作、うるま市・糸満市・南風原町・八重瀬町）の書き方: 文字は黒（線だけ色分け）、平面図に図名・縮尺を書かない、
     * 桝は「① H＝410」（全角の＝。公共は「既設公共汚水桝 H＝1.100」と m）、縦断図の桝の縦線は一点鎖線で表まで、縮尺は矢印 2 本。省略＝従来の書き方 */
    acceptedStyle: z.boolean().optional(),
  }),
  /** 排水の作り方（受理図の決まりごと）。minBranch: 器具からの排水管の最小口径（実物 4 邸はすべて VU50 以上）。manholeDiameter: 自動で置く汚水桝の内径（実物は小口径桝 φ150） */
  drainDesign: z.object({ minBranch: z.number().positive().optional(), manholeDiameter: z.number().positive().optional() }).optional(),
  /** 排水の決まり（勾配・土かぶり・ます）。値ごとに状態と出典。省略時は国の基準＋一般値（未確認） */
  drainage: drainageSchema.optional(),
  /** 給水の取出しの文言（2026-12-07 の実物 3 邸から）。省略時は 市配水管・注記枠なし */
  water: z.object({
    /** 凡例・配水管の呼び（うるま市・糸満市「市配水管」、八重瀬町・南風原町「町配水管」） */
    publicPipeLabel: z.string().default('市配水管'),
    /** メーター部材の注記枠の行。`{d}` をメーター口径で置き換える。空なら枠を描かない */
    meterNote: z.array(z.string()).default([]),
    /** 給水の立面図（アイソメ）で器具に A, B, C…、量水器 W、ヘッダー X、分水栓 Z を付ける（糸満市・八重瀬町の実物。実物では申込書の器具欄と対応させる記号。器具の順は水理計算書の器具の記号とそろえる。申込書との連動はまだ）。省略＝付けない */
    fixtureLetters: z.boolean().optional(),
    /** 分水栓の位置出し（実物: うるま市=道路境界からの寸法 'offset'、糸満市=既設汚水枡からの三斜 'tri'）。省略＝描かない */
    tapLocate: z.enum(['offset', 'tri']).optional(),
    /** 取出しの標準の値（受理された実物から）。省略＝配水管 HIVP φ50・引込 HI。工事ごとに直せる */
    intakeDefault: z.object({ main: z.object({ material: z.string().min(1), diameter: z.number().positive() }), service: z.enum(['HI', 'SUS', 'PE']) }).optional(),
    /** 給水平面図の取出しの書き方。nanbu＝南部水道企業団で受理された実物（配水管は一点鎖線、分水栓の記号と折れた引出線、量水器は部品の記号を並べた箱）。省略＝うるま市・糸満市の実物 */
    intakeStyle: z.enum(['nanbu']).optional(),
  }).optional(),
  /** 図面の色分け（申請書の指示: 新設・増設＝赤、既設＝青、公共下水道＝黒）。省略時は既定 */
  colors: z.object({
    newWork: colorSchema.default('#d91e18'),
    existing: colorSchema.default('#1d4ed8'),
    public: colorSchema.default('#1f2328'),
  }).default(() => ({ newWork: '#d91e18', existing: '#1d4ed8', public: '#1f2328' })),
});
export type MunicipalityProfile = z.infer<typeof municipalityProfileSchema>;
export type SlopeFormat = MunicipalityProfile['profileTable']['slopeFormat'];

export const DEFAULT_COLORS: MunicipalityProfile['colors'] = { newWork: '#d91e18', existing: '#1d4ed8', public: '#1f2328' };

/** 南部水道企業団（南風原町・八重瀬町）のメーター部材の注記枠（受理された実物。㎜ は実物どおり全角） */
const NANBU_METER_NOTE = ['逆止弁付シモク{d}', '量水器{d}㎜', '伸縮止水栓{d}㎜', '壁埋込'];

export const STANDARD_PROFILE: MunicipalityProfile = {
  id: 'standard',
  name: '標準（下水道協会方式を参考）',
  version: '1',
  source: { title: '下水道排水設備指針と解説（公益社団法人 日本下水道協会）を参考にした一般的な様式', checkedAt: '2026-11-09' },
  unverified: [],
  symbols: {
    manholeSewage: 'circle', manholeRain: 'square', manholeTrap: 'circleDot', manholeInvert: 'circle', publicSewage: 'circleDot', publicRain: 'squareCross',
    waterMeter: 'meter', faucet: 'faucet', mixFaucet: 'faucet', outdoorFaucet: 'faucet', toilet: 'square', washbasin: 'square', handWash: 'square', kitchen: 'square', bathtub: 'square', shower: 'square', washer: 'square', waterHeater: 'square', roofTank: 'square', pump: 'circle',
  },
  profileTable: {
    rows: [
      { key: 'cumDistance', label: '累加距離' },
      { key: 'distance', label: '距離' },
      { key: 'slope', label: '勾配' },
      { key: 'pipeSpec', label: '管種・口径' },
      { key: 'groundLevel', label: '地盤高' },
      { key: 'invertLevel', label: '管底高' },
      { key: 'cover', label: '土被り' },
      { key: 'manhole', label: 'マス' },
    ],
    slopeFormat: 'ratio',
    hScale: 100,
    vScale: 50,
    minSlopeByDiameter: { 65: 50, 75: 100, 100: 100, 125: 150, 150: 200 },
    minCover: 200,
    unit: 'm',
    datum: 'absolute',
    pipeSpecFormat: 'materialFirst',
    lengthDecimals: 3,
    manholeLabel: 'table',
    downstreamSide: 'right',
    drainageIsometric: false,
    manholeText: 'phiH',
    manholeLeader: 'vertical',
    glMarks: 'perManhole',
  },
  riser: { lineStyle: 'single', diameterLabelPos: 'above', showFloorLines: true, heightLabel: 'FL+' },
  paper: { size: 'A3', orientation: 'landscape', titleBlockFields: ['工事名', '申請者', '施工者', '図面名', '縮尺', '作成日'], headerFields: [] },
  colors: { ...DEFAULT_COLORS },
  // 給水の取出しは、南部水道企業団で受理された実物の書き方と標準の値（2026-12-24 ユーザー「正解に忠実に合わせる」）
  water: { publicPipeLabel: '配水管', meterNote: NANBU_METER_NOTE, intakeStyle: 'nanbu', intakeDefault: { main: { material: 'HIVP', diameter: 75 }, service: 'PE' } },
};

/** standard を基に、自治体の公開資料で確認できた項目だけを上書きする */
function municipal(over: Partial<Omit<MunicipalityProfile, 'paper' | 'profileTable' | 'colors'>> & { paper?: Partial<MunicipalityProfile['paper']>; profileTable?: Partial<MunicipalityProfile['profileTable']>; colors?: Partial<MunicipalityProfile['colors']> } & Pick<MunicipalityProfile, 'id' | 'name' | 'source' | 'unverified'>): MunicipalityProfile {
  // 給水の取出しの書き方は自治体ごとに決める（標準のものを引き継がない）
  const { water: _water, ...base } = structuredClone(STANDARD_PROFILE);
  // 配列・オブジェクトを standard や他のプロファイルと共有しない（どこかで破壊的に変えても波及しないように）
  return structuredClone({ ...base, ...over, paper: { ...base.paper, ...(over.paper ?? {}) }, profileTable: { ...base.profileTable, ...(over.profileTable ?? {}) }, colors: { ...base.colors, ...(over.colors ?? {}) } });
}

/** 南部の自治体に共通する「要確認」（公開資料に書かれていない項目） */
const COMMON_UNVERIFIED = ['最小勾配（口径ごと）', '最小土被り', '勾配の書き方（1/100・‰・%）', 'ますの記号', '表題欄の項目'];
const JGES_TEXT = '設計図は「排水設備工事責任技術者講習用テキスト」（日本下水道協会）に沿って作成する';
const A3_FOLDED: Partial<MunicipalityProfile['paper']> = { size: 'A4', orientation: 'portrait' };
/** 南部水道企業団（南風原町・八重瀬町の給水）で受理された申請図面の体裁（2026-11-16 入手の実例 1 件: 給水平面図・給水立面図） */
const NANBU_WATER_SOURCE = '給水は南部水道企業団。受理された給水の申請図面（指定工事店作成、2026-11-16 入手）: A4 縦、右上に受付番号・水道番号・縮尺、右下に申請地・申請者・指定工事店、凡例（給水・給湯・町配水管）と「※単位はmm 管長はm」、立面図はアイソメ（管種口径×長さ）';
const NANBU_WATER: { paper: Partial<MunicipalityProfile['paper']>; riser: MunicipalityProfile['riser'] } = {
  paper: { ...A3_FOLDED, titleBlockFields: ['申請地', '申請者', '指定工事店'], headerFields: ['受付番号', '水道番号', '縮尺'] },
  riser: { lineStyle: 'isometric', diameterLabelPos: 'above', showFloorLines: false, heightLabel: 'FL+' },
};

/**
 * 同梱の自治体プロファイル（2026-11-10 に各自治体の公開ページを確認）。
 * 南部の自治体はいずれも「日本下水道協会の責任技術者講習用テキストどおり」「新設＝赤・既設＝青・公共＝黒」で、
 * 表の行や最小勾配などの細部は公開されていない。未確認の項目は unverified に入れて図面に「要確認」と出す。
 */
/** 受理された排水の図面（うるま市・糸満市・南風原町の 3 邸）: 器具からの枝は VU50 以上、汚水桝は小口径桝 φ150 */
const ACCEPTED_DRAIN = { minBranch: 50, manholeDiameter: 150 };
/** 南風原町で受理された縦断面図の書き方（八重瀬町も同じ指定工事店の様式に合わせる） */
const HAEBARU_TABLE: Partial<MunicipalityProfile['profileTable']> = {
  rows: [{ key: 'groundLevel', label: '地盤高' }, { key: 'cover', label: '土かぶり' }, { key: 'invertLevel', label: '管底高' }],
  minSlopeByDiameter: { 75: 100 / 3, 100: 50, 125: 100 / 1.7, 150: 100 / 1.5 },
  slopeFormat: 'per100', hScale: 300, vScale: 300, datum: 'publicInvert', pipeSpecFormat: 'diameterFirst', lengthDecimals: 2, manholeLabel: 'above', downstreamSide: 'left', drainageIsometric: true,
  manholeText: 'naikeiFuka', manholeLeader: 'slanted', glMarks: 'steps', title: '立面図・縦断面図（展開図）',
};

export const MUNICIPAL_PROFILES: MunicipalityProfile[] = [
  municipal({
    id: 'okinawa-city', name: '沖縄市',
    source: {
      title: '沖縄市で受理されている申請図面（指定工事店作成の「立面図（展開図）」＝排水のアイソメ図＋縦断図、A4 縦、S=1/200。2026-11-10 入手）と、下水道排水設備計画確認申請書（様式第1号）の注意書き（新設・増設は赤、既設は青、公共下水道は黒。' + JGES_TEXT + '。A3 二つ折り）。'
        + '縦断図: 公共桝の管底を ±0 とし、表は 地盤高・土かぶり・管底高（m、3 桁）、区間に 100VU／3.0/100／長さ(m 2 桁)、桝は「NO.n小口径桝 φ150 H410」を図の上に、GL の差を (−600) のように表示。表題欄は 受付番号・水道番号・縮尺 と 申請地・申請者・指定工事店。公共桝は新設なら赤・既設なら青（黒は市下水管）',
      url: 'https://www.city.okinawa.okinawa.jp/documents/318/1-1sinsei.pdf', checkedAt: '2026-11-10',
    },
    unverified: ['最小勾配は日下協テキストの標準値（φ75 3/100・φ100 2/100・φ125 1.7/100・φ150 1.5/100。実例 2 件の 2.0〜5.4/100 と整合）。市の手引きでの確認は未', '最小土被り', 'ますの記号（実例は小さな楕円）', '落差桝（実例に H530-830 のような段差あり。未対応）'],
    paper: { ...A3_FOLDED, titleBlockFields: ['申請地', '申請者', '指定工事店'], headerFields: ['受付番号', '水道番号', '縮尺'] },
    profileTable: {
      rows: [{ key: 'groundLevel', label: '地盤高' }, { key: 'cover', label: '土かぶり' }, { key: 'invertLevel', label: '管底高' }],
      minSlopeByDiameter: { 75: 100 / 3, 100: 50, 125: 100 / 1.7, 150: 100 / 1.5 },
      slopeFormat: 'per100', hScale: 200, vScale: 200, datum: 'publicInvert', pipeSpecFormat: 'diameterFirst', lengthDecimals: 2, manholeLabel: 'above', downstreamSide: 'left', drainageIsometric: true,
    },
    riser: { lineStyle: 'isometric', diameterLabelPos: 'above', showFloorLines: false, heightLabel: 'FL+' },
  }),
  municipal({
    id: 'itoman', name: '糸満市',
    source: { title: '糸満市「【公共下水道】排水設備工事等の申請について」。平面図は 1/200 程度、縦断面図は管渠の大きさと勾配・ますの大きさ・地表と管渠の高さ（新設・増設は赤、既設は青、公共下水道は黒）。' + JGES_TEXT + '。A3 見開き。給水の取出しの文言は受理された実物（上地邸、2026-12-07 入手）: 市配水管 DIPφ75・サドル分水栓・道路横断は SUS、注記枠は 逆止弁付ｼﾓｸ・量水器・止水栓・(壁埋込型)', url: 'https://www.city.itoman.lg.jp/soshiki/25/22748.html', checkedAt: '2026-12-07' },
    unverified: ['表の項目の順番と名前（書く内容は明記: 管渠の大きさと勾配・ますの大きさ・地表と管渠の高さ）', '縦断図の縮尺（平面図は 1/200 程度と明記）', '給水立面図のアイソメと器具英字の振り方（受理された実物 1 件から）', '分水栓の位置出し（汚水枡からの三斜。受理された実物 1 件から）', ...COMMON_UNVERIFIED],
    paper: A3_FOLDED,
    // 給水の立面図は受理された上地邸の実物どおりアイソメ（展開図）。メーターの注記枠・器具英字もアイソメに描く
    riser: { lineStyle: 'isometric', diameterLabelPos: 'above', showFloorLines: false, heightLabel: 'FL+' },
    water: { publicPipeLabel: '市配水管', meterNote: ['逆止弁付ｼﾓｸ{d}mm', '量水器{d}mm', '止水栓{d}mm', '(壁埋込型)'], fixtureLetters: true, tapLocate: 'tri' },
  }),
  municipal({
    id: 'uruma', name: 'うるま市',
    source: {
      title: 'うるま市で受理された給水・排水の申請図面（指定工事店作成、2026-12-07 入手の実例 1 件: 給水平面・給水立面・排水平面・排水立面縦断）。'
        + '給水: 市配水管 HIVPφ50・サドル分水栓 HIVP50×20・引込 HI20、注記枠は G型伸縮止水栓・量水器(壁埋込型)・逆止弁付ｼﾓｸ・ｸﾞﾛｰﾌﾞﾊﾞﾙﾌﾞ。'
        + '排水の縦断: 公共桝の管底 ±0、表は 地盤高・土かぶり・管底高（m 3 桁）、桝は斜めの引出線に「NO.n小口径桝 φ150 H410」、S=1/300、左端に (±0)。' + JGES_TEXT,
      checkedAt: '2026-12-07',
    },
    unverified: ['最小勾配は日下協テキストの標準値（実例の 2.1〜4.0/100 と整合）。市の手引きでの確認は未', '最小土被り', '分水栓の位置出し（境界からの寸法。受理された実物 1 件から）'],
    ...NANBU_WATER,
    profileTable: {
      rows: [{ key: 'groundLevel', label: '地盤高' }, { key: 'cover', label: '土かぶり' }, { key: 'invertLevel', label: '管底高' }],
      minSlopeByDiameter: { 75: 100 / 3, 100: 50, 125: 100 / 1.7, 150: 100 / 1.5 },
      slopeFormat: 'per100', hScale: 300, vScale: 300, datum: 'publicInvert', pipeSpecFormat: 'diameterFirst', lengthDecimals: 2, manholeLabel: 'above', downstreamSide: 'left', drainageIsometric: true,
      manholeLeader: 'slanted', glMarks: 'steps', title: '立面図・縦断面図（展開図）',
    },
    paper: { ...NANBU_WATER.paper, legend: 'box', publicPipeLabel: '市下水管', acceptedStyle: true },
    drainDesign: ACCEPTED_DRAIN,
    water: { publicPipeLabel: '市配水管', meterNote: ['G型伸縮止水栓{d}mm', '量水器{d}mm(壁埋込型)', '逆止弁付ｼﾓｸ{d}mm', 'ｸﾞﾛｰﾌﾞﾊﾞﾙﾌﾞ{d}mm'], tapLocate: 'offset' },
  }),
  municipal({
    id: 'haebaru', name: '南風原町',
    source: {
      title: '南風原町で受理された排水設備計画確認申請書（指定工事店作成、2026-11-18 入手）: A4 縦 4 面（申請書・平面図及び縦断面図・配管立図・見取図）。'
        + '縦断面図: 公共汚水ますの管底を ±0、表は 地盤高・土かぶり・管底高（m 3 桁）、区間は 100VU／2.1/100／長さ(m 2 桁)、S=1/300、ますは斜めの引出線に「NO.1小口径桝 内径150深410」（落差は 深520-1035）、GL の段差に (+900)。'
        + '配管立図: ますは「① H=410」、本管は VU100×1.6、枝は 長さ／口径 の 2 段。平面図: 各階の平面に排水（新設＝赤・既設＝青・町下水道管＝黒）、凡例の箱と「※単位はmm 管長はm」、表題欄は 申請地・申請者・指定工事店。'
        + JGES_TEXT + '。' + NANBU_WATER_SOURCE,
      url: 'https://www.town.haebaru.lg.jp/uploaded/attachment/9638.pdf', checkedAt: '2026-11-18',
    },
    unverified: ['最小勾配は日下協テキストの標準値（φ75 3/100・φ100 2/100・φ125 1.7/100・φ150 1.5/100。実例の 2.1〜2.3/100 と整合）。町の手引きでの確認は未', '最小土被り'],
    ...NANBU_WATER,
    paper: { ...NANBU_WATER.paper, legend: 'box', publicPipeLabel: '町下水道管', acceptedStyle: true },
    drainDesign: ACCEPTED_DRAIN,
    water: { publicPipeLabel: '町配水管', meterNote: NANBU_METER_NOTE, intakeStyle: 'nanbu' },
    profileTable: HAEBARU_TABLE,
  }),
  municipal({
    id: 'naha', name: '那覇市',
    drainage: NAHA_DRAINAGE,
    source: { title: '那覇市上下水道局「排水設備情報」「給水工事情報」。図面の様式は公開されていない（指定工事店の様式のみ）。責任技術者は沖縄県下水道協会の資格', url: 'https://www.city.naha.okinawa.jp/water/business/haisui.html', checkedAt: '2026-11-10' },
    unverified: ['表の行（項目・順番）', '縮尺', '用紙サイズ', '色分け', 'ますの記号', '表題欄の項目', '勾配の書き方（1/100・‰・%）'],
    // 最小勾配・土かぶりは那覇市下水道条例施行規程で確認（2026-11-12）
    profileTable: { ...STANDARD_PROFILE.profileTable, minSlopeByDiameter: { 75: 100 / 3, 100: 50, 125: 100 / 1.7, 150: 100 / 1.5, 200: 100 / 1.2, 250: 100 }, minCover: 200 },
  }),
  municipal({
    id: 'tomigusuku', name: '豊見城市',
    drainage: cityUnverifiedDrainage('豊見城市 上下水道部 下水道担当。条例・施行規程の本文は未入手'),
    source: { title: '豊見城市 上下水道部。図面の様式は公開されていない（補助金の規程のみ確認）', url: 'https://www.city.tomigusuku.lg.jp/', checkedAt: '2026-11-10' },
    unverified: ['表の行（項目・順番）', '縮尺', '用紙サイズ', '色分け', ...COMMON_UNVERIFIED],
  }),
  municipal({
    id: 'ginowan', name: '宜野湾市',
    drainage: cityUnverifiedDrainage('宜野湾市上下水道局 下水道施設課 098-892-4156'),
    source: { title: '宜野湾市。下水道条例・施行規程の本文はネットで見つからなかった（2026-11-12）。問い合わせ先は沖縄県「宜野湾市の下水道」', url: 'https://www.pref.okinawa.jp/machizukuri/suido/1012453/1022435/1003450/1022437/1003461.html', checkedAt: '2026-11-12' },
    unverified: ['表の行（項目・順番）', '縮尺', '用紙サイズ', '色分け', ...COMMON_UNVERIFIED],
  }),
  municipal({
    id: 'yonabaru', name: '与那原町',
    source: { title: '与那原町 上下水道課「下水道排水設備指定工事店について」「申請書ダウンロード」。図面の様式は公開されていない', url: 'https://www.town.yonabaru.okinawa.jp/site/jyougesui/4265.html', checkedAt: '2026-11-10' },
    unverified: ['表の行（項目・順番）', '縮尺', '用紙サイズ', '色分け', ...COMMON_UNVERIFIED],
  }),
  municipal({
    id: 'yaese', name: '八重瀬町',
    source: { title: '八重瀬町。下水道の図面の様式は公開されていない。' + NANBU_WATER_SOURCE, url: 'https://www.town.yaese.lg.jp/', checkedAt: '2026-11-16' },
    unverified: ['下水道（町）の図面の体裁は未確認。排水の平面図・縦断面図は南風原町で受理された同じ指定工事店の図面の書き方に合わせている', '器具英字の振り方（受理された実物 1 件から）', '配水管の径 φ75・引込 PE（受理された実物 1 件から。現場の本管で確かめる）', ...COMMON_UNVERIFIED.filter((u) => u !== '表題欄の項目' && u !== '勾配の書き方（1/100・‰・%）')],
    ...NANBU_WATER,
    paper: { ...NANBU_WATER.paper, legend: 'box', publicPipeLabel: '町下水道管', acceptedStyle: true },
    drainDesign: ACCEPTED_DRAIN,
    profileTable: HAEBARU_TABLE,
    // 器具英字は大底邸（八重瀬町）の受理された給水立面図にある。南風原町は実物で未確認なので付けない
    // 取出しの標準（配水管 HIVPφ75・引込 PE20）も受理された給水平面図から（2026-12-24 ユーザー「これが正解」）。現場ごとに直せる
    water: { publicPipeLabel: '町配水管', meterNote: NANBU_METER_NOTE, fixtureLetters: true, intakeStyle: 'nanbu', intakeDefault: { main: { material: 'HIVP', diameter: 75 }, service: 'PE' } },
  }),
];

export const BUILTIN_PROFILES: MunicipalityProfile[] = [STANDARD_PROFILE, ...MUNICIPAL_PROFILES];
export const isBuiltinProfile = (id: string) => BUILTIN_PROFILES.some((p) => p.id === id);

/** 現場の ID からプロファイルを決める（ユーザー分 → 同梱 → standard） */
export function resolveProfile(id: string | undefined, user: MunicipalityProfile[]): MunicipalityProfile {
  if (!id) return STANDARD_PROFILE;
  return user.find((p) => p.id === id) ?? BUILTIN_PROFILES.find((p) => p.id === id) ?? STANDARD_PROFILE;
}

/** 取出しの標準の値（様式に無ければ 配水管 HIVP φ50・引込 HI） */
export function intakeDefaultOf(p: MunicipalityProfile): { main: { material: string; diameter: number }; service: 'HI' | 'SUS' | 'PE' } {
  return p.water?.intakeDefault ?? { main: { material: 'HIVP', diameter: 50 }, service: 'HI' };
}

/** 給水の取出しの文言（water 省略時の既定込み） */
export function waterOf(p: MunicipalityProfile): { publicPipeLabel: string; meterNote: string[] } {
  return { publicPipeLabel: p.water?.publicPipeLabel ?? '市配水管', meterNote: p.water?.meterNote ?? [] };
}

/** メーター部材の注記枠の行（`{d}` をメーター口径で置き換える）。無ければ [] */
export function meterNoteLines(p: MunicipalityProfile, diameter: number): string[] {
  return waterOf(p).meterNote.map((s) => s.replaceAll('{d}', String(diameter)));
}

export function parseProfileJson(json: string): { profile: MunicipalityProfile } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { error: 'JSON として読み込めません' };
  }
  const r = municipalityProfileSchema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    return { error: `プロファイルの形式が正しくありません: ${i?.path.join('.') ?? ''} ${i?.message ?? ''}`.trim() };
  }
  return { profile: r.data };
}

export function duplicateProfile(p: MunicipalityProfile, newName: string): MunicipalityProfile {
  return { ...structuredClone(p), id: newId('mp'), name: newName, version: '1' };
}

/** 比率 → 表示（0.01 → 1/100・10.0‰・1.00%）。0 は水平 */
export function formatSlope(ratio: number, format: SlopeFormat): string {
  if (!(ratio > 0)) return '水平';
  if (format === 'permille') return `${(ratio * 1000).toFixed(1)}‰`;
  if (format === 'percent') return `${(ratio * 100).toFixed(2)}%`;
  if (format === 'per100') return `${(ratio * 100).toFixed(1)}/100`;
  return `1/${Math.round(1 / ratio)}`;
}

/** 口径の最小勾配（比率）。表に無ければいちばん近い下の口径、それも無ければ undefined */
export function minSlopeFor(profile: MunicipalityProfile, diameter: number): number | undefined {
  const table = profile.profileTable.minSlopeByDiameter;
  const keys = Object.keys(table).map(Number).filter((k) => Number.isFinite(k)).sort((a, b) => a - b);
  let pick: number | undefined;
  for (const k of keys) if (k <= diameter) pick = k;
  return pick === undefined ? undefined : 1 / table[String(pick)];
}

/** 住所の頭の 郵便番号・国名・都道府県・郡 を外す */
export function stripHead(text: string): string {
  let s = text.normalize('NFKC').replace(/\s+/g, '').replace(/^日本[、,]?/, '').replace(/^〒?\d{3}-?\d{4}/, '');
  s = s.replace(/^(北海道|東京都|京都府|大阪府|[^都道府県市区町村]{2,3}県)/, '');
  // 郡: 後ろが「…町／…村」（間に 市 が無い。大和郡山市 の 郡 は外さない）か、郡と同じ名前の町（余市郡余市町）
  const g = /^(.{1,4}?)郡/.exec(s);
  if (g) {
    const rest = s.slice(g[0].length);
    if (/^[^市]{1,4}?[町村]/.test(rest) || rest.startsWith(g[1])) s = rest;
  }
  return s;
}

/** 住所・プロファイル名から市町村名（「豊見城市」「南風原町」）を取り出す。名前に 市・町・村 を含むもの（四日市市・東村山市・余市町）も */
export function cityOf(text: string): string | undefined {
  const s = stripHead(text);
  const m = /^(.+?[市区町村])/.exec(s);
  if (!m) return undefined;
  let c = m[1];
  const rest = s.slice(c.length);
  if (/^[市町村]/.test(rest)) c += rest[0]; // 四日市市・野々市市・余市町
  else if (c.endsWith('村') && /^[^\d字]市/.test(rest)) c += rest.slice(0, 2); // 東村山市（東村 ではない）
  return c;
}

/**
 * 新しい工事の住所から、申請書類・決まり（土かぶり・勾配・図面の様式）の自治体プロファイルを選ぶ。
 * city: 住所の市町村名、profile: その市町村のプロファイル（同じ市町村が複数あれば名前の長い方＝自作を優先）。標準は選ばない
 */
export function profileForAddress(address: string, profiles: MunicipalityProfile[]): { city?: string; profile?: MunicipalityProfile } {
  const city = cityOf(address);
  if (!city) return {};
  const hit = profiles.filter((p) => p.id !== STANDARD_PROFILE.id && cityOf(p.name) === city).sort((a, b) => b.name.length - a.name.length)[0];
  return hit ? { city, profile: hit } : { city };
}
