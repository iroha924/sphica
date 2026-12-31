<div align="center">

# Sphica

**一度断った案を、AI がまた出してくる。Sphica は、断った理由まで覚えています。**

[English](https://github.com/iroha924/sphica/blob/main/README.md) | 日本語

Claude Code や Codex と決めたことを、断った案とその理由も一緒に残しておくプラグインです。
エージェントが関係するコードを編集する前に、そのときの決定をエージェントに見せます。
記録には元の発言がそのまま付き、データは手元の SQLite ファイル 1 つに入ります。

<img alt="最初のセッションで、利用者は動かすサービスを増やしたくないという理由で Redis を断る。新しいセッションで Redis を頼むと、エージェントはその理由を挙げ、何も変更せずに進めてよいか聞く。" src="https://raw.githubusercontent.com/iroha924/sphica/main/docs/assets/demo.ja.gif" width="800">

<sub>実際のセッションを早送りしています。Sphica のツールを初めて使うときは Claude Code が許可を求めますが、デモでは先に許可してあります。</sub>

[![Release](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Firoha924%2Fsphica%2Fmain%2Fplugin%2Fpackage.json&query=%24.version&prefix=v&label=sphica&color=blue)](https://github.com/iroha924/sphica/releases/latest)
[![License](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Firoha924%2Fsphica%2Fmain%2Fplugin%2Fpackage.json&query=%24.license&label=license&color=blue)](https://github.com/iroha924/sphica/blob/main/LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/iroha924/sphica/badge)](https://scorecard.dev/viewer/?uri=github.com/iroha924/sphica)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14787/badge)](https://www.bestpractices.dev/projects/14787)
[![SLSA Build L2](https://img.shields.io/badge/SLSA-Build%20L2-green)](https://github.com/iroha924/sphica/blob/main/docs/ja/verify-release.md)

<a href="https://github.com/iroha924/sphica/blob/main/README.ja.md#インストール"><img alt="Sphica を無料でインストール" src="https://img.shields.io/badge/Sphica-Install_for_free-2ea44f?style=for-the-badge" height="44"></a>

<sub>バッジについて: リリースをどうビルドして公開しているかは[セキュリティ](https://github.com/iroha924/sphica/blob/main/README.ja.md#セキュリティ)に書いています。バッジは、バグや脆弱性が無いことを保証するものではありません。</sub>

</div>

## できること

- **会話を自動で残す。** あなたの発言と、ターンごとのエージェントの最後の返答、変更したファイルのパスを保存します。
- **会話を記録にまとめる。** `/sphica:trace` を実行すると、決めたこと（断った案と理由も）、制約、実装したこと、分かったこと、試してだめだったこと、まだ決まっていないことを、セッションから拾って記録にします。どの記録にも元の発言がそのまま付きます。エージェントが自分で決めたことには、AI の判断だと分かる印が付きます。
- **必要なときに思い出させる。** セッションの始めには今進めている作業を、ファイルを読んだり編集したりする前にはそのファイルに関わる決定を、エージェントに見せます。
- **前に聞いたことを探す。** 「これ、前にも聞いたっけ？」とエージェントに聞けば、過去の発言と、そのとき決めたことを探してくれます。
- **残したくないものを消す。** 発言や PR のやり取り、ファイルの抜粋を選んで `/sphica:forget` で消せます。消す前に確認が入ります。

PR や過去のセッションの取り込み、レビュー、決定をファイルにして共有する機能もあります。詳しくは[機能の一覧](https://github.com/iroha924/sphica/blob/main/docs/ja/features.md)へ。

## 必要なもの

- Node.js 24.15 以上
- Claude Code 2.1.139 以上、または Codex（両方でも使えます）
- `git`（プラグインのインストールと、リポジトリの識別に使います）
- GitHub から取り込むとき（`/sphica:harvest`、`/sphica:glean`）は、GitHub CLI（`gh`）も必要です。`gh auth login` でログインしておいてください

## インストール

Sphica はプラグインで、このリポジトリから直接インストールします。必要なライブラリは全部入っています。

**1. プラグインを入れる**

Claude Code:

```bash
claude plugin marketplace add iroha924/sphica
claude plugin install sphica@sphica
```

Codex:

```bash
codex plugin marketplace add iroha924/sphica --ref main
codex plugin add sphica@sphica
```

Codex の場合は、`/hooks` を開いて Sphica のフックを信頼済みにしてください。**信頼するまで会話は記録されません。** Sphica を更新したときは、毎回もう一度信頼してください。

**2. リポジトリを登録する**

記録したいリポジトリで Claude Code か Codex を開いて、次のように打ちます。

```text
/sphica:init
```

Codex では `$sphica:init` です。ホームディレクトリに書き込むので、Codex が許可を求めてくることがあります。

これで `~/.sphica/sphica.db` ができ、リポジトリが登録されます。記録したいリポジトリごとに実行してください。もう一度実行しても、DB と登録はそのまま残ります。`origin` の remote が無いリポジトリでは、名前を聞かれます。

`gh` にログインしていれば、そのアカウントを[あなたの GitHub アカウント](https://github.com/iroha924/sphica/blob/main/docs/ja/settings.md#あなたの-github-アカウント)として登録し、PR での発言もあなたの決定として扱います。登録されるのは最初の 1 つだけで、あとから変えるコマンドはありません。

Claude Code と Codex に残っている[過去のセッションも取り込む](https://github.com/iroha924/sphica/blob/main/docs/ja/features.md#過去のセッションを取り込む)なら、`/sphica:init --history` を使います。取り込んだ後、その中からいくつかの決定を取り出して見せるかを聞きます。Claude Code は、標準の設定だと 30 日より古い会話のログを消してしまうので、早めに実行してください。

**3. 動いているか確かめる**

```text
/sphica:doctor
```

うまく動かないときも、まずこれを実行してください。

## 使い始める

登録したリポジトリで、いつもどおり作業してください。ターミナルから新しいセッションを始めると、最近のセッションを記録にまとめるよう、Sphica がエージェントに頼みます（自動の trace）。まとめるのは、あなたが頼んだ作業が終わったあとです。ターミナル以外から使うときは、自分で `/sphica:trace` を実行してください。

前に決めたことを知りたいときは、エージェントに聞いてください。

- 「ここのリトライって、どうするか決めてたっけ？」
- 「なんでこのやり方にしたの？ほかの案は？」
- 「サムネイルをワーカーで作るの、前に試した？」

聞かなくても、Sphica がエージェントに見せる記録もあります。いつ見せるかは[エージェントに自動で見せるもの](https://github.com/iroha924/sphica/blob/main/docs/ja/delivery.md)に書いています。

## コマンド

Claude Code での書き方です。Codex では `/sphica:` を `$sphica:` に置き換えてください。

| コマンド | すること |
|---|---|
| `/sphica:init` | DB を作って、今のリポジトリを登録する |
| `/sphica:doctor` | バージョン、DB、記録の状態、登録したプロジェクトを調べる |
| `/sphica:trace` | 今のセッションをすぐ記録にまとめる。`/sphica:trace pending` なら、まだまとめていないセッションの一覧を出す |
| `/sphica:harvest <番号>` | GitHub の PR で決まったことを記録する |
| `/sphica:glean` | あとから見つけた根拠を、今ある記録に足す |
| `/sphica:why <ファイル> [関数名など]` | ファイルが今の形になった経緯を、元の発言付きで見せる |
| `/sphica:pr-notes` | ブランチの変更の裏にある決定を、PR に貼れる下書きにする |
| `/sphica:review` | 変更をレビューする。過去の決定と食い違っていないかも見る |
| `/sphica:forget` | 残したくない発言などを消す |
| `/sphica:export` | 選んだ決定を、共有用の Markdown に書き出す |
| `/sphica:rules` | 記録をもとに、CLAUDE.md や AGENTS.md に書く文を下書きする |
| `/sphica:memory-check` | エージェントのメモリと記録を見比べる |
| `/sphica:uninstall` | 確認してから `~/.sphica` を消し、プラグインの外し方を表示する |

## 設定

自動の trace を止めたり、自分のレビューコマンドを登録したりできます。やり方は[設定](https://github.com/iroha924/sphica/blob/main/docs/ja/settings.md)へ。

## 何を記録し、どこに置くか

- **保存場所。** データはすべて、手元のマシンの `~/.sphica` に入ります。DB に入るのは登録したリポジトリのセッションだけです。登録していないリポジトリの分は、登録されるまで手元のキューで待ちます。30 日を過ぎたものは捨て、1,000 件を超えたら古いものから捨てます。
- **秘密情報。** 決まった文字で始まる API キーのように、見た目で分かるものだけを伏せ字にします。**それ以外は打ったとおりに残るので、会話に秘密情報を貼らないでください。** 貼ってしまったら、その発言を `/sphica:forget` で消せます。ただし、記録の本文に書き写されていた場合はそこに残るので、キーやパスワード自体も変更してください。
- **通信。** アカウント登録は不要で、専用のサーバーも、利用状況の送信もありません。GitHub を読むときは、あなたの `gh` を使います。エージェントに見せた記録は会話の一部になるので、使っているモデルの提供元には送られます。

何を残して何を残さないか、何を伏せるか、消したあとに何が残るかは、[何を記録し、どこに置くか](https://github.com/iroha924/sphica/blob/main/docs/ja/data.md)に詳しく書いています。集めるものと使い道、残す期間は[プライバシー](https://github.com/iroha924/sphica/blob/main/docs/ja/privacy.md)にまとめました。

## まだできないこと

- 記録を見せても、エージェントが必ず従うとは限りません。
- 記録になるのは、trace、harvest、glean でまとめた分だけです。それ以外の会話は、保存した発言と返答を元の文のまま検索できます。
- 自動の trace はエージェントに頼む形なので、やってくれないこともあります。動いたときは、サブスクリプションの使用量を消費します。
- DB はマシンごとに別々で、ほかのマシンとは共有できません。

シェルのコマンド、レビュー、Codex、エージェントが自分で決めたことにも、できないことがあります。[まだできないことの一覧](https://github.com/iroha924/sphica/blob/main/docs/ja/limitations.md)を見てください。

## 更新

Claude Code:

```bash
claude plugin marketplace update sphica
claude plugin update sphica@sphica
```

Codex:

```bash
codex plugin marketplace upgrade sphica
codex plugin add sphica@sphica
```

更新したら、開いているセッションを開き直してください。Codex では、`/hooks` を開いて Sphica のフックをもう一度信頼してください。信頼するまで、Codex での会話は記録されません。DB の構造が変わる更新では、`/sphica:init` を 1 回実行するよう案内が出ます。実行するまで Sphica は使えませんが、今までの記録はそのまま引き継がれます。Claude Code と Codex の両方で使っているなら、`/sphica:init` の前に両方を更新してください。古いほうは、新しくなった DB を読めません。

## アンインストール

```text
/sphica:uninstall
```

確認してから `~/.sphica`（DB と、DB に入る前の会話のキュー）を消し、プラグインを外すコマンドを表示します。

```bash
claude plugin uninstall sphica@sphica && claude plugin marketplace remove sphica
codex plugin remove sphica@sphica && codex plugin marketplace remove sphica
```

## 困ったとき

まず `/sphica:doctor` を実行してください。古いままのところや、動いていないところが分かります。

何も記録されないときは、`doctor` の Projects にそのリポジトリが出ているかを見てください。Codex なら、Sphica のフックを信頼しているかも確認してください。
ほかの症状は[困ったとき](https://github.com/iroha924/sphica/blob/main/docs/ja/troubleshooting.md)にまとめています。

## セキュリティ

脆弱性を見つけたら、公開の issue には書かず、[SECURITY.md](https://github.com/iroha924/sphica/blob/main/SECURITY.md) の手順で知らせてください。

リリースは、CI が通った PR の最新のコミットにタグを付け、そこから GitHub Actions でビルドします。メンテナーが承認するまで公開されません。
署名も付けているので、`gh attestation verify` で[自分でも確かめられます](https://github.com/iroha924/sphica/blob/main/docs/ja/verify-release.md)。

全体の構成は [ARCHITECTURE.md](https://github.com/iroha924/sphica/blob/main/ARCHITECTURE.md)、セキュリティをどう守っているかとその根拠は [ASSURANCE.md](https://github.com/iroha924/sphica/blob/main/ASSURANCE.md) にあります（どちらも英語）。

## 貢献

Sphica はまだ小さく、作りたいものがたくさん残っています。よかったら一緒に作りませんか。アイデア、バグ報告、質問、PR、なんでも歓迎です。誤字の修正や「ここが分かりにくかった」の一言だけでも助かります。

- **何から始めるか迷ったら。** issue に、やってみたいことや困ったことを書いてください。大きな変更は、コードを書く前に issue で相談してもらえると助かります。
- **変更ができたら。** リポジトリを fork して PR を出してください。準備のしかた、チェック、コミットのルール、レビューの流れは [CONTRIBUTING.md](https://github.com/iroha924/sphica/blob/main/CONTRIBUTING.md)（英語）にあります。
- **PR を出したあと。** メンテナーが読んで、受け入れると決めたらマージします。途中で質問や修正をお願いすることもあります。マージできるのはメンテナーだけです。

動作を足したり変えたりする PR には、自動テストも入れてください。CI が PR ごとに `bun run verify` を実行します。

参加するときは[行動規範](https://github.com/iroha924/sphica/blob/main/CODE_OF_CONDUCT.md)を守ってください。誰が何を決めるかは [GOVERNANCE.md](https://github.com/iroha924/sphica/blob/main/GOVERNANCE.md)、これからの予定は [ROADMAP.md](https://github.com/iroha924/sphica/blob/main/ROADMAP.md) にあります（どれも英語）。

## ライセンス

[MIT](https://github.com/iroha924/sphica/blob/main/LICENSE)。同梱しているライブラリのライセンスは、プラグインの中の `THIRD_PARTY_NOTICES.md` にあります。
