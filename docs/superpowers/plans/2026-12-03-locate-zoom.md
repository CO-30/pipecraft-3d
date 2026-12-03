# 「図面で見る」で場所へ寄せる Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（定期作業のため Native で実行）

**Goal:** 書類センターの「図面で見る」・積算の要確認の「図面で選ぶ」を押したら、平面図をその配管・マス・器具へ寄せる（中央に置き、小さすぎれば拡大）。3D だけの表示・立面図の表示なら平面図の見える表示へ切り替える。

**Architecture:** 純関数 `focusPoint(doc, sel)`（drainLocate.ts）と `focusView(view, size, p, minScale)`（新規 src/ui/planFocus.ts）。ストアに一時の `planFocus {x,y,seq}` と `locateInPlan(loc)`（階・道具・選択・立面を閉じる・planFocus を一度に）。PlanView は planFocus.seq の変化で寄せる。Editor は planFocus.seq の変化で 3D だけなら 2D/2D+3D へ。保存データ（doc）は変えない。

**Tech Stack:** React, zustand, Vitest, Playwright

## Global Constraints
- 保存データの互換を変えない（planFocus はストアの表示用の一時値。doc に入れない）
- 既存の testid・動き（外へ出たら寄せる）を残す
- 縮小はしない（今より大きく見ているなら倍率はそのまま）

## Review Focus
- もう消えた配管（target が無い）→ 何もしない（null）
- 同じ所を 2 回押す → 2 回目も寄せる（seq を増やす）
- 立面図を開いている → 平面図へ戻る
- 器具（fixture）の注意 → 器具の位置へ寄せる
- PlanView の表示がまだ無い（初回表示前）→ 寄せずに落ちない

### Task 1: 純関数
- Create `src/ui/planFocus.ts`: `focusView(view: ViewT, size: {w,h}, p: Vec2, minScale = FOCUS_SCALE): ViewT`（FOCUS_SCALE = 0.12 px/mm）。p が画面中央に来る。scale = max(view.scale, minScale)、上限 2
- `focusPoint(doc, sel): Vec2 | null` を drainLocate.ts に（node=pos、segment=中点、fixture=x,y、無ければ null）
- Test: `src/ui/planFocus.test.ts`

### Task 2: ストアと画面
- store: `planFocus: { x: number; y: number; seq: number } | null`、`locateInPlan(loc: Locate): boolean`
- DocCenterDialog.locate・EstimateScreen.go を locateInPlan に
- PlanView: planFocus.seq の effect で `setView(focusView(...))`
- Editor: planFocus.seq の effect で 3D だけなら切替
- Test: store の単体テスト、E2E（書類センター→図面で見る で 3D から 2D、拡大）
