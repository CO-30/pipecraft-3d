import { describe, expect, test } from 'vitest';
import { BUILTIN_PROFILES, cityOf, profileForAddress, DEFAULT_COLORS, duplicateProfile, formatSlope, isBuiltinProfile, minSlopeFor, municipalityProfileSchema, parseProfileJson, resolveProfile, STANDARD_PROFILE } from './municipality';
import { meterNoteLines, waterOf } from './municipality';

describe('自治体プロファイル', () => {
  test('STANDARD_PROFILE は schema を通り、同梱として扱われる', () => {
    expect(municipalityProfileSchema.safeParse(STANDARD_PROFILE).success).toBe(true);
    expect(STANDARD_PROFILE.id).toBe('standard');
    expect(isBuiltinProfile('standard')).toBe(true);
    expect(isBuiltinProfile('mp_x')).toBe(false);
    expect(BUILTIN_PROFILES).toHaveLength(10);
    expect(BUILTIN_PROFILES[0]).toBe(STANDARD_PROFILE);
  });
  test('parseProfileJson は rows が空ならエラー、壊れた JSON もエラー', () => {
    const bad = { ...STANDARD_PROFILE, profileTable: { ...STANDARD_PROFILE.profileTable, rows: [] } };
    const r = parseProfileJson(JSON.stringify(bad));
    expect('error' in r && r.error.length > 0).toBe(true);
    expect('error' in parseProfileJson('{')).toBe(true);
    const ok = parseProfileJson(JSON.stringify(STANDARD_PROFILE));
    expect('profile' in ok && ok.profile.id).toBe('standard');
  });
  test('unit を省略すると m', () => {
    const { unit: _u, ...pt } = STANDARD_PROFILE.profileTable;
    const r = municipalityProfileSchema.safeParse({ ...STANDARD_PROFILE, profileTable: pt });
    expect(r.success && r.data.profileTable.unit).toBe('m');
  });
  test('formatSlope', () => {
    expect(formatSlope(0.01, 'ratio')).toBe('1/100');
    expect(formatSlope(0.01, 'permille')).toBe('10.0‰');
    expect(formatSlope(0.01, 'percent')).toBe('1.00%');
    expect(formatSlope(0, 'ratio')).toBe('水平');
  });
  test('minSlopeFor: 口径表、無ければ下の口径、それも無ければ undefined', () => {
    expect(minSlopeFor(STANDARD_PROFILE, 100)).toBeCloseTo(1 / 100, 9);
    expect(minSlopeFor(STANDARD_PROFILE, 90)).toBeCloseTo(1 / 100, 9);
    expect(minSlopeFor(STANDARD_PROFILE, 150)).toBeCloseTo(1 / 200, 9);
    expect(minSlopeFor(STANDARD_PROFILE, 50)).toBeUndefined();
  });
  test('duplicateProfile は id が変わり同梱でない', () => {
    const d = duplicateProfile(STANDARD_PROFILE, '那覇市（仮）');
    expect(d.id).not.toBe('standard');
    expect(d.name).toBe('那覇市（仮）');
    expect(isBuiltinProfile(d.id)).toBe(false);
    expect(municipalityProfileSchema.safeParse(d).success).toBe(true);
  });
  test('resolveProfile はユーザー分を優先し、無ければ standard', () => {
    const d = duplicateProfile(STANDARD_PROFILE, 'x');
    expect(resolveProfile(d.id, [d])).toBe(d);
    expect(resolveProfile('nope', [d])).toBe(STANDARD_PROFILE);
    expect(resolveProfile(undefined, [])).toBe(STANDARD_PROFILE);
  });
});

describe('同梱の自治体プロファイル', () => {
  test('沖縄本島南部 7 自治体が入っていて、schema を通り、確認できていない項目は unverified に入っている', () => {
    const ids = BUILTIN_PROFILES.map((p) => p.id);
    expect(ids).toEqual(['standard', 'okinawa-city', 'itoman', 'uruma', 'haebaru', 'naha', 'tomigusuku', 'ginowan', 'yonabaru', 'yaese']);
    for (const p of BUILTIN_PROFILES.slice(1)) {
      expect(municipalityProfileSchema.safeParse(p).success, p.id).toBe(true);
      expect(p.unverified.length, p.id).toBeGreaterThan(0);
      if (p.id !== 'uruma') expect(p.source.url, p.id).toMatch(/^https?:\/\//); // うるま市は実物の図面がソース（URL なし）
      expect(['2026-11-10', '2026-11-12', '2026-11-16', '2026-11-18', '2026-12-07'], p.id).toContain(p.source.checkedAt);
      expect(isBuiltinProfile(p.id)).toBe(true);
    }
  });
  test('沖縄市・糸満市は A3 二つ折り（A4 縦）、3 市町とも色分けは 新設=赤・既設=青・公共=黒', () => {
    for (const id of ['okinawa-city', 'itoman']) {
      const p = BUILTIN_PROFILES.find((x) => x.id === id)!;
      expect(p.paper, id).toMatchObject({ size: 'A4', orientation: 'portrait' });
      expect(p.colors, id).toEqual(DEFAULT_COLORS);
      expect(p.unverified.join(' '), id).toContain('最小勾配');
    }
    expect(BUILTIN_PROFILES.find((x) => x.id === 'haebaru')!.colors).toEqual(DEFAULT_COLORS);
  });
  test('colors を省略した古いプロファイル JSON は既定の色になる', () => {
    const { colors: _c, ...rest } = STANDARD_PROFILE;
    const r = municipalityProfileSchema.safeParse(rest);
    expect(r.success && r.data.colors).toEqual(DEFAULT_COLORS);
  });
});

describe('レビュー修正', () => {
  test('色は #rrggbb のみ受け付ける（SVG への注入を防ぐ）', () => {
    const bad = { ...STANDARD_PROFILE, colors: { ...DEFAULT_COLORS, newWork: '"/><img src=x onerror=alert(1)>' } };
    expect(municipalityProfileSchema.safeParse(bad).success).toBe(false);
    expect(municipalityProfileSchema.safeParse({ ...STANDARD_PROFILE, colors: { ...DEFAULT_COLORS, newWork: 'red' } }).success).toBe(false);
    expect(municipalityProfileSchema.safeParse({ ...STANDARD_PROFILE, colors: { ...DEFAULT_COLORS, newWork: '#FF0000' } }).success).toBe(true);
    expect('error' in parseProfileJson(JSON.stringify(bad))).toBe(true);
  });
  test('同梱プロファイル同士・standard と配列やオブジェクトを共有しない', () => {
    for (const p of BUILTIN_PROFILES.slice(1)) {
      expect(p.paper.titleBlockFields).not.toBe(STANDARD_PROFILE.paper.titleBlockFields);
      expect(p.profileTable.rows).not.toBe(STANDARD_PROFILE.profileTable.rows);
      expect(p.colors).not.toBe(STANDARD_PROFILE.colors);
      expect(p.symbols).not.toBe(STANDARD_PROFILE.symbols);
    }
    expect(STANDARD_PROFILE.colors).not.toBe(DEFAULT_COLORS);
  });
  test('南風原町の用紙は受理された給水図面の実例（A4 縦）。糸満市は表の項目の順番は要確認', () => {
    const h = BUILTIN_PROFILES.find((x) => x.id === 'haebaru')!;
    expect(h.paper).toMatchObject({ size: 'A4', orientation: 'portrait' });
    expect(h.unverified.join(' ')).toContain('最小土被り');
    expect(h.source.title).toContain('赤');
    const i = BUILTIN_PROFILES.find((x) => x.id === 'itoman')!;
    expect(i.unverified.join(' ')).toContain('順番');
  });
});

describe('沖縄市の実際の申請図面に合わせた項目', () => {
  test('formatSlope の per100（3.0/100）', () => {
    expect(formatSlope(0.03, 'per100')).toBe('3.0/100');
    expect(formatSlope(0.033, 'per100')).toBe('3.3/100');
    expect(formatSlope(0.01, 'per100')).toBe('1.0/100');
  });
  test('沖縄市: 公共桝の管底を ±0、表は 地盤高・土かぶり・管底高、100VU、3.0/100、長さ 2 桁、桝の名前は図の上、縮尺 1/200', () => {
    const p = BUILTIN_PROFILES.find((x) => x.id === 'okinawa-city')!;
    expect(p.profileTable.rows.map((r) => r.key)).toEqual(['groundLevel', 'cover', 'invertLevel']);
    expect(p.profileTable.rows.map((r) => r.label)).toEqual(['地盤高', '土かぶり', '管底高']);
    expect(p.profileTable.slopeFormat).toBe('per100');
    expect(p.profileTable.pipeSpecFormat).toBe('diameterFirst');
    expect(p.profileTable.lengthDecimals).toBe(2);
    expect(p.profileTable.datum).toBe('publicInvert');
    expect(p.profileTable.manholeLabel).toBe('above');
    expect(p.profileTable.hScale).toBe(200);
    expect(p.profileTable.vScale).toBe(200);
    expect(p.paper).toMatchObject({ size: 'A4', orientation: 'portrait' });
    expect(p.paper.titleBlockFields).toEqual(['申請地', '申請者', '指定工事店']);
    expect(p.paper.headerFields).toEqual(['受付番号', '水道番号', '縮尺']);
    // 最小勾配は日下協テキストの標準値（実例 2 件の 2.0〜5.4/100 と整合）。手引きでの確認は残す
    expect(p.profileTable.minSlopeByDiameter).toEqual({ 75: 100 / 3, 100: 50, 125: 100 / 1.7, 150: 100 / 1.5 });
    expect(STANDARD_PROFILE.paper.headerFields).toEqual([]);
    expect(p.source.title).toContain('受理');
    expect(p.unverified.join(' ')).toContain('最小勾配');
    expect(p.unverified.join(' ')).not.toContain('表の行');
    expect(p.unverified.join(' ')).not.toContain('用紙');
  });
  test('新しい項目は省略できる（既定: absolute / materialFirst / 3 桁 / table）', () => {
    const r = municipalityProfileSchema.safeParse(STANDARD_PROFILE);
    expect(r.success && r.data.profileTable).toMatchObject({ datum: 'absolute', pipeSpecFormat: 'materialFirst', lengthDecimals: 3, manholeLabel: 'table' });
  });
});

describe('住所から自治体プロファイルを選ぶ（profileForAddress）', () => {
  test('住所に入っている市町村のプロファイルを選ぶ。県名・全角・空白があってもよい', () => {
    expect(profileForAddress('沖縄県豊見城市字高安 123', BUILTIN_PROFILES)).toMatchObject({ city: '豊見城市', profile: { id: 'tomigusuku' } });
    expect(profileForAddress('那覇市おもろまち１－１', BUILTIN_PROFILES).profile?.id).toBe('naha');
    expect(profileForAddress('沖縄県 沖縄市 美里5丁目28-2', BUILTIN_PROFILES).profile?.id).toBe('okinawa-city');
    expect(profileForAddress('島尻郡南風原町字兼城', BUILTIN_PROFILES)).toMatchObject({ city: '南風原町', profile: { id: 'haebaru' } });
  });
  test('「沖縄県」を沖縄市と取り違えない。プロファイルの無い市町村は市町村名だけ返す', () => {
    expect(profileForAddress('沖縄県宜野湾市大山', BUILTIN_PROFILES)).toMatchObject({ city: '宜野湾市', profile: { id: 'ginowan' } });
    expect(profileForAddress('沖縄県うるま市石川', BUILTIN_PROFILES)).toMatchObject({ city: 'うるま市', profile: { id: 'uruma' } });
    expect(profileForAddress('千葉県市原市五井', BUILTIN_PROFILES)).toEqual({ city: '市原市' });
    expect(profileForAddress('', BUILTIN_PROFILES)).toEqual({});
  });
  test('この端末で作ったプロファイル（名前に市町村名）も選べる。名前の長い方を優先', () => {
    const mine = { ...duplicateProfile(STANDARD_PROFILE, '市原市（自作）'), id: 'u1' };
    expect(profileForAddress('千葉県市原市五井', [...BUILTIN_PROFILES, mine]).profile?.id).toBe('u1');
  });
});

describe('住所の市町村名の取り出し（cityOf）: 名前に 市・町・村・郡 を含む市町村', () => {
  test.each([
    ['三重県四日市市諏訪町', '四日市市'], ['石川県野々市市本町', '野々市市'], ['東京都東村山市本町', '東村山市'],
    ['奈良県大和郡山市北郡山町', '大和郡山市'], ['北海道余市郡余市町黒川町', '余市町'], ['山形県東村山郡中山町長崎', '中山町'],
    ['岐阜県郡上市八幡町', '郡上市'], ['福島県郡山市朝日', '郡山市'], ['千葉県市川市八幡', '市川市'], ['神奈川県横浜市中区', '横浜市'],
    ['〒900-0006 沖縄県那覇市おもろまち', '那覇市'], ['沖縄県糸満市西崎町', '糸満市'], ['沖縄県国頭郡東村平良', '東村'],
  ])('%s → %s', (a, c) => expect(cityOf(a)).toBe(c));
  test('東村山市の工事に、村のプロファイル「東村」を当てない', () => {
    const higashi = { ...duplicateProfile(STANDARD_PROFILE, '東村'), id: 'h' };
    expect(profileForAddress('東京都東村山市本町', [higashi]).profile).toBeUndefined();
    expect(profileForAddress('沖縄県国頭郡東村平良', [higashi]).profile?.id).toBe('h');
  });
});

describe('南部水道企業団（南風原町・八重瀬町）の給水図面は受理された実例の体裁', () => {
  test('八重瀬町の住所で八重瀬町のプロファイルが選ばれる', () => {
    expect(profileForAddress('沖縄県島尻郡八重瀬町字東風平1', BUILTIN_PROFILES).profile?.id).toBe('yaese');
    expect(profileForAddress('沖縄県島尻郡南風原町字テスト9', BUILTIN_PROFILES).profile?.id).toBe('haebaru');
  });
  test('A4 縦・受付欄・表題欄（申請地・申請者・指定工事店）・アイソメ', () => {
    for (const id of ['haebaru', 'yaese']) {
      const p = BUILTIN_PROFILES.find((x) => x.id === id)!;
      expect(p.paper.size).toBe('A4');
      expect(p.paper.orientation).toBe('portrait');
      expect(p.paper.headerFields).toEqual(['受付番号', '水道番号', '縮尺']);
      expect(p.paper.titleBlockFields).toEqual(['申請地', '申請者', '指定工事店']);
      expect(p.riser.lineStyle).toBe('isometric');
      expect(p.source.title).toContain('南部水道企業団');
    }
  });
});

test('南風原町の下水道の図面は受理された実物（2026-11-18）の書き方。八重瀬町は未確認のまま', () => {
  const h = BUILTIN_PROFILES.find((x) => x.id === 'haebaru')!;
  expect(h.profileTable).toMatchObject({ hScale: 300, vScale: 300, slopeFormat: 'per100', datum: 'publicInvert', pipeSpecFormat: 'diameterFirst', lengthDecimals: 2, manholeLabel: 'above', downstreamSide: 'left', drainageIsometric: true, manholeText: 'naikeiFuka', manholeLeader: 'slanted', glMarks: 'steps', title: '立面図・縦断面図（展開図）' });
  expect(h.profileTable.rows.map((r) => r.label)).toEqual(['地盤高', '土かぶり', '管底高']);
  expect(h.paper).toMatchObject({ legend: 'box', publicPipeLabel: '町下水道管', titleBlockFields: ['申請地', '申請者', '指定工事店'] });
  expect(h.unverified.join(' ')).not.toContain('体裁');
  expect(BUILTIN_PROFILES.find((x) => x.id === 'yaese')!.unverified.join(' ')).toContain('下水道');
  // 沖縄市は今までどおり
  expect(BUILTIN_PROFILES.find((x) => x.id === 'okinawa-city')!.profileTable).toMatchObject({ manholeText: 'phiH', manholeLeader: 'vertical', glMarks: 'perManhole' });
});

describe('給水の取出しの文言（water）: 実物3邸（2026-12-07 入手）どおり', () => {
  const by = (id: string) => BUILTIN_PROFILES.find((p) => p.id === id)!;
  test('標準は受理された給水平面図の書き方。ほかの自治体は引き継がない', () => {
    expect(STANDARD_PROFILE.water).toMatchObject({ publicPipeLabel: '配水管', intakeStyle: 'nanbu', intakeDefault: { main: { material: 'HIVP', diameter: 75 }, service: 'PE' } });
    expect(BUILTIN_PROFILES.filter((p) => p.water?.intakeStyle === 'nanbu').map((p) => p.id).sort()).toEqual(['haebaru', 'standard', 'yaese']);
  });
  test('schema: water は省略可。waterOf の既定は 市配水管・meterNote 空', () => {
    expect(municipalityProfileSchema.safeParse(STANDARD_PROFILE).success).toBe(true);
    expect(waterOf({ ...STANDARD_PROFILE, water: undefined })).toEqual({ publicPipeLabel: '市配水管', meterNote: [] });
    const r = municipalityProfileSchema.safeParse({ ...STANDARD_PROFILE, water: { publicPipeLabel: '町配水管', meterNote: ['量水器{d}mm'] } });
    expect(r.success && r.data.water?.publicPipeLabel).toBe('町配水管');
  });
  test('うるま市プロファイル（タニ邸の実物）', () => {
    const uruma = by('uruma');
    expect(uruma.name).toBe('うるま市');
    expect(waterOf(uruma).publicPipeLabel).toBe('市配水管');
    expect(meterNoteLines(uruma, 20)).toEqual(['G型伸縮止水栓20mm', '量水器20mm(壁埋込型)', '逆止弁付ｼﾓｸ20mm', 'ｸﾞﾛｰﾌﾞﾊﾞﾙﾌﾞ20mm']);
    expect(meterNoteLines(uruma, 25)).toEqual(['G型伸縮止水栓25mm', '量水器25mm(壁埋込型)', '逆止弁付ｼﾓｸ25mm', 'ｸﾞﾛｰﾌﾞﾊﾞﾙﾌﾞ25mm']);
  });
  test('糸満市（上地邸の実物）', () => {
    expect(meterNoteLines(by('itoman'), 20)).toEqual(['逆止弁付ｼﾓｸ20mm', '量水器20mm', '止水栓20mm', '(壁埋込型)']);
    expect(waterOf(by('itoman')).publicPipeLabel).toBe('市配水管');
  });
  test('八重瀬町・南風原町（南部水道企業団。大底邸の実物）は 町配水管', () => {
    for (const id of ['yaese', 'haebaru']) {
      expect(waterOf(by(id)).publicPipeLabel).toBe('町配水管');
      expect(meterNoteLines(by(id), 25)).toEqual(['逆止弁付シモク25', '量水器25㎜', '伸縮止水栓25㎜', '壁埋込']);
    }
  });
  test('住所から うるま市 が選ばれる', () => {
    expect(profileForAddress('うるま市与那城屋慶名1292-1', BUILTIN_PROFILES).profile?.id).toBe('uruma');
  });
});
