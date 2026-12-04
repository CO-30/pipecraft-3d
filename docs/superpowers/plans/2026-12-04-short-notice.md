# 長いお知らせを短く（スマホ） Implementation Plan

> **For agentic workers:** 定期作業（無人）。executing-plans で自分で実行する。

**Goal:** 「自動でつなぐ」の後などの長いお知らせが、スマホで図面と手順ガイドを隠さないよう、はじめは 2 行だけ見せ「詳しく」で全文を開く。

**Architecture:** `src/ui/Notice.tsx` に Notice を切り出す（Editor.tsx から移す）。全文は DOM に残し（既存の E2E の toContainText を壊さない）、狭い画面（max-width: 899px = `.app.narrow` と同じ境目）だけ CSS の line-clamp で 2 行に。長い文（`isLongNotice`: 60 文字超）のときだけ「詳しく」ボタン（aria-expanded）。開いたら自動で消さない。お知らせが変わったら閉じた状態に戻る。

**Tech Stack:** React, zustand, Vitest + Testing Library, Playwright

## Global Constraints
- store の `notice: string | null` の形は変えない（保存データに関係しない）
- ✕ で閉じる動きは今のまま。白黒でも分かる文字のボタン（「詳しく ▾」「たたむ ▴」）
- PC（幅 900px 以上）は今と同じ全文表示（ボタンも出さない）

## Review Focus
- 開いている間に新しいお知らせが来た → 閉じた状態から（新しい文の 2 行）
- 開いて読んでいる間に自動で消えない（タイマー止める）／たたむと再び自動で消える
- トーストは pointer-events: none → ボタンは押せること（auto）
- 短い文（60 文字以下）にはボタンを出さない
- 「詳しく」が ✕ と重ならない

### Task 1: Notice の切り出しと「詳しく」
**Files:** Create `src/ui/Notice.tsx`, Modify `src/ui/Editor.tsx`, `src/App.css`, Test `src/ui/notice.test.tsx`, E2E `e2e/autoconnect.spec.ts`
- Produces: `export function Notice(): JSX.Element | null`, `export function isLongNotice(text: string): boolean`
- [ ] テスト: 短い文 → ボタン無し／長い文 → 「詳しく」(aria-expanded=false)、押すと true・全文クラス `open`／長く開いたまま 12 秒経っても消えない／notice が変わると閉じる
- [ ] 失敗を確かめる → 実装 → 合格
- [ ] E2E（iPhone・Android エミュ）: サンプル工事で自動でつなぐ → お知らせの高さが 2 行程度（<= 64px）・「詳しく」で高くなる。PC はボタン非表示
- [ ] コミット
