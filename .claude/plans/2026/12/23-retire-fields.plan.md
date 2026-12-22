---
kind: plan
status: approved
codex_session: なし
codex_rounds: 0
approved_at: 2026-12-23
---

# 試用中のカスタム項目をやめ、新しく書き込めないようにする

## 要点

- 記録に自分用の項目を足す機能（`/sphica:fields` と、trace の `field_defs`・`fields`）をやめる。0.8.0 で出す
- 新しい項目と値は保存できなくなる。`/sphica:fields` と MCP ツール `fields` は無くなる
- すでに値がある DB では、今までどおり検索・全文表示・forget の対象になる
- DB の表、revision（14）、ほかの記録・検索・配信は変えない。更新時の移行も無い
- 表を消すのは別の変更にする。次に schema を変えるときに合わせ、その前に持ち主へもう一度確かめる

## 持ち主の決定

- 使われていないのでやめる（2026-12-23）
- 先に書き込みを止めるリリースを出し、表は持ち主に確かめてから消す（2026-09-29 の決定 u65、2026-12-23 に再確認）

## 目的

使われていない機能の保存・説明・コマンドを外し、保守する範囲を減らす。終わった状態では、`field_defs` か `fields` を含む保存が断られ、`fields` というコマンドもツールも無い。

## 対象外

- `field_def` と `unit_field` の表・索引・トリガーの削除（revision を上げる移行が要る。別の変更）
- 見直しの条件を利用者に聞く機能と、時期が来た条件を知らせる機能（調べた結果、作らないと決めた）

## 前提

- 項目の定義は 0 件。`fields` ツールの返答と、doctor の Projects が sphica の 1 件だけであることで確認（2026-12-23、このPCのみ）
- ほかの利用者の DB に項目があるかは未検証（利用状況を集めていないため調べる手段が無い）
- 書き込みの入口は `record_save`（`server/src/record.ts`）だけ。harvest と glean は項目を断る（同 390 行付近）
- 読む側は `server/src/search.ts`、`read.ts`、`forget.ts`、`audit-quotes.ts`
- 保存の型は strict なので、欄を外せば `field_defs` と `fields` は知らないキーとして保存全体が断られる
- pre-commit は、package の入力を変える最初のコミットでバージョンの更新を求める
- Codex は持ち主のプランで動かないため、計画の議論に使っていない

## 方針

- 保存: `record.ts` から項目の型、検査、`insertInto` を外す。`extract.ts` の context の項目一覧と、自動 trace 用の検査も外す。`glean.ts` の空の `fieldDefs` も外す
- 権限: `db-write.ts` の ingest が書ける表から `field_def` と `unit_field` を外す。forget の権限は残す
- 語彙: `FIELD_TYPES` は使う側が無くなれば `knowledge.ts` から外し、`scripts/check-pairs.mjs` の対も外す。`check-architecture.mjs` の表の一覧も合わせる
- 読む側は変えない。そのテストは、保存経路の代わりに owner の接続で行を直接入れて続ける
- コマンド: `plugin/skills/fields/`、`server/src/fields.ts`、`mcp.ts` の `fields` を消す
- 文書: trace・harvest・glean の Skill、README と `docs/features.md` の日英から項目の説明を消す。ROADMAP の「採用しなかったもの」に #196 を足す

## 採った案と棄却した案

- 採用: 書き込みとコマンドを止め、読む側と表は残す。棄却: 表まで一度に消す（移行が要り、持ち主が表の前に確かめると決めている）
- 採用: 読む側を残す。棄却: 読む側も今外す（値を持つ DB があれば、見えないのに残る文章になり、forget でも消し残る）
- 採用: 0.8.0。棄却: 0.7.1（コマンドと MCP ツールが無くなるので、修正だけの番号では伝わらない）

## 手順

- S1: 保存経路と ingest の権限を外し、trace・harvest・glean の説明を合わせる
- S2: `/sphica:fields` と MCP ツールを外し、利用者向けの文書を合わせる

## 完了条件

- A1: `caffeinate -i mise exec -- bun run verify` → 終了コード 0
- A2: `rg -n "field_defs|sphica:fields|fieldsText" server/src plugin/skills README.md README.ja.md docs` → 0 件
- A3: `git diff main -- db/` → 差分なし
- A4: `node <展開した梱包>/dist/mcp.js` → 一時の HOME で tools/list を送ると、`fields` が無く、ほかのツールは 0.7.0 と同じ
- A5: `node <展開した梱包>/dist/mcp.js` → 0.7.0 が項目と値を保存した一時 DB で、read と search に値が出る。同じ DB の forget で値も消える

## リスク

- 項目を使っている人がいる → 値は検索と全文表示で見える。リリースノートに終了と理由を書く
- 更新前から開いているセッションの古い Skill が項目付きで保存する → 保存が断られ、何も書かれない。項目を外して保存し直せる

## 未解決

なし

## 変更履歴
