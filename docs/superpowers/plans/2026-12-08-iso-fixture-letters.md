# 給水立面図（アイソメ）の器具英字 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans（定期作業のため Native で実行）

**Goal:** 糸満市・八重瀬町の様式で、給水立面図の器具に A, B, C…、量水器に W、ヘッダーに X、サドル分水栓に Z を付ける。

**Architecture:** 自治体プロファイル `water.fixtureLetters?: boolean`（省略＝付けない）。`buildIsometric()`（給水）が `IsoPoint.letter` を決め、`isoSheet.ts` が名前の前に「A 洗面器」の形で書き、凡例の下に記号の説明を 1 行足す。

**Spec:** Claude プロジェクト資料「実物3邸10枚の徹底分析」§4・§7（器具英字: うるま=なし、糸満=あり、八重瀬=あり）

## Global Constraints
- 既存の図（うるま・南風原・沖縄市・標準・排水の図）は一切変えない（letter なし）
- 保存データ互換: 自作プロファイルに fixtureLetters が無くても読める（optional）
- 文字は LabelPlacer で置く。noOverlap に糸満の取出し＋英字ケースを足し重なり 0
- 申込書の器具欄との連動は様式（実物）が無いので作らない → 必要な資料に書く

## Review Focus
1. 器具が 22 個を超える → V の次は AA, AB…（W/X/Y/Z を器具に使わない）
2. ヘッダーが給水・給湯の 2 つ → どちらも X
3. 量水器が無い／取出し未設定 → W・Z を付けない（点が無い）
4. バルブ（止水栓）の点 → 英字なし（文字を書かない方針のまま）
5. 並び順は工事データの順（object の順）に依存しない → 階の高さ→図の左から→上から

### Task 1: モデル（isometric.ts・municipality.ts）
- Test: `src/model/isometric.letters.test.ts` — 糸満で A..・W・X・Z、うるまで letter なし、23 個目が AA、順序が器具の登録順に依存しない
- 実装: `fixtureLetterSeq(i)`、`buildIsometric` の最後で割当て
### Task 2: 描画（isoSheet.ts）＋ noOverlap
- Test: `isoSheet.letters.test.ts` — SVG に「A 」で始まる器具名と凡例の説明行、うるまに無い。noOverlap に糸満ケース
### Task 3: E2E（site.spec の取出しテストに糸満を足す）・記録
