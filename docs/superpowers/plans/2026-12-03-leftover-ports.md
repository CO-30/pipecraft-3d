# 自動でつないでも残る口 Implementation Plan

> **For agentic workers:** superpowers:executing-plans（Native）

**Goal:** 申請の手順「自動でつなぐ」で、まとめてつないでも口が残ったら、ボタンを「残りの口へ」（1 か所ずつ図面で見せ、配管の道具にする）にし、「このまま次へ」で次の工程へ進めるようにする。

**Architecture:** model/guide.ts の ShinseiCtx に connectSkipped、ShinseiStep に leftover（残りの口の数）。「このまま次へ」は端末の設定（prefs.connectSkip: 工事ID → 残してよい口のキー一覧）に覚える。今の残りがすべてその一覧に入っていれば済み。新しく残った口が出たらまた止まる。工事データ（doc）は変えない。場所へ寄せるのは store.locateInPlan（PR #169）。

## Global Constraints
- 保存データ（doc）を変えない。書類センターの「つながっていない」の注意はそのまま出す（このまま進めても消さない）
- 既存の testid（guide-do・guide-current）を残す

## Review Focus
- 残りの口が 1 つ直ると、残りはまだ「このまま」の一覧に入っている → 済みのまま
- 新しい器具を置いて新しい口が残る → また「自動でつなぐ」の工程に戻る
- 別の工事の「このまま」は効かない（工事ID ごと）
- 2 階の器具の口 → 階を切り替えて見せる
- 「残りの口へ」を続けて押すと次の口へ回る

### Task 1: guide.ts（純関数）— leftover・connectSkipped・文
### Task 2: inspection.unconnectedPorts に portId、prefs.connectSkip、GuideBar の「残りの口へ」「このまま次へ」
### Task 3: E2E（サンプル工事で口を 1 つ残して、残りの口へ→このまま次へ）
