# 申請書の入力画面に「空欄のまま印刷」の印 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（定期作業のため Native で実行）

**Goal:** 申請書の入力画面で、空のままだと申請書に空欄で印刷される欄に印を付け、件数を上に出す（今は「📂 提出書類一式」の理由だけ）。

**Architecture:** 必須の欄の判定は `src/forms/required.ts` に 1 か所だけ置く（共通の欄 REQUIRED も docCenter.ts からここへ移す）。新しい純関数 `blankPrintedFields(set, values)` が「印を付ける欄の id → 理由」を返し、ShinseiForms.tsx はそれを読むだけ。書類センターの理由の文は変えない。

**Tech Stack:** React / TypeScript / Vitest / Playwright

## Global Constraints
- 自治体の基準を決めつけない（文言は「空欄のまま印刷されます」の事実だけ）。値を埋めない
- 白黒で見分けられる（色だけでなく文字「未入力」と記号）
- 保存データ・出力する書類は変更なし。書類センターの文言・判定は変えない（回帰テスト）

## Review Focus
- ids が複数の規則（申込者の氏名=applicantName/ownerName、アパートの世帯数）: 様式にある最初の欄だけに印。どれかが入れば消える
- when 条件（使用者が「別」、その他、臨時給水「有り」）の切り替えで印が出たり消えたりする
- 南部＋南風原の組み合わせ（nanbu と sewer の両方の規則）、沖縄市（water と sewer）
- 工事予定期間の逆転は「至」の欄に印（未入力とは別の文）
- 空白だけの値は未入力扱い（既存の blank と同じ）

### Task 1: blankPrintedFields（required.ts）
- Test: src/forms/required.test.ts に追加。`blankPrintedFields(set, v): Map<string, string>`
  - 沖縄市の空の値 → siteAddress・applicantName（様式にある方）・waterWorkKind・sewerConnection などが入る
  - applicantName に値 → 消える。userSame='別' で userName が入る
  - workFrom > workTo → workTo の理由が「「自」より前」
- docCenter.ts は REQUIRED を required.ts の COMMON_REQUIRED から読む（文言そのまま）

### Task 2: 入力画面の印（ShinseiForms.tsx）
- 欄のラベルに `<span class="badge warn" data-testid="blank-<id>">未入力</span>`（title に理由）、上に `data-testid="forms-blank-count"` で「⚠ 空欄のまま印刷される欄が n 個あります（「未入力」の印）」
- Test: shinseiForms.test.tsx に、印が出る・入れると消える
- E2E: shinsei.spec に件数の表示を確認 1 つ
