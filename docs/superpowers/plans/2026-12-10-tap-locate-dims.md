# 分水栓の位置出し（三斜・境界寸法）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（定期の自動開発。この場で実装し、最後に独立レビュー）

**Goal:** 給水平面図に、サドル分水栓の位置出し（うるま市=境界からの寸法、糸満市=既設汚水枡からの三斜距離）を実物どおり自動で描く。

**Architecture:** 位置出しの計算は純関数 `src/model/tapLocate.ts`（参照点と距離だけを返す）。描画は `src/export/waterPlanSheet.ts` の取出しブロックに追加し、文字は LabelPlacer で置く（重なり 0 を守る）。方式は自治体プロファイル `water.tapLocate`（'offset' | 'tri'。省略＝描かない。実物が無い自治体に作り物を描かない）。

**Tech Stack:** TypeScript、Vitest。値は全て工事データの実測（図形から計算）。未確認の決め方は unverified に記載。

**Spec:** プロジェクト資料「実物3邸10枚の徹底分析_申請図面の作図仕様_2026-12-07.md」§3-3・§7・§9.1（分水栓の位置出し: 方式と参照点・距離）

## Global Constraints
- 寸法値の書式は実物どおり: 境界からの寸法は mm カンマ区切り（例 2,600）、三斜は m（例 5.4m・4.25m）
- 文字は labelLayout（LabelPlacer）で置く。固定座標で文字を足さない。noOverlap テスト（全自治体）で重なり 0
- 工事データに無いものを描かない: 三斜の参照点（汚水ます）が 2 点未満なら境界からの寸法に切り替える（それも無理なら描かない）
- 既存機能・保存データ互換を壊さない（スキーマは optional 追加のみ）

## Review Focus
- 分水栓が道路境界の端の外（投影が辺の外）に出たとき: 寸法は辺の端点から測り、負の値を書かない → tapLocate.test で座標を端の外にしたケース
- 参照点（汚水ます）が分水栓と同じ位置（距離 0）のとき: 0.0m を書かずその点を飛ばす → tri のテストに距離 0 の点
- 既設の汚水ますが無く新設だけのとき: 新設の汚水ますでも三斜は成り立つ（実物は既設だが、無ければある物を使う。既設を優先）→ tri のテストで優先順
- tapLocate 未設定の自治体（南風原町など）: 何も増えない → waterPlanSheet テストで ops 差分なし
- 道路に幅員が無く intake 自体が無い工事: 位置出しも描かない（resolveIntake が reason を返すので自然に満たす）

---

### Task 1: 純関数 resolveTapLocate

**Files:**
- Create: `src/model/tapLocate.ts`
- Test: `src/model/tapLocate.test.ts`
- Modify: `src/model/municipality.ts`（water に `tapLocate: z.enum(['offset','tri']).optional()`、itoman='tri'・uruma='offset'、両者の unverified に「分水栓の位置出しの書き方（受理された実物 1 件から）」）

**Interfaces:**
- Consumes: `resolveIntake` の `Intake`（tap・roadEdge）、`roadLines(bnd, road)`、`doc.fixtures`（isManhole・params.existing）
- Produces:
```ts
export type TapLocate =
  | { kind: 'offset'; corner: Vec2; foot: Vec2; alongMm: number; depthMm: number }
  | { kind: 'tri'; refs: { p: Vec2; distMm: number }[] }; // 2〜3 点
export function resolveTapLocate(doc: Doc, intake: Intake, method: 'offset' | 'tri'): TapLocate | undefined;
```
  - offset: 道路境界の辺（intake.roadEdge）の近い方の端点 corner → 辺上の垂線の足 foot までの距離 alongMm、foot → tap の距離 depthMm
  - tri: 汚水系のます（manholeSewage・manholeTrap・manholeInvert・publicSewage）のうち分水栓に近い順 3 点（既設 params.existing を優先、距離 <1mm は除外）。2 点未満なら offset に切り替え、それも作れなければ undefined

- [ ] Step 1: 失敗するテストを書く（正方形の敷地・辺 0 が道路・量水器、offset の along/depth の値、端の外、tri の距離・既設優先・0 距離除外・2 点未満の切替）
- [ ] Step 2: テストが失敗することを確認（`npx vitest run src/model/tapLocate.test.ts`）
- [ ] Step 3: 実装（resolveTapLocate）
- [ ] Step 4: テスト合格を確認
- [ ] Step 5: コミット

### Task 2: 給水平面図に描く

**Files:**
- Modify: `src/export/waterPlanSheet.ts`（取出しブロック `if (first && intake)` 内で描画）
- Test: `src/export/waterPlanSheet.test.ts` に追加、`src/export/noOverlap.test.ts` は既存の全自治体ケースで担保

**Interfaces:**
- Consumes: Task 1 の `resolveTapLocate`、`waterOf(profile).tapLocate`
- Produces: 図上の細い灰の寸法線（offset: 辺沿い＋垂線の 2 本、端は短い斜線）・文字「2,600」。tri: 参照点→分水栓の細線（破線）と「5.4m」。線は placer.blockSeg、文字は later+around

- [ ] Step 1: 失敗するテスト（uruma: カンマ区切り mm の文字が 2 つ・糸満: m の文字が参照点ぶん・南風原町: 文字なし）
- [ ] Step 2: 失敗を確認
- [ ] Step 3: 実装
- [ ] Step 4: `npx vitest run src/export/waterPlanSheet.test.ts src/export/noOverlap.test.ts` 合格
- [ ] Step 5: tsc・lint・単体全部 → コミット

### Task 3: E2E と記録

- [ ] Step 1: 既存の site/intake の E2E（site.spec）に位置出しの確認を 1 つ追加（うるま→糸満の切替で文字が変わる）か、既存テストが画面に出ない申請図面のみなら単体で足りることを確認して記録に書く
- [ ] Step 2: E2E 3 端末 → 全体 E2E
- [ ] Step 3: 独立レビュー（別モデル subagent）→ 指摘修正
- [ ] Step 4: docs/progress/log/2026-12-10-auto-tap-locate-dims.md を新規作成
- [ ] Step 5: PR → mergeable 確認 → main マージ → gh-pages 公開
