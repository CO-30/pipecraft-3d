# 図面の位置合わせ（いろは通り芯・配置図・道路）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 実物の PDF 一式（いろは番付・凡例の無い配置図）で、2階・配置図・公共ます・メーターが入り、外周が閉じる。
**Architecture:** `planRead` の純粋関数に読み方を足す（既存の読み方を先に試し、だめなときだけ新しい読み方）。UI は変えない。
**Tech Stack:** TypeScript / Vitest
**Spec:** docs/superpowers/specs/2026-11-29-site-road-align-design.md

## Global Constraints
- 既存の読み方・既存テストの結果を変えない（X1・Y1 の図面、凡例のある配置図、基礎伏図のある外周）
- 保存データの形を変えない
- 画面の文は初めての人にも分かる言葉

## Review Focus
- 階段の段番号（1〜16 が横一列）を通り芯と取り違えない → Task 1 のテスト
- 配置図の候補が 2 つ拮抗（モジュールずれ）なら合わせない → Task 2 のテスト
- 凡例のある配置図では従来どおり記号で読む（文字の読み方を混ぜない） → Task 3 のテスト
- 外周をつなぐ目安が無いとき（配置図も基礎も無い）は従来どおり → Task 4 は既存テストで確認
- 建物の中の短い独立壁（腰壁など）は捨てない（建物の外 300mm より離れたものだけ） → Task 4 のテスト

---

### Task 1: いろは番付の通り芯
**Files:** Modify `src/model/planRead/sheet.ts`（`readGrid` の後に `readKanaGrid`, `irohaNumber`）; Test `src/model/planRead/kanaGrid.test.ts`
**Produces:** `readKanaGrid(texts: PText[]): Grid | null`, `irohaNumber(s: string): number | null`; `readGrid` は X/Y が無いとき `readKanaGrid` を返す
- [ ] テスト: い〜ほ（横、間隔 25pt）＋1〜4（縦、間隔 25pt）→ xs 5本・ys 4本; 階段の 1〜11（横、間隔 6pt）が混ざっても ys は縦の数字; カタカナ「イロハ」も読む; いろはが縦なら xs が数字
- [ ] 実装・テスト通過・コミット

### Task 2: 配置図を長い線で合わせる
**Files:** Modify `src/model/planRead/siteRead.ts`（`alignSiteByLines`）, `assemble.ts`（alignSite が null のとき 1 階平面図のページで試す）; Test `src/model/planRead/siteAlign.test.ts`
**Produces:** `alignSiteByLines(site: VectorPage, k: number, plan: VectorPage, planT: ToWorld): ToWorld | null`
- 線は同じ向き・同じ線上（30mm）・すき間 600mm 以内をつないで 1500mm 以上だけ。各 400 本まで（長い順）
- 候補: 平行な線の端点の組の差（100mm 単位の票）上位 40 → 縦線で dx、横線で dy を ±200mm・5mm 単位で詰める
- 点数: 平面図の長い線が配置図の線（平行・25mm 以内）に重なる長さ。縦・横とも 3m 以上重なり、合計 8m 以上、500mm 以上離れた次の候補の 1.25 倍以上
- [ ] テスト: 平面図の線を (12000,−19000) ずらして配置図にし雑音の線を足す → ずれを ±10mm で当てる; 建物と関係ない配置図 → null
- [ ] 実装・テスト通過・コミット

### Task 3: 凡例の無い配置図の物・前面道路
**Files:** Modify `siteRead.ts`（`readSite` に凡例が無いときの文字読み、`SiteRead.road?: { p: Vec2; width?: number }`）, `assemble.ts`（found に道路の向き）; Test `src/model/planRead/siteRead.test.ts` に追加
- 「汚」1 文字 → 40pt 以内に「既設」「公共」を含む文字があれば publicSewage、無ければ manholeSewage（位置は「汚」）
- 「量水器」「水道メーター」（括弧付き可）→ waterMeter。20pt 以内の「W」「WM」の文字があればその位置
- 「前面道路」→ road.p、「幅員：5.00ｍ」→ width 5000
- assemble: 道路の位置を建物の中心から見て「図面の上・下・左・右」で found に「前面道路（幅員 5.00m）は家の上側」
- [ ] テスト: 上の 3 つ＋凡例があるときは文字の「汚」を数えない
- [ ] 実装・テスト通過・コミット

### Task 4: 外周（独立した小さな壁を捨てる・配置図の外形でつなぐ）
**Files:** Modify `assemble.ts`, `closeOutline.ts`（`closeOutline(ext, foot, opts?: { near?: number; maxLeg?: number })`）; Test `closeOutline.test.ts`・`planRead.test.ts` に追加
- 壁を読んだ直後: 長さ 1200mm 以下・両端がほかの壁から 150mm 以上離れ・ほかの壁の範囲の外へ 300mm 以上出ている壁を捨てる
- 外周の順番: 基礎で閉じる（既存）→ 配置図を合わせる → まだ閉じていなければ配置図の縦横の長い線（建物の範囲 +500mm の中）を目安に `{ near: 160, maxLeg: 4200 }` で閉じる
- [ ] テスト: 窓の記号の枠（建物の外 900mm の 700×160 の帯）は壁にならない; 南面 4.5m の切れ目と北西の入り隅が、目安の線でつながる
- [ ] 実装・テスト通過・コミット

### Task 5: 細かい点
**Files:** `fixtureGuess.ts`（「U.B」「U・B」→ UB）, `assemble.ts`（立面図・断面図が 1 枚も無ければ階ごとの高さの注意を出さず、まとめの 1 文に階の高さを入れる）; tests
- [ ] テスト・実装・コミット

### Task 6: 確かめ・公開
- [ ] 実物で読み取り（手元の bench、図面はコミットしない）→ 2階・配置図・公共ます・メーター・外周・自動でつなぐ を確認、結果を test-evidence に
- [ ] `npm test`・`npm run lint`・`npm run build`・`npx playwright test`
- [ ] 独立レビュー（別モデル）→ 指摘を直す
- [ ] 記録 `docs/progress/log/2026-11-29-feat-iroha-grid-site-align.md`、PR、main を取り込み、マージ、公開を確認
