# 残りの窓にもフォーカス移動 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 現場の取込・立面（外壁）・壁の写真・外壁の写真 の 4 つの窓にも、既存の `useDialogFocus`（開いたら中へ、Tab は中で回る、閉じたら元のボタンへ）を付ける。

**Architecture:** 既存の窓と同じ形（外枠 `.modal-back` に `ref={dlgRef} role="dialog" aria-modal="true" aria-label=…`）。フック本体は変えない。testid・外側を押して閉じる は変えない。

**Tech Stack:** React / Vitest (jsdom) / Playwright

## Global Constraints
- 既存機能を壊さない（testid・クリックで閉じる動作はそのまま）
- 言葉は初めての人にも分かるもの（aria-label は窓の見出しと同じ言葉）

## Review Focus
- 外壁の窓の上に「外壁の写真」の窓が重なったとき、Tab は上の窓だけで回り、閉じたら下の窓の「写真」ボタンへ戻る
- 壁が消えて壁の写真の窓が自動で閉じたとき、戻り先が無くてもエラーにならない（フック既存の動作）

### Task 1: 4 つの窓にフックを付ける
**Files:** Modify `src/ui/SiteImportDialog.tsx`, `src/ui/ElevationDialog.tsx`, `src/ui/WallPhotoDialog.tsx`, `src/ui/ElevationView.tsx`（写真の窓は小さな部品 `ElevPhotoDialog` に切り出してフックを使う）。Test: `src/ui/dialogFocusRest.test.tsx`
- [ ] 失敗するテスト: 各窓を開く前のボタンにフォーカス→開くと窓の中にフォーカス・role=dialog・aria-modal=true→閉じるとボタンへ戻る（現場の取込・立面・壁の写真）
- [ ] 失敗を確認 → 実装 → 合格を確認
- [ ] 全単体・型チェック・E2E → コミット
