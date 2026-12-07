# 給水立面図（アイソメ）に取出し（配水管・サドル分水栓・引込・注記枠）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 給水立面図に、実物どおり 配水管（黒・切断記号・「市配水管/HIVPφ50」）・サドル分水栓・引込（赤・HI20×実長）・メーター部材の注記枠・凡例の配水管行を自動で描く。

**Architecture:** `buildIsometric()`（water）で `resolveIntake()` が決まり、量水器が図に出ているときだけ、量水器の投影点から見栄えの長さ（NO SCALE）で引込・配水管の線と分水栓の点を足す。長さの文字だけ実長。描画は既存の drawIsometric のラベル機構（LabelPlacer）に乗せる。

**Spec:** `docs/superpowers/specs/2026-12-07-water-intake-design.md`（実物の書き方）＋ Claudeプロジェクト資料「実物3邸10枚の徹底分析」§4

## Global Constraints
- 量水器・境界・幅員が揃わなければ一切足さない。排水の図（kind='drain'）には足さない
- 文字は LabelPlacer。noOverlap「重なり 0」維持（全自治体）
- 既存の保存・既存テストを壊さない。竣工図（lengthOf）でも動く

## Review Focus
- 量水器はあるが配管がつながっていない（points に量水器が出ない）→ 足さない → Task 1
- 分水栓とメーターの xy が同じ（引込の向きが零ベクトル）→ NaN を出さず道路と直角の向きで描く → Task 1
- spread（間隔ならし）で量水器が動いても、引込は量水器の投影点から出る → Task 1
- 注記枠ぶん図の領域が狭くなっても、タイトル・凡例と重ならない → Task 2 の noOverlap
- 排水立面図・既存の給水立面図（敷地なし）が 1 ピクセルも変わらない → Task 1/2 の「足さない」テスト

### Task 1: IsoModel に取出しを足す（model/isometric.ts）
**Files:** Modify `src/model/isometric.ts` / Test `src/model/isometric.intake.test.ts`（新規）
**Produces:** `IsoLine` に `publicMain?: true`。`IsoPoint` に `tapping?: true; sub?: string`。`IsoModel` に `intake?: { serviceDiameter: number }`。
- [ ] 1. 失敗するテスト: (a) 境界＋幅員つき道路＋量水器の headerHouse → lines に `publicMain` 1 本（label ''・黒用）と引込（label `HI20×3.25`・system water）、points に `tapping`（label 'サドル分水栓'、sub 'HIVP50×20'）、`intake.serviceDiameter===20`、bounds が取出しの端点を含む。(b) 敷地なし → どれも無し・intake undefined。(c) kind='drain' → 無し。(d) 量水器の節点が図に無い（量水器に管なし）→ 無し。(e) tap と量水器の xy が同じでも NaN なし
- [ ] 2. 実装: buildIsometric の末尾（bounds 計算の前）で追加。引込の描画長は max(全体の幅・高さ)×0.35（1200〜8000 に丸め）、配水管はその 0.9 倍を分水栓の両側に、向きは isoProject の実方向（零なら道路と直角）
- [ ] 3. `npx vitest run src/model/isometric.intake.test.ts` 合格 → コミット

### Task 2: 描画（export/isoSheet.ts）
**Files:** Modify `src/export/isoSheet.ts` / Test `src/export/isoSheet.test.ts`（あれば追記、無ければ新規）, `src/export/noOverlap.test.ts`
**Consumes:** Task 1 のフラグ、`waterOf`/`meterNoteLines`（municipality）
- [ ] 1. 失敗するテスト: renderIsoSheet（うるま・取出しあり）に (a) 文字 市配水管・HIVPφ50・サドル分水栓・HIVP50×20・HI20×3.25 (b) 注記枠 4 行（G型伸縮止水栓20mm…）の rect＋text (c) 凡例に 市配水管 行（八重瀬は町配水管）。(d) 取出しなしの図は従来と同じ文字集合
- [ ] 2. 実装: publicMain は黒 0.5＋端の切断斜線＋2 行ラベル（サドル分水栓の点は丸＋斜線記号）。注記枠は renderIsoSheet で headerBottom の下・右寄せ（waterPlanSheet と同じ箱）。凡例 rows に追加（箱の幅 40 に入らない長文は無いので幅そのまま）
- [ ] 3. noOverlap.test の給水アイソメを withLot（取出しあり）に変え、全自治体で重なり 0。`npx vitest run src/export/isoSheet.test.ts src/export/noOverlap.test.ts src/export/waterPlanSheet.test.ts` 合格 → コミット

### Task 3: 全体テスト・E2E・独立レビュー・記録・PR
- [ ] 1. `npx tsc -b`・`npx vitest run` 全体合格。lint 警告増なし
- [ ] 2. E2E: site.spec の取出しテストに「立面図（展開図）にもサドル分水栓が出る」を 1 アサーション追加、site.spec 3 端末合格。全体 E2E
- [ ] 3. 独立レビュー（別モデル）→ Critical/Important 修正 → `docs/progress/log/2026-12-07-feat-water-intake-iso.md` → push・PR・mergeable 確認
