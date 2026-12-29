# 「自動でつなぐ」のお知らせを件数の一文から Implementation Plan

> **For agentic workers:** 定期作業（無人）。executing-plans で自分で実行する。

**Goal:** 「汚水・水・湯をまとめてつなぐ」の後のお知らせの先頭に、件数中心の短い一文（例「まとめてつなぎました（案）: 排水 6 本・給水 4 本・お湯 2 本。水理計算: 適当。排水の注意 2 件」）を置く。スマホの 2 行表示でまず結果が分かるように。

**Architecture:** 純関数 `connectHeadline(prev: Network, next: Network, opts)` を `src/model/connectHeadline.ts` に。新しく増えた配管を系統（排水=sewage/drain・給水=water・お湯=hotWater・通気=vent）ごとに数える。store の autoConnectAll は見出しを先頭に置き、詳しい文（r.summary・元に戻す…）はその後ろにそのまま残す。水理計算の判定と排水の注意の件数は見出しに移し、後ろで重ねて言わない（「📂 提出書類一式で場所へ移動・直し方」の案内は後ろに短く残す）。

**Tech Stack:** TypeScript, zustand, Vitest, Playwright

## Global Constraints
- store の notice の形（文字列）は変えない。工事データ・保存とは関係しない
- 既存の文（「元に戻す 1 回で全部戻せます」「公共汚水マス」「給水」「止水栓」「通気弁」「ヘッダーでつなぎました」「水理計算: 適当|不適当」）は全文の中に残す（E2E・単体テストが見ている）
- 0 本の系統は書かない。数えるものが無いときは「まとめてつなぎました（案）」だけ

## Review Focus
- 不適当のときの「水理計算書で口径の提案を」の案内が消えないこと
- 水理計算ができなかった（error）とき → 見出しは「水理計算: できませんでした」
- 給水をつながなかった（r.supplies=0）とき → 水理の言葉を出さない
- 既存の配管（つなぐ前からある）を数えない
- 新しいマスの数（r.newManholes）

### Task 1: 見出しの関数と store
**Files:** Create `src/model/connectHeadline.ts`, Test `src/model/connectHeadline.test.ts`, Modify `src/state/store.ts`（autoConnectAll）, Test `src/state/notes.store.test.ts`
- Produces: `connectHeadline(prev: Network, next: Network, o: { manholes?: number; verdict?: string; issues?: number }): string`
- [ ] テスト: 系統ごとの本数・0 本は出さない・既存は数えない・マス・水理・注意の件数・何も無いとき
- [ ] store のテスト: notice が「まとめてつなぎました（案）: 」で始まり、「水理計算」は 1 回だけ、「元に戻す 1 回で全部戻せます」を含む
- [ ] 失敗を確かめる → 実装 → 合格 → コミット
