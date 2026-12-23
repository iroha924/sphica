---
kind: plan
status: approved
codex_session: なし（持ち主の Codex は無料プランで codex exec が使えず、議論を流していない）
codex_rounds: 0
approved_at: 2026-12-23
---

# Azure DevOps と GitLab.com の同じリポジトリを、URL の書き方によらず 1 つのプロジェクトとして扱う

## 要点

- Azure DevOps は HTTPS・SSH・旧 URL（visualstudio.com）・プロジェクト名を省いた短い URL を同じリポジトリとみなす。GitLab.com は大文字と小文字の違いと、443 番ポート用の SSH ホストを同じとみなす
- すでに分かれているプロジェクトは、更新後の `/sphica:init` で 1 つに統合する。記録が両方にあっても統合し、移行の前にバックアップを取る
- 統合すると中身が食い違うデータが見つかったときだけ、何も変えずに止めて一覧を出す
- データベースの revision を 14 から 15 に上げ、0.8.2 として出す。更新後に登録済みのリポジトリのどれかで `/sphica:init` を 1 回実行するまで、検索と記録の保存は止まる（会話の取り込みは続く）
- 変えないもの: GitHub の扱い、自前で運用する GitLab と Azure DevOps Server、プルリクエストの取り込み

## 持ち主の決定

- 会社では GitHub ではなく Azure DevOps を使っており、同じような利用者のことも考える。GitLab の利用者もいる可能性がある（2026-12-23）
- 同じリポジトリを 1 つのプロジェクトとして扱う段階だけを、先に計画してリリースする。プルリクエストの取り込みは後（2026-12-23）
- 過去の決定 `trace:e719121b-5987-4cae-ad46-9b2ce03f6ae5/project-key-normalize`（2026-10-02）は、中身のあるプロジェクトどうしの統合を採らなかった。この計画はそこを「統合する」に改め、持ち主が Go で同意した（2026-12-23）

## 目的

- 同じリポジトリを HTTPS と SSH のどちらで開いても、同じ記録が見つかり、同じプロジェクトに記録される
- すでに分かれた記録が、更新後に 1 つのプロジェクトから検索できる

## 対象外

- プルリクエスト・マージリクエストの取り込み（次の計画）
- 自前の GitLab と Azure DevOps Server。ホスト名だけでは種類が分からず、大文字と小文字を区別するサーバーのリポジトリを混ぜるおそれがある
- 名前の変更や移管で URL が変わったリポジトリ。旧名は別のリポジトリが使えるので、URL だけでは同じと言えない
- `ssh://` の v1・v2 形式（`/_ssh/`）。公式の説明が見つからない。今と同じ key のままにする

## 前提

- 今の key は host を小文字にし、github.com だけ全体を小文字にする（server/src/project.ts の `normalizeKey`、db/schema.sql の `project_key_normal_insert` と `project_key_normal_update`）
- session の id は project の id・ホスト・外部 id から作る（server/src/knowledge.ts の `sessionId`）。project を移すと id の付け替えが要る
- session の id を持つ場所は `session.id`、`source.session_id`、`source.artifact`、`source_forgotten.artifact`、`edit_observation.session_id`、`extraction_run.session_id` と `target`、`delivery.session_id`、`artifact_link`（db/schema.sql）
- harvest と glean は github.com だけを読む（server/src/github.ts）。統合の対象になるプロジェクトに PR の source は無い
- Azure DevOps の URL の形（2026-12-23 取得）: `https://dev.azure.com/{org}/{project}/_git/{repo}`、`git@ssh.dev.azure.com:v3/{org}/{project}/{repo}`（learn.microsoft.com の use-ssh-keys-to-authenticate）、`https://{org}.visualstudio.com/[DefaultCollection/]{project}/_git/{repo}`（move-git-repos-between-team-projects）。旧 URL は今も使え、org 名は同じ（work-with-urls）
- project と repo が同名のとき、API は `https://dev.azure.com/{org}/_git/{repo}` を正規の URL として返す（REST の git/repositories/list の応答例）。空白は HTTPS も SSH も `%20`（repo-rename）
- `{org}@vs-ssh.visualstudio.com:v3/{org}/{project}/{repo}` はホストだけが公式で、完全な形は .NET の sourcelink と Azure の CLI 拡張のソースによる。`_full` は旧版の docs（limited-refs）、`_optimized` は sourcelink のソースによる
- gitlab.com は `gitlab-org/gitlab-runner` と `GitLab-Org/GitLab-Runner` で同じ HEAD を返した（2026-12-23 に `git ls-remote` で実測）。443 番の SSH は `altssh.gitlab.com`（docs.gitlab.com/user/gitlab_com）
- Azure DevOps の org 名は旧 URL のホスト名になるので、大文字と小文字を区別できない。project 名も区別しない（`dnceng/public` と `DNCENG/PUBLIC` で REST API が同じ id を返した。2026-12-23 に実測）。repo 名も区別しない（公式には書かれていない。持ち主が会社のリポジトリで、repo 名を大文字に変えた URL の `git ls-remote` が通ることを 2026-12-23 に確かめた）
- 持ち主の Mac の DB に該当するプロジェクトは無い。会社 PC で分かれているかは未確認

## 方針

- key の形は `git:dev.azure.com/{org}/{project}/_git/{repo}` にそろえる。今の HTTPS の key が、大文字を含まなければ変わらない。すべて ASCII で小文字にし、各部分は percent-encoding を解いてから付け直す（解けない部分はそのまま）。短い URL は project を repo と同じ名前とみなす。`_full` と `_optimized` は外す
- 上の形として読めない Azure の URL は、今と同じ key のままにする
- `altssh.gitlab.com` は `gitlab.com` にし、gitlab.com の key は全体を小文字にする
- 表示名は `{org}/{project}/{repo}`（`_git` を出さない）
- 正規化は `normalizeKey` の 1 か所に置く。capture は今までどおり書かれたままの key を queue に入れ、送るときに正規化して探す。古いプラグインが queue に入れた分も新しいプラグインが送れる
- DB の trigger は key を作り直さず、残ってはいけない形だけを拒む: 大文字を含む gitlab.com と dev.azure.com の key、`altssh.gitlab.com`、`v3/` で始まる `ssh.dev.azure.com` と `vs-ssh.visualstudio.com`、`_git` を含む `*.visualstudio.com`。`normalizeKey` の結果を trigger が拒まないことをテストで固定する
- revision 15 は SQL で trigger を替え、JS の段（revision 10 の `judgeEveryRecord` と同じ場所）で統合する。同じトランザクションの中で行い、前後で件数を照合する
- 残すプロジェクトは session の多いほう、同数なら id の小さいほう。移す session は id を作り直し、前提に挙げた場所をすべて付け替える。更新を拒む trigger は、段の中で外して定義どおり作り直す
- 途中で remote を変えた session は両方のプロジェクトにあり得る。1 つの session にまとめ、開始時刻は早いほうを残す
- 記録の key が重なったら、移す側の末尾に `-2` のように番号を付ける。作業の key が重なったら、更新の新しいほうが元の key を保つ。変えたものはすべて init の出力に出す
- 同じ session・同じメッセージ id で本文が違うときは止め、何も変えずに一覧を出す

## 採った案と棄却した案

- 採用: 中身のあるプロジェクトどうしも統合する。棄却: 前回と同じく止める（止まると検索と記録がすべて使えず、利用者が自分で直す手段も無い。HTTPS と SSH の違いは、大文字と小文字の違いより起きやすい）
- 採用: HTTPS の形を key にする。棄却: `_git` を除いた短い形（分かれていない利用者の key まで全部変わる）
- 採用: trigger は残ってはいけない形だけを拒む。棄却: 正規化を SQL でも書く（percent-encoding を SQL で解くことになり、JS とずれる）
- 採用: gitlab.com だけを小文字にする。棄却: 知らないホストも小文字にする（区別するサーバーで別のリポジトリが混ざる）
- 採用: 統合は init の移行で 1 回だけ行う。棄却: 検索のたびに 2 つのプロジェクトを読む（すべての読み書きに影響し、分かれたまま残る）

## 手順

- S1: 正規化（`normalizeKey`・`identify` の表示名）とその単体テスト
- S2: revision 15 の schema・移行の SQL・新しい trigger・前の revision の fixture
- S3: 統合の JS の段と、重なり・停止・件数の照合のテスト
- S4: 受け入れケース（HTTPS で記録し、SSH で見つかる）、英日の docs、バージョン 0.8.2

## 完了条件

- A1: `mise exec -- bun run verify` → 終了コード 0
- A2: `node --test server/test/project.test.ts` → 前提に挙げた Azure の全形式が同じ key になり、別の project・別の repo は別の key になる
- A3: `node --test server/test/migrate.test.ts` → revision 14 で HTTPS と SSH に分かれ、両方に会話と記録がある DB が 1 つになり、source・記録・引用の件数が前後で同じで、`foreign_key_check` が空
- A4: `node --test server/test/migrate.test.ts` → 統合した後に同じ会話を送り直しても、session と source が増えない
- A5: `node --test server/test/migrate.test.ts` → 本文の食い違う DB では止まり、revision 14 のまま中身が変わらない
- A6: `SPHICA_DB=<持ち主の DB の写し> node plugin/dist/cli.js init --cwd <git の外の一時ディレクトリ>` → revision 15 になり、全テーブルの行数が変わらない

## リスク

- 別々のリポジトリを 1 つに混ぜる → 対象を公式に確かめた形に限る。混ざったら移行前のバックアップに戻す
- 付け替え漏れで引用や配信の記録が切れる → 件数の照合と `foreign_key_check` が合わなければ、移行全体を取り消す
- 更新したのに init を実行せず、検索が止まったままになる → リリースノートの先頭に書く

## 未解決

なし

## 変更履歴
