---
kind: plan
status: approved
codex_session: 01a2c18b-2a61-7850-b0f6-05919a880a92
codex_rounds: 4
approved_at: 2026-12-29
---

# 変更の裏にある決定を、PR 本文に貼れる下書きにする `/sphica:pr-notes` を足す

## 要点

- 作業ブランチで `/sphica:pr-notes`（Codex は `$sphica:pr-notes`）を呼ぶと、変えたファイルに関わる決定・制約・行き止まりの候補が出る。載せるものを持ち主が選ぶと、PR 本文に貼れる下書きを会話に表示して終わる。GitHub へは何も送らない
- 載せるのは、決定の本文、理由、却下・見送りの案と理由、誰が決めたか、記録の名前。加えて、適用範囲と見直す条件も載せる（落とすと、限定付きの決定がどこにでも効くように読めるため）。元の発言は載せない
- 作り方は、読み取りツールの `overview` に候補の表示を 1 つ足し、下書き用の読み取りツール `pr_notes` を 1 つ足す。`export` は変えない
- 後でその PR を `harvest` しても、下書きの部分は根拠に使えないので、同じ決定が新しい記録として増えない。下書きの中の「closes #12」のような文で、関係のない issue を取り込むこともない
- 変えないもの: DB の構造、保存する PR 本文、フック、CLI、`trace` が引用を受け付ける条件、`glean` が根拠の引用を受け付ける条件
- 0.8.7 としてリリースする

## 持ち主の決定

- issue #445 を案 A で進める。下書きの表示までで、送信はしない
- 元の発言（引用）は載せない
- 載せる記録は持ち主が選ぶ

## 目的

PR をレビューする人が、書いている間に却下された案と理由を、作者が手で書き直さなくても読める。

## 対象外

- GitHub への書き込み（案 B）と CI（案 C。DB は持ち主のマシンにしか無い）
- まだ trace していない会話からの要約。冒頭で trace を案内するだけにする
- `export` に制約や行き止まりを足すこと（記録 u57 で却下済み）
- ほかのブランチを土台にした PR。比較元は origin/HEAD だけなので、候補が余分に出る

## 前提

- `session.branch` は最初の 1 つしか残らない（`server/src/capture.ts:1032`、`db/schema.sql:1275`）。ブランチ名では選べない
- 今の `commitDiffNames` は改名前のパスを返さない（9e2c876b と 7e7c7d3b の比較で実測。`--no-renames` なら両方出る）
- フェンスの中の引用は採用の根拠にならないが（`server/src/own-words.ts`）、evidence にはなる。dead_end は evidence だけで active になる（`db/schema.sql:836`）
- `closingRefs` はフェンスを見ない（`server/src/github.ts:41`）
- 保存前に本文を書き換えると、ハッシュで判定する再利用と forget が壊れる（`server/src/github.ts:426`、`server/src/forget.ts:175`）
- 記録 u16: 保存した PR 本文から一部を除いて見せる案は、引用の位置がずれるため却下済み
- 128 KiB を超える本文は先頭と末尾だけが残り、`source.truncated` が立つ（`server/src/capture.ts:142`）。日本語 41,000 文字の本文に下書きを付けると、終わりの目印だけが残る（計算で確認）
- `gh api markdown` では、フェンスの中の `closes #12` と `@octocat` はリンクにならなかった（2026-12-29）。自動クローズと通知まで止まるかは未検証なので、文書で保証しない
- 未検証: 実際のブランチで候補が何件出るか

## 方針

### 共通の部品

- `server/src/pr-section.ts`（DB・GitHub・capture に依存しない）: 目印 `[sphica records: begin]` と `[sphica records: end]`、対になった節のバイト範囲、片方だけの目印の有無、closing keyword の正規表現。目印は前後の空白を除いて行が完全に一致したときだけ。Markdown の文法は読まない。begin から次の end までを 1 つの節とする
- `whyOverview` の「書き込みがあれば作り直す」ループを `db.ts` の関数に出し、why・候補・下書きで使う

### 候補: `overview` の `view: "change"`

- 引数は `cwd` と文字列の `after` だけ。ほかの引数を渡したらエラー
- `origin/HEAD` との merge base から HEAD までのコミット済みの変更パスを、`git.ts` の安全な読み方で `--no-renames` 付きで取る。比較元が決まらない、または読めないときは、候補 0 件ではなくエラーで理由を言う。比較元と HEAD の commit を表示し、未コミットの変更は含まないと書く
- active・supported・sourced の記録を 3 つの節に分け、それぞれ id の降順で出す: (1) 変更パスに `applies_to` で結び付く decision / constraint、(2) role を問わず結び付く dead_end、(3) 根拠としてだけ結び付く decision / constraint。(1) に出た記録は (3) に出さない。日付では切らない。候補も件数も、退役していない anchor だけを使う
- 1 件は、key、u<id>、kind と stance、誰の決定か（dead_end には付けない）、保存日、本文の先頭 300 バイト、結び付くパス最大 3 件と残りの件数
- 場所の無い対象の記録は種類ごとの件数だけを出し、search で探して選べると書く
- 返答は frame と案内を含めて READ_BUDGET 以内。カーソルは `c1.<project・比較元・HEAD の digest 12 桁>.<節>.<id>` で、HEAD が変わったら断る
- パスは 1,000 件ずつ問い合わせる（SQLite の変数の上限）

### 下書き: `pr_notes(records, cwd)`

- key か u<id> を 1〜50 件。active・supported・sourced の decision / constraint / dead_end だけ。1 件でも選べないものがあれば全体を失敗にし、理由を並べる。渡した順に出し、重複は 1 件にする
- 全体を長さ可変のフェンス 1 個に入れ、中の最初と最後の行を目印にする。1 件は `<番号>. <kind stance>, <誰の決定か>: <短い名前> (u<id>)` の行と、字下げした text / why / scope / revisit when / not chosen（rejected と deferred だけ。結果・理由・根拠の残る reconsider when）。dead_end には誰の決定かを付けない。短い名前は key の最後の空でない要素
- 引用元の本文・発言者・URL は読まない。記録の文は書き換えず、制御文字だけ除く
- 表示幅が 100 を超える行だけ、空白か全角文字の前後で折る。URL と切れ目の無い語は分けない。折った行と元からある 2 行目以降は字下げを深くし、項目名を装えないようにする
- 記録の文に目印と一致する行があれば全体を失敗にする。返答が READ_BUDGET を超えるときも全体を失敗にし、減らすよう言う
- フェンスの外の案内で、closing keyword の後にある issue（別のリポジトリの形を含む）を挙げ、PR を作った後に意図しない関連付けが無いか見るよう言う

### harvest

- `target.origin === "harvest"` のときだけ、checkRecord の evidence・option の evidence・adoption・reconsider・trusted の引用が節に重なったらエラーで断る。同じ文が節の外にもあれば、外の最初の一致を使い、その位置を保存する
- `truncated` の source に片方だけの目印が残っていれば、その source からの引用をすべてエラーで断る。切れていない source の片方だけの目印は無視する
- closingRefs は節の外の範囲ごとに当てる。readPull を使う glean_fetch にも同じく効く
- 保存する本文・ハッシュ・schema・見せる文章は変えない。他人が目印を書いて自分の文章を根拠から外せることは許容する（原文は残り、ほかの source に影響しない）

### Skill と文書

- `plugin/skills/pr-notes/SKILL.md` と `agents/openai.yaml`: 明示の呼び出しだけ。`READ_ONLY_SKILLS` に足す
- 流れ: 「保存済みの記録が対象。この会話の決定も入れるなら先に trace を」と 1 度言う → 候補を最後のページまで読む → 候補を見せて持ち主に選んでもらう（選ばなければ終わる）→ `pr_notes` → 返ってきた下書きを一字も変えずに全部見せる → 私的な文が無いか確かめ、囲みごと貼るよう言って止まる。PR の作成や更新はしない
- harvest の Skill に「目印の間は Sphica の記録の写しで、根拠にできない」と 1 行足す
- README と docs/（日英）、ARCHITECTURE.md

## 採った案と棄却した案

- 採用: 下書き用のツールを分ける。棄却: export に format を足す（path 必須と引用を含む契約が逆になる）
- 採用: 保存時に引用を断る。棄却: 保存前に本文から節を除く（ハッシュと forget の判定が壊れる）、Skill の文だけで飛ばす（モデル任せになる）
- 採用: 根拠としての引用を断るのは harvest だけ。glean は、下書きの部分を書いた人自身の発言（採用、取り消し、置き換えなど）としては使えない（2026-12-29 に持ち主が Go。AI の決定が持ち主の決定に変わる道があったため）。棄却: trace と glean で根拠としても断る（撤回対象の指定やファイルの抜粋に例外が要り、issue の要求にも無い）
- 採用: 目印をフェンスの中の行にする。棄却: HTML コメントやフェンスの info string（コピーで落ちる）
- 採用: 変更パスで候補を出し日付で切らない。棄却: ブランチ名（最初の 1 つしか残らない）、merge base の日付（main を取り込むと先の決定が消える）
- 採用: 適用範囲と見直し条件を載せる。棄却: 省く（限定の無い決定として読まれる）
- 採用: 長い行を折る。棄却: 折らない（GitHub のコードブロックは折り返さない）

## 手順

- S1: `bun run release:plan -- --base v0.8.6` で種類を確かめて 4 か所のバージョンを 0.8.7 にし、`pr-section.ts` と、harvest の引用の拒否、closingRefs を入れる（pre-commit が、バージョンを上げないパッケージの変更を断るため最初に上げる）
- S2: 作り直しのループの共通化と `overview` の `view: "change"`
- S3: `pr_notes`
- S4: Skill、受け入れ試験、日英の文書

## 完了条件

- A1: `cd server && node --test test/pr-section.test.ts` → 全件合格。目印の対・片方だけ・入れ子、日本語と CRLF のバイト位置、節の前後にまたがる closing keyword を含む
- A2: `cd server && node --test test/change.test.ts test/pr-notes.test.ts` → 全件合格。実 SQLite と実 git で、改名前のパス、main の取り込み後、比較元なし、全ページで重複と欠落なし、HEAD の変化、偽の目印、最大長の多バイト文字、折り返しを含む
- A3: `cd server && node --test test/pr-harvest.test.ts test/extract.test.ts test/github.test.ts test/record.test.ts test/reconcile.test.ts test/own-words-sites.test.ts` → 全件合格。同じ下書きを本文に貼った PR を偽の `Get` で harvest し、その文を引用した decision と dead_end の record_check と record_save がどちらも断られ、記録が増えない。節の外の同じ文なら通り、保存した位置は節の外。切れた本文でも断られる。trace と glean の既存のテストは変えずに合格
- A4: `bun run verify` → 終了コード 0
- A5: `npm pack ./plugin` → 別の場所に展開した MCP で候補と下書きが返り、`skills/pr-notes` が入っている
- A6: `bun run release:plan -- --base v0.8.6` → `plugin`、4 か所のバージョンが 0.8.7

## リスク

- 私的な文が外へ出る → 引用を載せず、持ち主が選び、全文を見てから自分で貼る
- よく変わるファイルでは候補が多い → 新しい順に出し、適用先と根拠だけの一致を分ける
- 公開するツールが増える → 引数は 2 つだけにし、返答の形は変えられると書く
- 0.8.6 以前で harvest すると、節を根拠に候補の記録ができ得る → リリースノートに書く

## 未解決

なし

## 変更履歴
