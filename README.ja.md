<div align="center">

# Sphica

**コーディングエージェントは、あなたが断った理由を忘れます。Sphica は忘れません。**

[English](https://github.com/iroha924/sphica/blob/main/README.md) | 日本語

Sphica は、Claude Code や Codex と決めたことを、却下した案とその理由も含めて覚えておき、関係するコードをエージェントが編集する前に見せます。
どの記録も元の言葉を引用し、すべて手元のマシンの SQLite ファイル 1 つに収まります。

<img alt="最初のセッションで、利用者は動かすサービスを増やしたくないという理由で Redis を断る。新しいセッションで Redis を頼むと、エージェントはその理由を挙げ、何も変更せずに進めてよいか聞く。" src="https://raw.githubusercontent.com/iroha924/sphica/main/docs/assets/demo.ja.gif" width="800">

<sub>実際のセッションを早送りしたものです。Claude Code は Sphica のツールを初めて使うときに許可を求めますが、このデモでは先に許可しています。</sub>

[![Release](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Firoha924%2Fsphica%2Fmain%2Fplugin%2Fpackage.json&query=%24.version&prefix=v&label=sphica&color=blue)](https://github.com/iroha924/sphica/releases/latest)
[![License](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Firoha924%2Fsphica%2Fmain%2Fplugin%2Fpackage.json&query=%24.license&label=license&color=blue)](https://github.com/iroha924/sphica/blob/main/LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/iroha924/sphica/badge)](https://scorecard.dev/viewer/?uri=github.com/iroha924/sphica)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14787/badge)](https://www.bestpractices.dev/projects/14787)
[![SLSA Build L2](https://img.shields.io/badge/SLSA-Build%20L2-green)](https://github.com/iroha924/sphica/blob/main/docs/ja/verify-release.md)

<a href="https://github.com/iroha924/sphica/blob/main/README.ja.md#インストール"><img alt="Sphica を無料でインストール" src="https://img.shields.io/badge/Sphica-Install_for_free-2ea44f?style=for-the-badge" height="44"></a>

<sub>バッジが示すもの: リリースのビルドと公開の仕組みは[セキュリティ](https://github.com/iroha924/sphica/blob/main/README.ja.md#セキュリティ)にあります。バッジがあっても、バグや脆弱性が無いという意味ではありません。</sub>

</div>

## できること

- **自動で記録する。** あなたの発言、各ターンのエージェントの最後の応答、変わったファイルのパスを残します。
- **出典付きの記録を作る。** `/sphica:trace` で、セッションから記録を作ります。捨てた案とその理由を含む決定、制約、実装、発見、うまくいかなかった試み、未解決の疑問です。どの記録も元の発言をそのまま引用し、エージェントが自分で決めたことには AI の判断の印が付きます。
- **必要なときに見せる。** セッションの開始時には今の作業を、ファイルを読む・編集する前にはそのファイルに関係する判断を、エージェントに渡します。
- **前に聞いたことを探す。** 前にも同じようなことを聞いたかをエージェントに尋ねると、以前の発言と、そのとき決まったことを探します。
- **残すべきでなかったものを消す。** `/sphica:forget` で、あなたが選んだ発言・PR の項目・ファイルの抜粋を、確認のうえで消します。

PR や過去のセッションの取り込み、レビュー、決定をファイルで共有する機能などは、[機能の一覧](https://github.com/iroha924/sphica/blob/main/docs/ja/features.md)にあります。

## 必要なもの

- Node.js 24.15 以上
- Claude Code 2.1.139 以降か Codex（両方でもよい）
- `git`（プラグインを入れるときと、登録するリポジトリを見分けるため）
- GitHub から取り込む場合（`/sphica:harvest`、`/sphica:glean`）: GitHub CLI（`gh`）。`gh auth login` でログインしておく

## インストール

Sphica は plugin です。このリポジトリから入り、必要なものは全部その中に入っています。

**1. plugin を入れる**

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

Codex では `/hooks` を開き、Sphica のフックを信頼済みにしてください。**信頼するまでは、自動記録が始まりません。** plugin の更新でフックが変わったら、もう一度信頼してください。

**2. リポジトリで準備する**

そのリポジトリで Claude Code か Codex を開き、次のように打ちます:

```text
/sphica:init
```

Codex では `$sphica:init` と打ちます。ホームディレクトリに書き込むので、Codex がコマンドの許可を求めることがあります。

`~/.sphica/sphica.db` を作り、リポジトリを登録します（すでにあればそのまま使います）。記録したいリポジトリごとに流してください。`origin` の remote が無いリポジトリでは、名前を聞かれます。
`gh` にログインしていれば、そのアカウントを[あなたの GitHub アカウント](https://github.com/iroha924/sphica/blob/main/docs/ja/settings.md#あなたの-github-アカウント)として登録し、PR でのあなたの発言をあなたの判断として扱います。登録するのは最初の 1 つだけで、後から変えるコマンドはありません。

Claude Code と Codex のログから[過去のセッションも取り込む](https://github.com/iroha924/sphica/blob/main/docs/ja/features.md#過去のセッションを取り込む)なら、`/sphica:init --history` と打ちます。Claude Code は既定で 30 日より古い transcript を消すので、早めに流してください。

**3. 確かめる**

```text
/sphica:doctor
```

何かおかしいときは、まずこれを流してください。

## 使い始める

登録したリポジトリで、いつもどおり作業してください。ターミナルから新しいセッションを始めると、Sphica はエージェントに、あなたの依頼が片づいた後で最近のセッションを記録にするよう頼みます（自動の trace）。それ以外では、自分で `/sphica:trace` を流してください。

以前の判断を知りたいときは、エージェントに聞いてください:

- 「ここのリトライの扱いって、もう決めてたっけ？」
- 「なぜこのやり方にしたの？何を捨てた？」
- 「サムネイルをワーカーで作ろうとしたことはある？」

聞かなくても届く記録については、[エージェントに自動で見せるもの](https://github.com/iroha924/sphica/blob/main/docs/ja/delivery.md)を見てください。

## コマンド

Claude Code の中で使うもの（Codex では `/sphica:` を `$sphica:` に読み替えてください）:

| コマンド | すること |
|---|---|
| `/sphica:init` | DB を作り、今のリポジトリを登録する |
| `/sphica:doctor` | バージョン、DB、記録、登録したプロジェクトを確かめる |
| `/sphica:trace` | 今のセッションをすぐ記録にする。`/sphica:trace pending` で、まだ trace していないセッションを一覧にする |
| `/sphica:harvest <番号>` | GitHub の PR で決まったことを記録する |
| `/sphica:glean` | 後から見つけた根拠を、既存の記録に足す |
| `/sphica:review` | 変更をレビューし、過去の判断と照らし合わせる |
| `/sphica:forget` | 残すべきでなかった発言などを消す |
| `/sphica:export` | 選んだ決定を、共有用の Markdown ファイルに書き出す |
| `/sphica:rules` | 記録から CLAUDE.md や AGENTS.md 向けの行を下書きする |
| `/sphica:memory-check` | エージェントのメモリを記録と照らし合わせる |
| `/sphica:fields` | 記録に持たせた自分の項目を見る（試用） |
| `/sphica:uninstall` | 確認のうえ `~/.sphica` を消し、plugin の外し方を表示する |

## 設定

自動の trace の止め方と、自分のレビューコマンドの登録は[設定](https://github.com/iroha924/sphica/blob/main/docs/ja/settings.md)にあります。

## 何を記録し、どこに置くか

- **場所。** Sphica が残すものは、すべて手元のマシンの `~/.sphica` に置きます。DB に入るのは登録したリポジトリのセッションだけです。それ以外は手元のキューで待ち、30 日を過ぎたものと、1,000 件を超えた分の古いものは捨てます。
- **秘密情報。** 既知の接頭辞を持つキーのように、パターンで見分けられる秘密情報だけを伏せます。**それ以外は打ったとおりに残るので、セッションに秘密情報を貼らないでください。** 入ってしまったら、それを含む発言を `/sphica:forget` で消せます。ただし、記録の本文に写っていればそこには残るので、その秘密情報も変更してください。
- **ネットワーク。** アカウント登録も外部のサービスもテレメトリもありません。GitHub を読むのは、あなたの `gh` を通すときだけです。エージェントに見せた記録はセッションの一部になるので、使っているモデルの提供元へ送られます。

残すもの・残さないもの・伏せるもの・消しても残るものの詳細は、[何を記録し、どこに置くか](https://github.com/iroha924/sphica/blob/main/docs/ja/data.md)にあります。集めるもの・使い道・残す期間は[プライバシー](https://github.com/iroha924/sphica/blob/main/docs/ja/privacy.md)にまとめています。

## まだできないこと

- 記録を見せても、エージェントがそれに従うとは限りません。
- 記録になるのは、trace・harvest・glean したものだけです。それ以外の会話は、残した原文として検索できます。
- 自動の trace はエージェントへの依頼なので、流されないこともあります。流したときは、サブスクリプションの使用量を使います。
- DB はマシンごとにあり、マシンの間で共有しません。

シェルのコマンド、レビュー、Codex、エージェントが自分で決めたことについては、[まだできないことの一覧](https://github.com/iroha924/sphica/blob/main/docs/ja/limitations.md)にあります。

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

更新したら、開いているセッションを開き直してください。DB が変わる更新では、`/sphica:init` を 1 回流すよう Sphica が案内します。DB をその場で移行し、記録はそのまま残ります。それまでは Sphica が使えません。Claude Code と Codex の両方で使っているなら、先に両方を更新してください。古いほうは、移行した DB を読めません。

## アンインストール

```text
/sphica:uninstall
```

確認のうえ `~/.sphica`（DB と記録のキュー）を消し、plugin を外すコマンドを表示します:

```bash
claude plugin uninstall sphica@sphica && claude plugin marketplace remove sphica
codex plugin remove sphica@sphica && codex plugin marketplace remove sphica
```

## 困ったとき

まず `/sphica:doctor` を流してください。古くなっているところや、動いていないところを教えてくれます。

何も記録されないときは、`doctor` の Projects にそのリポジトリがあるかを確かめてください。Codex では、Sphica のフックを信頼済みにしたかも確かめてください。
そのほかの症状は[困ったとき](https://github.com/iroha924/sphica/blob/main/docs/ja/troubleshooting.md)にあります。

## セキュリティ

脆弱性は [SECURITY.md](https://github.com/iroha924/sphica/blob/main/SECURITY.md) の手順で、非公開で報告してください。

リリースは、CI が通った PR の head に打った tag から GitHub Actions がビルドし、メンテナーが承認してから公開します。
署名が付いているので、`gh attestation verify` で[自分で確かめられます](https://github.com/iroha924/sphica/blob/main/docs/ja/verify-release.md)。

全体の作りは [ARCHITECTURE.md](https://github.com/iroha924/sphica/blob/main/ARCHITECTURE.md)、セキュリティの主張が成り立つ理由は [ASSURANCE.md](https://github.com/iroha924/sphica/blob/main/ASSURANCE.md) にあります（どちらも英語）。

## 貢献

一緒に面白いものを作りましょう。Sphica はまだ小さく、作りたいものがたくさん残っています。アイデア、バグ報告、質問、PR、どれも歓迎です。誤字の修正や「ここが分かりにくかった」の一言のような小さなものでも、十分な最初の一歩です。

- **どこから始めればいいか分からないとき。** issue で、やってみたいことや困ったことを教えてください。大きな変更は、コードを書く前にここで方向を相談してください。
- **変更ができたら。** リポジトリを fork して PR を出してください。準備、検査、コミットの決まり、レビューの流れは [CONTRIBUTING.md](https://github.com/iroha924/sphica/blob/main/CONTRIBUTING.md)（英語）にあります。
- **そのあと。** PR は、メンテナーが読んで受け入れてから入ります。途中で質問や修正のお願いをすることがあります。マージするのはメンテナーだけです。

動作を追加・変更する PR には、自動テストも一緒に入れます。CI が PR ごとに `bun run verify` を実行します。

参加する人はみな、[行動規範](https://github.com/iroha924/sphica/blob/main/CODE_OF_CONDUCT.md)に従います。誰が何を決めるかは [GOVERNANCE.md](https://github.com/iroha924/sphica/blob/main/GOVERNANCE.md)、これから何をするかは [ROADMAP.md](https://github.com/iroha924/sphica/blob/main/ROADMAP.md) にあります（どれも英語）。

## ライセンス

[MIT](https://github.com/iroha924/sphica/blob/main/LICENSE)。plugin は依存をバンドルしています。それらのライセンスは plugin の中の `THIRD_PARTY_NOTICES.md` にあります。
