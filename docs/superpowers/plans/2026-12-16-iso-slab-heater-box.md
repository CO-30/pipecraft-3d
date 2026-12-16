# 給水立面図（アイソメ）の床貫通マーク・給湯器の箱 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（定期の自動開発。この場で実装し、最後に独立レビュー）

**Goal:** 給水立面図（アイソメ）に、上の階の床を管が貫く所の黒い楕円（スラブ貫通マーク）と、給湯器の 3D の箱を実物どおり描く。

**Architecture:** `buildIsometric`（src/model/isometric.ts）が給水の図のときだけ `slabMarks`（貫通点の投影座標）と、給湯器の点に `ports`（接続口の投影座標）を足す。描画は `drawIsometric`（src/export/isoSheet.ts）で、文字を置く前に描き placer に登録する。凡例に「床貫通」の行（図に出ているときだけ）。

**Spec:** プロジェクト資料「実物3邸10枚の徹底分析」§4「2階立上りの床貫通点は黒楕円」「給湯器・エコキュートは3D箱で描き」。

## Global Constraints
- 給水の図（kind 'water'）だけ。排水の図・平面図は変えない
- 床の高さは各階の elevation（いちばん下の階は除く）。値は工事データから（作り物を描かない）
- 白黒で見える: 楕円は黒の塗り、箱は線
- 文字は LabelPlacer。マーク・箱は placer.block で文字よけ。noOverlap（全自治体）を守る
- 保存データは変えない（IsoModel は描画用で保存しない）

## Review Focus
- 立て管が床の高さの点で 2 本に分かれている → 1 つだけ描く（下からの管の端を数え、上へ出る管は数えない）
- 床の高さちょうどを横に走る管 → 描かない
- 1 階建て → 何も増えない（凡例の行も出ない）
- 給湯器の接続口が 1 つしか図に無い → 既定の幅の箱
- 排水の図 → 何も増えない

### Task 1: モデル（slabMarks・給湯器の ports）
- Test: `src/model/isometric.slab.test.ts`（2 階建ての立て管 1 本→1 つ・座標は isoProject(床の高さ)、床の点で分かれた立て管→1 つ、床の高さの横管→0、1 階建て→0、排水→0、給湯器の ports が 2 点）
- Implement: `IsoModel.slabMarks?: { x: number; y: number }[]`、`IsoPoint.ports?: { x: number; y: number }[]`
- 判定: 区間の z の min < 床 − 1 かつ max ≥ 床 − 1。点は区間を床の高さで内分。モデル座標を mm で丸めて重複を除く

### Task 2: 描画と凡例
- Test: `src/export/isoSheet.slab.test.ts`（2 階建てで「床貫通」が凡例に出る・黒塗りの楕円 poly がある、1 階建てで出ない、給湯器の箱の poly がある、全自治体で重なり 0）
- Implement: 楕円（横 3.2mm・縦 1.6mm の 16 角形、黒塗り）、箱（前面の下辺＝接続口の左右、奥行き 1.5mm・高さ 4mm の線）

### Task 3: E2E・レビュー・記録・PR・公開
