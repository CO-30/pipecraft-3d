# 残りの窓を Escape で閉じる Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（自動開発・Native）

**Goal:** 航空写真の取り込み・立面図で配管を描く・写真から窓ドア・外壁の写真を敷く の 4 つの窓を Escape キーで閉じる。

**Architecture:** `useDialogFocus(onEscape?)` に任意の引数を足す。既にある窓の重なり（stack）で「いちばん上の窓」だけが Escape を受ける。document の keydown 1 本で処理し、処理したら stopPropagation（window に付いた建物の道具の行の Esc などへ二重に届かない）。

**Tech Stack:** React / TypeScript / Vitest（jsdom）/ Playwright

## Global Constraints
- 既存の窓の動き（フォーカス・Tab・閉じたら戻る・外側タップ）を変えない。引数なしの呼び出しは今までどおり（Escape で何もしない）
- 入力欄（input・textarea・select・contenteditable）の中、日本語の変換中（isComposing）、ほかの処理が既に止めた（defaultPrevented）Escape では閉じない（打った文字を失わない。HelpDialog と同じ考え）
- 保存データ・testid は変えない

## Review Focus
- 窓が 2 枚重なったとき（立面図の窓の上に外壁の写真の窓など）は上だけ閉じる → テスト
- 入力欄で Escape → 閉じない → テスト（航空写真の検索欄）
- 変換中の Escape → 閉じない → テスト
- 窓が閉じたら元のボタンへフォーカスが戻る → テスト
- 引数なしの窓（既存）の上で Escape → 何も起きない（既存テストが通る）

### Task 1: useDialogFocus に onEscape
**Files:** Modify `src/ui/useDialogFocus.ts`; Test `src/ui/useDialogFocus.test.tsx`
- [ ] 失敗するテスト: 上だけ閉じる／入力欄・変換中は閉じない／引数なしは閉じない
- [ ] 実装: stack の要素ごとに最新の onEscape を Map（WeakMap<HTMLElement, {current}>）で持つ
- [ ] 合格を確認

### Task 2: 4 つの窓に付ける
**Files:** `SiteImportDialog.tsx`・`ElevationDialog.tsx`・`WallPhotoDialog.tsx`・`ElevationView.tsx`（ElevPhotoDialog）; Test `src/ui/dialogFocusRest.test.tsx`
- [ ] 失敗するテスト: 各窓で Escape → 閉じて opener へフォーカス
- [ ] `useDialogFocus(onClose)` に変える
- [ ] 単体・型・E2E（PC・iPhone・Android）
