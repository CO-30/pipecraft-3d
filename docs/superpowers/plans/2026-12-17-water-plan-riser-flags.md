# 給水平面図の上下の階への立て管の旗記号 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（定期の自動開発。この場で実装し、最後に独立レビュー）

**Goal:** 給水平面図で、上下の階へ通る立て管の位置に旗記号（赤い三角）と「2階／PB13」を描き、上の階の平面にも同じ旗で対応させる。

**Architecture:** 純関数 `waterRisers(doc)`（src/model/waterRisers.ts）が、つながった縦の給水・給湯管をまとめて、下の端と上の端の階・位置・管種口径を返す。`renderWaterPlanSheet` が下の階の平面に「上の階の名前／管種口径」、上の階の平面に「下の階の名前／管種口径」を旗記号の横に置く（LabelPlacer）。凡例に旗の行（図に出ているときだけ）。

**Spec:** プロジェクト資料「実物3邸10枚の徹底分析」§3-8「2階がある場合: 立上り点に旗記号（赤三角）＋『2階⏎PB13』。2階平面を同じ紙面の別区画に描き、同じ旗記号で対応させる」

## Global Constraints
- 給水平面図だけ。立面図・排水平面図は変えない。保存データは変えない
- 旗は黒でも見える塗りの三角＋竿（白黒印刷で見分けられる）
- 文字は LabelPlacer。旗は placer.block。全自治体で重なり 0
- 階の名前は工事データの floor.name（作り物を書かない）

## Review Focus
- 床下から 1 階の器具へ上がる立て管（同じ階の中）→ 旗を描かない
- 縦の管が床の点で 2 本に分かれている → 1 本の立て管として 1 組
- 3 階まで上がる立て管 → 下の階に「3階」、上の階に「1階」。間の階は旗だけ
- 給水と給湯が同じ位置で別々に上がる → 別々の立て管（つながっていない）
- 1 階建て → 何も増えない

### Task 1: waterRisers（src/model/waterRisers.ts・test）
### Task 2: 給水平面図に旗と文字・凡例（waterPlanSheet.ts・test・noOverlap）
### Task 3: E2E・レビュー・記録・PR・公開
