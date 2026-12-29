# 配置図の真北の矢印から方位を読む — 実装計画

> For agentic workers: superpowers:executing-plans（このセッションで自分が実装）

**Goal:** 図面一式の取込で、配置図の「真北」「N」の矢印から真北の向き（紙の上から時計回りの度）を読み、工事の `site.north` に入れる（申請の平面図の方位記号が手入力なしで出る）。

**Architecture:** 純関数 `readNorth(page)`（`src/model/planRead/northRead.ts`）→ `readSite` の結果 `north` → `assemble` の `SiteResult.north`（配置図は回転なしで合わせるので角度はそのまま）→ `applySite` で `site.north` が未設定のときだけ入れる。取込の報告に「約 N°、建物 ▸ 敷地で確かめて」を出す。

**Spec:** 実物 3 邸分析 §1「方位: 真北マーク（矢印＋「真北」）」、00_概要「次にやること」

## Global Constraints
- 既存機能を壊さない・保存データ互換（`site.north` は既存の項目、スキーマ変更なし）
- 手で入れた方位は上書きしない
- 読めないときは何も入れない（推測で埋めない）

## Review Focus
1. 「■北側 5m+1.25*L」など北を含む別の文字 → 矢印とみなさない
2. 文字の近くの線 1 本だけ（矢じり・横棒・丸がない） → 読まない
3. 矢印が丸の中を通る形（Jw_cad の方位記号） → 読む
4. 下向き・横向き（180°・90°・270°） → 正しい角度
5. 手で入れた方位がある工事に取込 → 上書きしない

### Task 1: readNorth（northRead.ts / northRead.test.ts）
- `readNorth(page: VectorPage): { deg: number; tip: Vec2 } | undefined`
- 文字: NFKC・空白除去で `真北|N|北|NORTH` に一致
- 軸: 長さ max(1.5h,4pt)〜30h、一端（先）が文字の中心から 3h 以内、もう一端はそれより len/2 以上遠い
- 形の確認: 先から 0.2len 以内に端がある別の線（矢じり）／軸と 45° 以上で交わる線（横棒）／軸の中点のまわりに短い線 8 本以上（丸）のどれか
- 候補が複数なら確認できた形の数が多い→先が文字に近い順。角度は整数に丸め 0〜359

### Task 2: 取込に入れる（siteRead.ts・assemble.ts・siteApply.ts）
- `SiteRead.north?`、`SiteResult.north?`（2 枚目の配置図は先に読めた値を優先）
- 報告: `配置図: 真北の矢印から方位を読みました（紙の上から時計回りに約 N°）。「建物 ▸ 敷地」で確かめられます`
- `applySite`: `doc.site.north === undefined` のときだけ入れる
- E2E: 取込後に方位記号が出る既存の取込テストがあればそこで確かめる
