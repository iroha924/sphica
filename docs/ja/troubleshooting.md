# 困ったとき

[English](../troubleshooting.md) | 日本語

まず `/sphica:doctor`（Codex では `$sphica:doctor`）を流してください。古くなっているところや、動いていないところを教えてくれます。

## よくある症状

- **`/sphica:doctor` 自体が動かない。** 同じ確認をターミナル（Windows では PowerShell）で流してください。`<バージョン>` は、入れたバージョンに置き換えます。
  - Claude Code: `node "$HOME/.claude/plugins/cache/sphica/sphica/<バージョン>/dist/cli.js" doctor`
  - Codex: `node "$HOME/.codex/plugins/cache/sphica/sphica/<バージョン>/dist/cli.js" doctor`
- **Codex が `~/.sphica` への書き込みを断る。** Codex のサンドボックスは、リポジトリの中にしか書き込みを許しません。Codex に聞かれたらそのコマンドを許可するか、上の `node` のコマンドの `doctor` を `init` に変えてターミナルで流してください。
- **npm の `sphica` パッケージ（0.6.78 以前）を入れていた。** もう使っておらず、更新もされません。`npm uninstall -g sphica` で外してください。plugin は、いつもの更新で GitHub から届くようになります。
- **何も記録されない。** `/sphica:doctor` の Projects にそのリポジトリがあるか確かめてください。Codex では、doctor の「Codex hooks」の行か `/hooks` で、信頼されていないフックが無いかも確かめてください。Codex を別のエージェントのシェルの中から起動していたときは、[設定](settings.md#codex)を見てください。
  - 2.1.139 より古い Claude Code は Sphica のフックを黙って飛ばすので、記録も配信も動きません。`/sphica:doctor` が知らせます。
  - 「Codex hooks」の行には、信頼済みのフックの数が出ます。数が出るのは Codex 0.160.0 のときだけで、ほかのバージョンでは `unknown` と出るので、`/hooks` で確かめてください。
- **フックが時間切れになる、またはターンの始まりが遅い。** `/sphica:doctor` の「Hooks」の行に、直近 7 日間で打ち切られたフックと、いちばん遅かったフックが、そのときの処理と一緒に出ます。git が遅くて変更ファイルを調べきれなくても、発言は残ります。そのターンには、`git status` で見つかるはずのファイルの一部か全部が付きません。どのリポジトリかを git が答えるだけで 5 秒を超えると、そのターンは記録されず、`project (timeout)` と出ます。
- **更新のあと、検索と記録のツールが「expects revision」と出して止まる。** 更新でデータベースの形式が変わっています。両方のホストで Sphica を更新し、開いているセッションを読み込み直すか閉じてから、登録済みのリポジトリのどれかで `/sphica:init` を 1 回流してください。先にバックアップを取ります。その間の会話も残ります（一部はそれまでキューで待ちます）。ただし Codex では、フックを信頼し直してからの会話だけです（次の項目を見てください）。
- **更新のあと、Codex が Sphica のフックを飛ばす。** Codex 0.164.0 以降は、プラグインの全ファイルに対して信頼を記録します。そのため、フック自体が変わらなくても、Sphica を更新するたびに信頼し直す必要があります。`/hooks` を開いて信頼してください。それまで、Codex では記録も配信も動きません。
- **MCP サーバーのバージョンが古いままになっている。** セッションを開き直すか、Claude Code なら `/reload-plugins` を流してください。
- **検索で何も見つからない。** 検索はワードの一致です。別のワードやもう一方の言語、識別子で試すか、ワードを減らしてください。エージェントに `status` を見てもらうと、まだ trace していないセッションは原文としてしか検索できないことが分かります。
- **`doctor` が全文検索のインデックスが壊れていると表示する。** `/sphica:doctor --reindex` を流してください。
- **レビューの前の確認が「Sphica's git worker would not start」と返す、または `doctor` の `Git worker` の行に出る。** Sphica は、ホームディレクトリの下の専用のフォルダ（`.sphica/git`）で git を動かして作業ツリーを読みます。そのフォルダが一時ディレクトリや作業ツリー自体と重なっているとき（サンドボックスの中のエージェントが書き込める場所）と、リンクになっているときは、動かしません。リポジトリの中で `/sphica:doctor` を流すと、どれに当たるかが分かります。直るまで、レビューの前の確認は手元の変更を読めません。

## `doctor` のオプション

| コマンド | すること |
|---|---|
| `/sphica:doctor --reindex` | `doctor` が全文検索のインデックスが壊れていると表示したときに作り直す。DB のファイルに残った、消した本文も消す |
| `/sphica:doctor --audit-quotes` | 保存済みの採用や理由のうち、引用された言葉を根拠にしているものを一覧にする。読むだけで、何も変えない |

## sphica-pane を外す

以前に sphica-pane を入れていた場合の外し方です。

- **Claude Code。** 2.1.193 以降では、marketplace を更新すると無効になります。それより古い Claude Code では、marketplace に見つからないと表示されます。`claude plugin uninstall sphica-pane@sphica` で外してください（project か local のスコープに入れたときは、同じ `--scope` を付けます）。
- **Codex。** 有効なまま残り、セッションのたびに hooks のファイルについて警告が出ます。`codex plugin remove sphica-pane@sphica` で外してください。
