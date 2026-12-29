# 給水の取出し（配水管・分水栓・引込・メーター注記枠）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 給水平面図に、実物どおりの配水管・サドル分水栓・引込管・メーター部材の注記枠を自動で描く（自治体プロファイルで文言を切替）。

**Architecture:** 位置は工事データから自動で決める（量水器の器具 → 最寄りの道路中心線）。描けない条件では一切描かない（作り物を書かない）。文言は `MunicipalityProfile.water` に持たせ、うるま市プロファイルを新設。

**Tech Stack:** TypeScript / zod / Vitest / Playwright。描画は既存の Sheet ops + LabelPlacer。

**Spec:** `docs/superpowers/specs/2026-12-07-water-intake-design.md`

## Global Constraints

- 内部単位 mm。文字は LabelPlacer（固定座標で足さない）。`noOverlap.test.ts` で重なり 0。
- 省略可のデータだけ足す（古い保存はそのまま読める。schema 往復テスト必須）。
- 無いものを作って描かない: 量水器・境界・道路中心線（幅員）が揃わなければ取出しは描かない。
- 文言は実物と一字一句同じ（スペック参照。半角カナ含む）。
- main に直接コミットしない。ブランチ `feat/water-intake`。

## Review Focus

- 道路が 2 本以上（角地）: 量水器から最短の中心線を選ぶこと → Task 3 のテストに含める。
- 量水器が境界の外・道路の向こう側にある異常データ: 線は描くが NaN・無限大を出さない → Task 3。
- 幅員未入力（widthGuess のみ）: center が無い → 描かず、SitePanel に理由 → Task 3・5。
- メーター口径が 13/25 のとき注記枠の「20」が口径に置き換わる → Task 1・4。
- 竣工図（asBuilt）でも同じに描ける（lengthOf とは独立） → Task 4 のテスト。

---

### Task 1: 自治体プロファイルに water（配水管の呼び・メーター注記）

**Files:** Modify `src/model/municipality.ts` / Test `src/model/municipality.test.ts`

**Produces:** `waterOf(profile): { publicPipeLabel: string; meterNote: string[] }`（water 省略時 `{ publicPipeLabel: '市配水管', meterNote: [] }`）、`meterNoteLines(profile, diameter: number): string[]`（`{d}` を口径で置換）、プロファイル `uruma`（名前「うるま市」）。

- [ ] 1. 失敗するテスト: schema が water を受ける／省略可。`waterOf(STANDARD_PROFILE).publicPipeLabel === '市配水管'`。`meterNoteLines(uruma, 20)` が `['G型伸縮止水栓20mm', '量水器20mm(壁埋込型)', '逆止弁付ｼﾓｸ20mm', 'ｸﾞﾛｰﾌﾞﾊﾞﾙﾌﾞ20mm']`、`meterNoteLines(uruma, 25)` は 25mm。八重瀬 `['逆止弁付シモク25', '量水器25㎜', '伸縮止水栓25㎜', '壁埋込']`（d=25）。糸満 `['逆止弁付ｼﾓｸ20mm', '量水器20mm', '止水栓20mm', '(壁埋込型)']`。南風原=八重瀬と同文言。`waterOf(yaese).publicPipeLabel === '町配水管'`
- [ ] 2. 実装: `waterSchema = z.object({ publicPipeLabel: z.string().default('市配水管'), meterNote: z.array(z.string()).default([]) })` を `municipalityProfileSchema` に `water: waterSchema.optional()` で追加。テンプレートは `{d}` 置換（`G型伸縮止水栓{d}mm` など）。`uruma` プロファイルを `municipal({...})` で新設（source: 2026-12-07 入手のうるま市で受理された給水申請図面 実例、NANBU_WATER と同じ paper/riser、unverified に排水側未確認）。糸満・南風原・八重瀬に water を追記
- [ ] 3. `npx vitest run src/model/municipality.test.ts` 合格 → コミット `feat: 自治体プロファイルに給水の取出しの文言（うるま市を追加）`

### Task 2: 工事データ site.waterIntake

**Files:** Modify `src/model/doc.ts`, `src/model/schema.ts` / Test `src/model/schema.test.ts`

**Produces:** `SiteSettings.waterIntake?: { main?: { material: string; diameter: number }; service?: { material: 'HI' | 'SUS' | 'PE' }; tapOffset?: number }`

- [ ] 1. 失敗するテスト（schema.test.ts の既存の往復に倣う）: waterIntake あり・なしの保存→読み込みで同値。壊れた waterIntake（diameter が文字）はその項目だけ捨てて読み込みは通る（north と同じ `.catch(undefined)`）
- [ ] 2. doc.ts の型・schema.ts の siteSchema に追加（省略可）
- [ ] 3. `npx vitest run src/model/schema.test.ts` 合格 → コミット

### Task 3: 取出しの自動計算 model/waterIntake.ts

**Files:** Create `src/model/waterIntake.ts` / Test `src/model/waterIntake.test.ts`

**Consumes:** `roadLines`（site.ts）、`SiteSettings`。
**Produces:** `resolveIntake(doc: Doc): { tap: Vec2; meter: Vec2; roadEdge: number; center: [Vec2, Vec2]; main: { material: string; diameter: number }; service: { material: string; diameter: number }; serviceLenMm: number } | { reason: string }`。main 既定 `{ material: 'HIVP', diameter: 50 }`、service.material 既定 'HI'、service.diameter＝量水器につながる給水管の最大口径（waterCallouts と同じ決め方。無ければ 20）。

- [ ] 1. 失敗するテスト: (a) 量水器＋境界＋幅員ありの道路 → tap が中心線上・serviceLenMm=tap↔meter の距離。(b) 道路 2 本なら近い方。(c) 幅員なし → reason「道路の幅員」。(d) 量水器なし → reason「量水器」。(e) tapOffset で辺に沿ってずれ、中心線の端で止まる。(f) meter が道路の向こうでも NaN なし
- [ ] 2. 実装（点→線分の最近点。tap は center 線分上にクランプ）
- [ ] 3. `npx vitest run src/model/waterIntake.test.ts` 合格 → コミット

### Task 4: 給水平面図に描く

**Files:** Modify `src/export/waterPlanSheet.ts` / Test `src/export/waterPlanSheet.test.ts`, `src/export/noOverlap.test.ts`

**Consumes:** Task 1 `waterOf`/`meterNoteLines`、Task 3 `resolveIntake`。

- [ ] 1. 失敗するテスト: 取出しが決まる工事で ops に (a) 中心線の黒線＋端の斜線 2 組 (b) 文字 `市配水管`・`HIVPφ50`（うるま以外の既定も同じ）・八重瀬プロファイルなら `町配水管` (c) `サドル分水栓` と `HIVP50×20`（下線＝text の下の line） (d) 赤の引込線と `HI20×5.1` 形式（長さは m、小数 2 桁・末尾 0 は 1 桁） (e) meterNote ありのとき枠 rect と 4 行、`量水器20mm` の単独行は無い。(f) 描けない工事（幅員なし）では上のどれも無い。(g) asBuilt の title でも描ける
- [ ] 2. 実装: 1 階（first）の描画の中で resolveIntake。凡例に `waterOf(profile).publicPipeLabel`（黒実線）の行を取出しがあるとき追加。waterCallouts は meterNote があるとき量水器の行を省く（引数 or profile を渡す）
- [ ] 3. noOverlap.test.ts の給水の現場に取出し（境界・道路・量水器）を足し、全自治体で重なり 0
- [ ] 4. `npx vitest run src/export/waterPlanSheet.test.ts src/export/noOverlap.test.ts` 合格 → コミット

### Task 5: SitePanel に取出しの入力

**Files:** Modify `src/ui/SitePanel.tsx` / Test `src/ui/SitePanel.test.tsx`

- [ ] 1. 失敗するテスト: 境界＋道路＋量水器の工事で「取出し（分水栓）」欄が出る。配水管の管種を DIP・径 75 に変えると store の site.waterIntake.main が {material:'DIP',diameter:75}。引込を SUS に変えると service.material。描けないとき理由の文（「道路の幅員を入れると〜」）
- [ ] 2. 実装（既存の敷地欄のパターンに合わせ、undo が効く store の更新を使う）
- [ ] 3. `npx vitest run src/ui/SitePanel.test.tsx` 合格 → コミット

### Task 6: 全体テスト・E2E

- [ ] 1. `npx tsc -b` / `npx vitest run`（全体）合格
- [ ] 2. e2e の site または shinsei spec に 1 本: 敷地＋道路＋量水器を作り申請図面を開くと給水平面図に「サドル分水栓」が出る（3 端末）。`npx playwright test e2e/<対象>.spec.ts`
- [ ] 3. lint 警告が増えていないこと → コミット

### Task 7: 独立レビュー・記録・PR

- [ ] 1. reviewer subagent（別モデル）で独立レビュー → Critical/Important は修正
- [ ] 2. `docs/progress/log/2026-12-07-feat-water-intake.md` を新規作成（記録の書式は近いログに倣う）。test-evidence にスクリーンショット
- [ ] 3. push・PR 作成。`git merge origin/main` で最新を取り込み mergeable_state が dirty でないこと
