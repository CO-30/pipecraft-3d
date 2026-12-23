# 配置図の BM の書き方の違いと KBM 基準の高さを読む — 実装計画

**Goal:** 配置図の BM の書き方「設計GL±0=BM+950」（南風原町の実物）「設計GL:KBM+150」（上地邸の実物）を読み、「KBM+300」のような BM 基準の高さを設計 GL 基準に直して敷地の高さに入れる。

**Architecture:** `readBm(text)`（siteRead.ts、純関数）で 3 つの書き方を読む。`readSite` で BM 基準の高さを集め、bm が分かったときだけ `gl = v − bm` で levels に足す。取込の報告に BM と直した数を出す。

## Global Constraints
- 既存の「BM+550=GL±0」の読みと報告の文（「BM は GL−550」）を変えない
- 基準の関係が書いていない BM 基準の高さは使わない（推測しない）
- 「BM=汚水桝天端」は高さではないので読まない

## Review Focus
1. 全角・空白入り（「設計 GL ± 0 ＝ ＢＭ ＋ ９５０」）→ 読む
2. マイナス記号（−・-）→ 同じに読む
3. 基準の文が無い「KBM+300」→ 使わない
4. 「BM=汚水桝天端」→ 読まない
5. 凡例の中の文字 → 数えない（既存の inLegend）

### Task 1: readBm と KBM の高さ（siteRead.ts / siteRead.test.ts / assemble.ts / planRead.test.ts）
