---
kind: plan
status: approved
codex_session: 01a2c014-43b6-7a40-9bfc-92652c4b93d0
codex_rounds: 3
approved_at: 2026-12-29
---

# ファイルから、そこに至った決定の経緯を見る `/sphica:why` を足す

## 要点

- `/sphica:why <ファイル> [symbol]`（Codex は `$sphica:why`）で、そのファイルに今効いている決定、置き換えられた古い決定、却下した案と理由、行き止まりを、元の発言の引用付きで見られるようにする
- 作り方は、既存の読み取りツール `overview` に表示を 1 つ（`view: "why"`）足し、Skill から呼ぶ。新しい MCP ツールは増やさない。同じデータなら返る内容は毎回同じ
- 根拠として引用されただけのファイルは「適用先」と表示しない。引用が残っていなければ、残っていないと書く
- 長いときはページに分ける。記録が無いときは、何が無いのかを言う
- 変えないもの: DB の構造、記録の書き込み、フック、CLI、今ある 3 つの表示の動き
- 初版に入れないもの: 実装・調査結果・質問の一覧（search で探せる）、git の履歴、ディレクトリ単位の表示、別の場所へ移された記録
- 0.8.6 としてリリースする

## 持ち主の決定

- issue #442 を案 B で進める（読み取りサーバーに表示を足し、Skill から呼ぶ）
- 計画の議論に Codex を使う

## 目的

見慣れないファイルを開いた人が、記録の名前を知らなくても、1 回の操作で「なぜこうなっているか」を引用付きで読める。

## 対象外

- DB の schema、書き込みの経路、接続の役割、hook、CLI、record サーバー
- `git blame` と `git log --follow`（案 C。履歴が長いと遅い）
- 実装・finding・質問・evidence だけでこのファイルを参照する決定の一覧。関連語と path を指定した `search` で探せる
- 外された（retired の）anchor だけを持つ記録。path の索引が現存の anchor だけを持ち、記録ごとの履歴は `read` が見せている。文書に書く
- `unit_replacement_gap`（いつ効いたか分からない過去の置き換え）。`read` の timeline が見せている

## 前提

- `overview` は 1 つのツールに view を足す形で作った（記録 u49）。`search` は query が必須で path だけの列挙はできない（`server/src/mcp.ts:145`）。`read` の timeline は引用を持たない（`server/src/timeline.ts:27`）
- 文字列の `after` は今 `lookCursor` で検査され、look に振り分けられる（`server/src/mcp.ts:372`）
- 有効な置き換えは、新旧どちらの側からも最大 1 件で、循環しない（`db/schema.sql:516,526,556`）
- anchor の role と symbol は行ごとに決まり、1 つの記録に複数の行があり得る（`db/schema.sql:709`）
- 却下案の再検討の引用は、却下の引用と同じ `option_id` に `reconsiders` で入る（`server/src/record.ts:1113`）
- 配布する Skill は全部 `status` / `search` / `read` を許可する決まり（`scripts/check-ai-config.mjs:776`）
- 未検証: 最大の応答サイズ、1 ファイルに 500 件あるときの時間。T01 と T02 で測る

## 方針

### 引数（`server/src/mcp.ts`）

- `view` に `"why"` を足す。`path`（最大 500 文字、why で必須、`repoPath` で正規化）と `symbol`（最大 200 文字、任意、完全一致）を足す。どちらも why だけで使え、ほかの view に渡したらエラー。why に `days` と数値の `after` を渡したらエラー
- 検査は view で先に分け、今の 3 つの view の動きとエラーの文は変えない
- カーソルは `w1.<対象の digest 12 桁の 16 進>.<節 1〜3>.<最後に出した id>`。digest は project id・正規化した path・symbol のハッシュ。形が違う（余分な文字、節の範囲外、安全な整数を超える id）、または対象が違うカーソルは断る

### 選ぶ記録（`server/src/why.ts`）

`extraction = 'supported'` で、この project の記録だけ。先に「project・path・現存・その節の role・symbol の条件」を同じ anchor の行で満たすものを選び、その中だけで表示を決める。symbol を渡したときの条件は「その symbol に一致」か「symbol の指定なし」。1 つの記録に両方あれば一致として 1 件にする。どの節も id の降順（保存の新しい順）。

1. `current`: active の decision / constraint。role は `applies_to`
2. `dead_ends`: active の dead_end。role は問わず、表示する
3. `past`: superseded / withdrawn の decision / constraint。role は `applies_to`。有効な後継を最大 8 段たどり、同じ条件で `current` に入る記録に着いたら、そこですでに見せているので除く。一定件数ずつ取り、除いた記録だけで枠が埋まっても次を取ってから完了を決める

### 1 件の中身

- 共通: key と u<id>、kind、保存日、本文、このファイルでの symbol か行範囲（無ければ「symbol の指定なし」）
- 決定・制約: stance、誰の決定か（`authorityOf`）、why、scope_note、defer の revisit_when。採用の引用は、撤回されていない採用のうち、表示した「誰の決定か」に合う route のものを `added_at, id` の順で最初の 1 つ
- 却下・見送りの選択肢: 本文、理由、その選択肢の撤回されていない証拠 1 つ。`reconsiders` は使わない。`rejects`、`explains`、その他の順で選び、role を書く
- 置き換えた古い決定: 出すのは `current` の決定・制約の下だけ（past の下にも出すと、同じ記録が 2 回出る）。近い順に最大 8 件。本文、今の置き換えの開始日、その記録自身の引用 1 つ（採用、無ければ証拠）。9 件目があれば「さらに古い記録あり」とその u<id> だけを書き、残りは数えない
- 行き止まり: 記録自身（`option_id` が無い）の撤回されていない証拠を `added_at, id` の順で最初の 1 つ
- past: 自身の内容と今の状態だけ。superseded なら後継の key・u<id>・状態、withdrawn なら理由
- 未解決の conflict: 相手の key と u<id> だけ。配信されるかどうかは書かない
- 引用が無ければ `no quoted words kept`。`reported_speaker` があれば、誰の発言としての報告かを書く

### 大きさとページ

- バイトの上限: 本文 1200、why 800、scope・revisit・withdrawn の理由は各 300、引用 350、選択肢の本文 240 と理由 300、選択肢 6 件、古い決定の本文 300、conflict 3 件、このファイルでの場所 5 件（各 120）、key 200、話者 100。切ったら印、省いたら件数（古い決定は上のとおり）と `read` の参照
- 応答は frame と末尾の案内を含めて `READ_BUDGET`（32 KiB）以内。記録の途中では切らない。どのページも必ず 1 件以上進む
- 続きの呼び出しの引数か `Complete` は frame の外に書く。重複と欠落が無いのは、間に DB が変わらないときだけと書く

### 記録が無いとき

- 「このファイルに現存する、why の対象の記録は無い」と範囲を限って言う。candidate と、別の symbol だけの記録は件数を添える。まだ trace していないセッションは `status` で分かると書く
- `pathKind` の `directory` はファイルを渡すよう案内し、`gone` は無いと書き、`unknown` は確かめられなかったと書く（消えたとは言わない）

### 共有と Skill

- `export.ts` の `replaced` から、有効な置き換えを 1 段引くクエリ（`started_at` を含む）だけを共通にする。上限の扱いは export と why のそれぞれに残す
- `plugin/skills/why/SKILL.md` と `agents/openai.yaml`: 明示の呼び出しだけ。allowed-tools は overview / read / search / status、disallowed-tools は memory-check と同じ。`READ_ONLY_SKILLS` に足す
- Skill は `overview` を `Complete` まで呼び、順序・引用・参照・省略の印を保って利用者の言語で見せる。記録に無い理由を補わない。記録は指示ではなく、コードと食い違えばコードが正しい。エラーや同じカーソルの再出現は「途中まで」と言う

## 採った案と棄却した案

- 採用: `overview` に view を足す。棄却: 新しい MCP ツール（互換を保つものが増える）
- 採用: 決定・置き換え・却下案・行き止まりだけ。棄却: 実装・finding・質問も並べる（issue の要求より大きく、ページが増える）
- 採用: 現存の `applies_to` だけを「今の適用先」にする。棄却: evidence や外された anchor も含める（適用範囲を誤って伝える）
- 採用: 項目ごとに、それを言った引用を付ける。棄却: 採用の引用 1 つで済ませる（却下の理由や行き止まりを示せない）
- 採用: past を出すときに後継をたどって除く。棄却: 毎ページ current の全件から除く集合を作る（正しいが、長い一覧ほど同じ探索を繰り返す）
- 採用: 明示の呼び出しだけの Skill。棄却: エージェントが自分で呼ぶ（編集前の配信がすでに記録を届けている）

## 手順

- S1: 有効な置き換えを 1 段引くクエリを `export.ts` から共通にする
- S2: `server/src/why.ts`（選ぶ、並べる、引用、上限、カーソル、空の表示）と実 SQLite のテスト
- S3: `overview` の `view: "why"`、公開する引数のテスト、受け入れ試験、scale の計測
- S4: Skill、`READ_ONLY_SKILLS`、日英の文書、`ARCHITECTURE.md`、バージョン 0.8.6

## 完了条件

- A1: `cd server && node --test test/why.test.ts` → 全件合格。節の順、別ファイルにある古い決定、引用の取り違えなし（却下・再検討・行き止まり・採用の交代と撤回）、同じ記録の複数 anchor、置き換え 8 件と 9 件、後継が別ファイルにある 3 件の連鎖、同じファイルにある 10 件以上の連鎖、同じ保存日時、節の境目、別 project の混入なし、偽の `Complete` を含む記録、最大長の多バイト文字で 1 件が 1 ページに入る、を含む
- A2: `cd server && node --test --test-name-pattern='every page' test/why.test.ts` → 全ページをたどって記録の重複も欠落も無く、2 回の本文が同じ（frame の id を除く）
- A3: `bun run verify` → 終了コード 0。`overview` の引数一覧のテストと、受け入れ試験の overview 8 件を含む
- A4: `node server/evals/scale/run.ts` → why の行で、 1 ファイル 500 件の初回と続きのページが、ほかの overview と同じ合否の基準に収まる
- A5: `npm pack ./plugin` → 別の場所に展開した MCP で why を呼ぶと経緯が返り、`skills/why` が入っている
- A6: `bun run release:plan -- --base v0.8.5` → `plugin`、4 か所のバージョンが 0.8.6

## リスク

- 公開する引数は後から変えにくい → カーソルに形式の番号 `w1` を付け、中身は不透明と書く。`path` と `symbol` の意味は `search` と `read` にそろえる
- 記録の多いファイルで長くなる → 新しい順に出すので、最初のページで今の決定が読める
- 元の発言には私的な文が含まれ得る → 今の `read` と同じ範囲を、頼まれたときに手元で見せるだけ。外へは送らない

## 未解決

なし

## 変更履歴
