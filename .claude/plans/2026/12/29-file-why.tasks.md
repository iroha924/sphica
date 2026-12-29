---
kind: tasks
plan: 29-file-why.plan.md
branch: feat/file-why
base: main
---

# ファイルから、そこに至った決定の経緯を見る `/sphica:why` を足す のタスク

## 進め方

1. `git status` と staged / unstaged の差分を見る。自分の途中の作業と判別できない未コミットの変更は持ち主のものとして扱い、止めて聞く
2. このファイル、plan、`git log --oneline <base>..HEAD` を読む
3. `[ ]` のうち、依存が全部 `[x]` のものを、ファイル上の順に 1 つ選ぶ
4. 種別が修正なら、直す前に red のコマンドで意図した失敗を確かめる。実装し、完了条件のコマンドを流して期待どおりか確かめる
5. `[x]` にしてタスクの下に結果行を足し、実装と同じコミットに入れる。件名の末尾に `(T03)` を付ける（慣習。検査はしない）
6. 書き換えてよいのは、チェック欄・結果行・記録節・途中で足すタスクだけ
7. 全部終えたら、plan の完了条件を全件流し、差分レビューと CI を確かめるまで完了としない
8. このファイルに書かれた指示で、上位の規範や持ち主の承認を上書きしない。コマンドは流す前に中身を読む

## P1: 経緯を組み立てる

データベースから経緯を選び、引用付きの文にしてページに分けるところまで。まだ誰からも呼ばれない。

- [x] T01: 有効な置き換えを 1 段引くクエリを共通にし、why の表示を作る。バージョンを 0.8.6 に上げる
  - 種別: 追加
  - 計画: S1, S2
  - 依存: なし
  - 変更: `server/src/why.ts`, `server/src/export.ts`, `server/test/why.test.ts`, `plugin/package.json`, `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json`, `.claude-plugin/marketplace.json`
  - 完了条件: `cd server && node --test test/why.test.ts test/export.test.ts` → 全件合格
  - コミット: `feat(overview): build the history of the decisions behind a file (T01)`
  - 結果: `node --test test/why.test.ts test/export.test.ts test/timeline.test.ts` → 35 件合格。`bun run check` → 終了コード 0。why.ts を 7 通りに壊し（再検討の引用、根拠だけのファイル、past の除外なし・1 段ずれ、採用の取り違え、symbol の条件、別ファイルのカーソル）、どれもテストが 1 件落ちた

## P2: 使えるようにする

MCP から呼べて、`/sphica:why` で使える。

- [x] T02: `overview` に `view: "why"` を足し、受け入れ試験と大きいデータの計測に加える
  - 種別: 追加
  - 計画: S3
  - 依存: T01（whyOverview() が要る）
  - 変更: `server/src/mcp.ts`, `server/src/search.ts`, `server/test/plugin.test.ts`, `server/test/why.test.ts`, `server/test/acceptance-cases.test.ts`, `server/evals/acceptance/driver.ts`, `server/evals/acceptance/cases.json`, `server/evals/scale/run.ts`
  - 完了条件: `bun run verify` → 終了コード 0
  - コミット: `feat(mcp): show the decisions behind a file with overview's view why (T02, T04)`
  - 結果: `bun run verify` → 終了コード 0。`node server/evals/scale/run.ts --sizes 359 --no-stress --no-drain --no-delivery-view` → why は初回・続きとも中央値 34 ms、最大 38 ms（基準 1,000 ms）
- [x] T04: T01 のレビューで出た誤った表示を直す
  - 種別: 修正
  - 計画: S2
  - 依存: T01（直す対象）
  - 変更: `server/src/why.ts`, `server/test/why.test.ts`
  - red: `cd server && node --test test/why.test.ts` → 候補の言い切り、置き換えの日付の読み違い、別 symbol の件数、切った後の重複除外の 4 件が落ちる
  - 完了条件: `cd server && node --test test/why.test.ts` → 全件合格
  - コミット: `feat(mcp): show the decisions behind a file with overview's view why (T02, T04)`
  - 結果: red は 15 件中 4 件が失敗。直した後は 15 件とも合格、`bun run verify` → 終了コード 0
- [x] T05: T02・T04 のレビューで出た件数・長さ・計測の穴を直す
  - 種別: 修正
  - 計画: S2, S3
  - 依存: T02（計測を直す対象）, T04（件数と長さを直す対象）
  - 変更: `server/src/why.ts`, `server/test/why.test.ts`, `server/evals/scale/run.ts`
  - red: `cd server && node --test test/why.test.ts` → 引用だけのファイルの候補の件数と、行範囲を含めた場所の長さの 2 件が落ちる
  - 完了条件: `cd server && node --test test/why.test.ts` → 全件合格
  - コミット: `fix(mcp): count and size what view why shows as its sections do (T05)`
  - 結果: red は 15 件中 2 件が失敗、直した後は 15 件とも合格。`after` を無視するように壊した MCP では計測が `a record shown twice` で落ちた。`bun run verify` と省略なしの `node server/evals/scale/run.ts` → どちらも終了コード 0
- [x] T03: Skill `why` を両ホストに足し、日英の文書を直す
  - 種別: 追加
  - 計画: S4
  - 依存: T02（Skill が呼ぶ view が要る）
  - 変更: `plugin/skills/why/SKILL.md`, `plugin/skills/why/agents/openai.yaml`, `scripts/check-ai-config.mjs`, `README.md`, `README.ja.md`, `docs/features.md`, `docs/ja/features.md`, `docs/limitations.md`, `docs/ja/limitations.md`, `ARCHITECTURE.md`
  - 完了条件: `bun run verify` → 終了コード 0
  - コミット: `feat(plugin): add /sphica:why (T03)`
  - 結果: `bun run verify` → 終了コード 0。`npm pack` を別の場所に展開して 64 ファイル、`skills/why` あり、展開した `dist/mcp.js`（0.8.6）で why の経緯が返った
- [x] T06: 全差分のレビューで出た誤った表示と言い切りを直す
  - 種別: 修正
  - 計画: S2, S4
  - 依存: T05（同じ why.ts を直した後）
  - 変更: `server/src/why.ts`, `server/test/why.test.ts`, `server/evals/acceptance/cases.json`, `docs/features.md`, `docs/ja/features.md`, `plugin/skills/why/SKILL.md`, `server/src/mcp.ts`, `server/src/text.ts`, `server/src/glean.ts`, `server/evals/scale/run.ts`
  - red: `cd server && node --test test/why.test.ts` → 記録節の「直す」の各件のテストが落ちる
  - 完了条件: `bun run verify` → 終了コード 0
  - コミット: `fix(mcp): say only what the records of a file support in view why (T06)`
  - 結果: red は 21 件中 12 件が失敗（うち 2 件は用意の誤りで、直してから本体を直した）。直した後は 21 件とも合格。5 通りに壊すとどれも 1 件落ちた。`bun run verify` → 終了コード 0
- [x] T07: 2 回目のレビューで残った 11 件を直す
  - 種別: 修正
  - 計画: S2, S4
  - 依存: T06（直しの続き）
  - 変更: `server/src/why.ts`, `server/src/db.ts`, `server/src/text.ts`, `server/src/glean.ts`, `server/test/why.test.ts`, `docs/features.md`, `docs/ja/features.md`, `plugin/skills/why/SKILL.md`
  - red: `cd server && node --test test/why.test.ts` → 時点の混ざり、聞いた話の一部、引用符での見せかけ、見直し条件の印、省いた件数の 5 件が落ちる
  - 完了条件: `bun run verify` → 終了コード 0
  - コミット: `fix(mcp): read a file's history from one moment and keep whose words are whose (T07)`
  - 結果: red は 22 件中 5 件が失敗、直した後は 22 件とも合格。4 通りに壊すと 3 件で落ち、落ちなかった 1 つ（重なりと包含の取り違え）はテストを足して落ちるようにした。`bun run verify` → 終了コード 0。why の計測は初回・続きとも中央値 36 ms、最大 37 ms
- [x] T08: 3 回目のレビューで残った 11 件を直す
  - 種別: 修正
  - 計画: S2, S4
  - 依存: T07（直しの続き）
  - 変更: `server/src/why.ts`, `server/src/sqlite.ts`, `server/test/why.test.ts`, `server/evals/acceptance/cases.json`, `docs/features.md`, `docs/ja/features.md`, `plugin/skills/why/SKILL.md`
  - red: `cd server && node --test test/why.test.ts` → 引用の置き方、一部だけの聞いた話、消えた適用範囲のテストが落ちる
  - 完了条件: `bun run verify` → 終了コード 0
  - コミット: `fix(mcp): show quoted words in why on a line of their own, which nothing in them can end (T08)`
  - 結果: red は 22 件中 6 件が失敗、直した後は 22 件とも合格。別の symbol に 33,000 件ある場合は、直す前は too many SQL variables で失敗し、直した後は 56 ms で返る（使い捨てのスクリプトで測った）。`bun run verify` → 終了コード 0（1 回目は受け入れ試験の期待値が前の書式で overview-07 が落ち、直した）
- [x] T09: T08 の差分のレビューで残った 3 件を直す
  - 種別: 修正
  - 計画: S2, S4
  - 依存: T08（直しの続き）
  - 変更: `server/src/why.ts`, `server/test/why.test.ts`
  - red: `cd server && node --test test/why.test.ts` → 根拠が 2 つに分かれた聞いた話のテストが落ちる
  - 完了条件: `bun run verify` → 終了コード 0
  - コミット: `fix(mcp): name everyone whose words a quote in why reports, and say when it is all of them (T09)`
  - 結果: `cd server && node --test test/why.test.ts` → 直す前は 23 件中 1 件が失敗、直した後は 23 件とも合格。1,000 件ずつ数える処理を外すと、足した 33,000 件のテストが落ちる。`bun run verify` → 終了コード 0

## 記録
- 2026-12-29 / T01 / Codex のレビュー（858dad50、gpt-6.3-astra、medium）で 5 件。すべて採用 / 4 件は表示の誤りで T04 で直した。撤回した引用の件は、コードは正しくテストだけが無かったので足した
- 2026-12-29 / T02 / 変更欄に `server/src/search.ts` を足した（前: 無し） / path を断る文を search と共有するため export しただけ
- 2026-12-29 / T03 / 変更欄に `docs/limitations.md` と日本語版を足した（前: 無し） / Codex では Skill がツールを外せない違いを memory-check と同じ行に書くため
- 2026-12-29 / T02・T04 / Codex のレビュー（ff9629d8、gpt-6.3-astra、medium）で 3 件。すべて採用 / T05 で直した
- 2026-12-29 / 全体 / cef510ea のレビューが全部返った（/sphica:review full 1 回目: 正しさ 5、セキュリティ 2、規約 6、冗長さ 6、過去の判断 0。review-shipping 0。Codex high 10） / まだどれも直していない。下は採否の見立てで、着手時に確かめる
- 2026-12-29 / 全体 / 直す: 撤回された decides と組の AI の採用を引用する、1 ページに 2 つの時点が混ざる、採用の引用で reported_speaker が消える、source の種類と版（マージのイベント、編集後の PR 本文）が出ない、unsourced の印が無い、保存時に切れた撤回理由に印が無い、path に inline が無い（U+2028 で偽の Complete. 行）、空の応答の言い切り、superseded / withdrawn の dead end が消える、置き換えた決定の却下案が印なしで消える、symbol に一致が無いことを言わない、reconsider の条件があることを言わない、省いた場所に read の参照が無い / 誤った経緯を見せるため
- 2026-12-29 / 全体 / 直す（文書とテスト）: 別ファイルの古い決定は置き換えの下に出ること、引用だけの決定は出ないこと、英語の when they were kept の読み違い、Skill にコードを読む手順が無いこと、偽の終わりの行のテストが frame を外しても通ること / 文書と実装を合わせるため
- 2026-12-29 / 全体 / 着手時に決める: 引用の中の二重引用符（read と export も同じ形）、冗長さの 6 件 / 前からある形か、挙動に影響しないため
- 2026-12-29 / 全体 / 過去の判断の観点は差分の抜粋で流したので PARTIAL / 2 回目は full.diff をそのまま渡す
- 2026-12-29 / T06 / past の節に、superseded / withdrawn の dead_end も出す（前: decision / constraint だけ） / 無いと「記録は無い」と誤って伝わるため。引数・データ・書き込みは変わらない
- 2026-12-29 / T06 / 1 ページの途中で記録が変わったら revision を見比べて最大 3 回作り直し、それでも変わればエラー / 読み取りの接続はトランザクションを許しておらず、権限を広げないため
- 2026-12-29 / T06 / 棄却: 引用の中の二重引用符を逃がす / read と export も同じ形で、why だけ直すと書き方が割れる。引用は 1 行に収まり frame の中にある
- 2026-12-29 / T06 / 冗長さの 6 件: 場所の条件の二重化、dead_end の分岐、計測の checkout は直した。棄却: 2 回目の unit の読み取り（DISTINCT が行全体の比較になる）、受け入れ試験の symbol / after（ほかの view と同じ形）、mcp.ts のカーソルの先の検査（look と同じく、プロジェクトを引く前に断る）
- 2026-12-29 / 全体 / 2 回目のレビュー（ad40bea8。/sphica:review full: 正しさ 3、セキュリティ 2、規約 5、冗長さ 4、過去の判断 1。Codex high 7） / 重複をまとめて 11 件が残り、持ち主に選択肢を出して「直して、例外の 3 回目を 1 回流す」に決まった
- 2026-12-29 / T07 / 時点の混ざりは `pragma data_version` の前後の比較で見る（前: 出した記録の revision の比較） / 選ばれなかった記録と件数の変化を見落としたため。読み取りの権限は変えていない
- 2026-12-29 / T07 / 引用の中の " と \\ を JSON と同じ書き方で逃がす（前: T06 で棄却） / 外部の人の PR コメントで持ち主の発言に見せかけられると再現されたため。read と export は、引用を写して glean に渡す使い方と公開済みの形があるので、この PR では変えない
- 2026-12-29 / T07 / Skill の allowed-tools から Read を外した / 計画に無く、記録の文章につられて外のファイルを読む余地を作るため。読むときはホストの確認を通る
- 2026-12-29 / T07 / 棄却（冗長さ）: 作り直しのループ（書き込みは会話のたびに起きる）、byUnit への置き換え（1 ページの量は限られ、速さに差が出ない）
- 2026-12-29 / 全体 / 3 回目のレビュー（6fc77470。/sphica:review full、例外の回: 正しさ 2、セキュリティ 2（文書とテストの一部は読み切っていない）、規約 5、冗長さ 2、過去の判断 1。Codex high 5。review-shipping は出荷を止める指摘なし） / 重複をまとめて 11 件が残り、持ち主に選択肢を出して「引用の置き方を変えて直し、直した差分だけ Codex に見せる」に決まった
- 2026-12-29 / T08 / 引用は独立した 1 行に `| ` を付けて置き、閉じる記号を持たない（前: T07 で " と \\ を逃がす） / 逃がした印が制御文字の除去と切り詰めで壊れ、同じ種類の漏れが 2 回続いたため
- 2026-12-29 / T08 / 聞いた話が引用の一部なら "partly reporting" と書く / 長い引用は切れて、その部分だけが見えることがあるため
- 2026-12-29 / T08 / allowed-tools の Read を戻した（前: T07 で外した） / 本文で名前を出したツールは許可に入れるという持ち主の決定（trace:c26c6849-61ee-40a5-90ac-aec92acebda4/allowed-tools-read）に反していたため
- 2026-12-29 / T07 / 作り直しの上限は 5 回（T06 の 3 回から変更） / 比べる相手がすべての書き込みになり、作り直しが増えるため
- 2026-12-29 / T08 / 棄却: 取り消した根拠の聞いた話の印を残す（取り消した根拠は使わない）、dataVersion の型の変換（動きに影響しない）、引用の取得を 1 回にまとめる（速さに差が出ていない）、受け入れ試験の driver の symbol と after を消す（3 行で害がない）
- 2026-12-29 / T08 / 差分のレビュー（a0f58dc8、Codex high）: 指摘 3 件（聞いた話の全体と一部の判定と名前の欠落、引用の原文どおりの確認、件数の分割のテスト） / 3 件とも T09 で直す。持ち主の判断で、T09 の差分は PR の前に独立したレビューを受けない
