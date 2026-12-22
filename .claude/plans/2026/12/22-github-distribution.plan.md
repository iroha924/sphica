---
kind: plan
status: approved
codex_session: none
codex_rounds: 0
approved_at: 2026-12-22
---

# npm をやめ、GitHub だけから Sphica を入れられるようにする

## 要点

- 0.7.0 から、プラグインを GitHub のタグ `plugin-v<version>` から配る。npm への公開はやめる
- 入れる手順は「marketplace を足す、plugin を入れる、`/sphica:init`」の 3 つになり、npm もターミナルも要らない
- `sphica init`、`sphica doctor`、`sphica uninstall` は Skill（`/sphica:init` など、Codex では `$sphica:init`）から動かす
- リリースは今と同じく、タグを push し、持ち主が 1 回承認し、CI が公開と merge をする。承認の環境の名前は `plugin-release` に変える
- npm の `sphica` は消さず、非推奨の印を付けて残す。消すと、他人が同じ名前で公開できてしまうため
- 変えないもの: DB と保存済みの記録、記録・配信・検索の挙動、MCP のツール、対応する Node とホストのバージョン

## 持ち主の決定

- npm から GitHub へ完全に移行する。利用者がまだいないので、2 段階に分けず 1 回で行う
- `init`、`doctor`、`uninstall` は Skill にする
- Skill から動かすので、CLI は小さくし、そのためだけに入れていたライブラリを外す

## 目的

npm を使えない PC でも、Claude Code と Codex に Sphica を入れて、初期設定と記録ができる。

## 対象外

- 会社の PC の規則で外部のプラグインや GitHub が止められている場合。配り方では解決しない
- 配信の当たりやすさなど、機能の改善
- 公式ディレクトリへの申請。組織の確認が要り、今は出せない
- 開発で使う npm のパッケージ（`server/bun.lock`）と、CI で梱包に使う `npm pack`。`npm pack` はレジストリに接続せず、利用者の PC では動かない
- 古い `npm i -g sphica` を見つける処理。利用者がいないので、持ち主の PC から手で外す

## 前提

2026-12-22 に、一時的な HOME と手元の git リポジトリで試した。Claude Code 2.1.355、Codex 0.163.0。

- `{"source":"git-subdir","url":…,"path":"plugin","ref":"<タグ>"}` で、両方のホストに入る。キャッシュは 5.7 MB で `.git` を含まない
- `ref` のタグを変えると、普段の更新の操作で両方とも新しいバージョンになる。npm の source で入れた 0.6.78 からも、同じ操作で切り替わる
- `{"source":"url"}` でブランチの根を配ると、Codex のキャッシュにリポジトリの履歴 22 MB が付き、`doctor` が中身の違いと誤って知らせる。このため採らない
- npm を失敗させた環境でも、`claude-directory` ブランチから入れたプラグインで、`init`、会話の保存、2 つの MCP サーバーの起動が通った。会話の保存は hook に入力を直接渡して確かめた
- `core.autocrlf=true` の git は、`.gitattributes` が無いと配布物を CRLF に書き換える（`schema.sql` で 1,338 行）。`* -text` を置くと書き換えない
- `git-subdir` は Claude Code 2.1.69 からある（公式の CHANGELOG）。対応の下限は 2.1.139
- 「immutable releases」は有効。タグ `v*` は管理者だけが作れる（`gh api`）
- 未検証: Codex のサンドボックスから `init` が `~/.sphica` に書けるか。A7 で確かめる
- 未検証: Skill を実際の会話から呼んだときの動き。モデルの呼び出しが要るため、A6 で確かめる
- 未検証: GITHUB_TOKEN で `plugin-v*` のタグを push できるか。`contents: write` があれば通る見込みだが、初回のリリースで分かる。失敗しても main は変わらない
- Codex との議論はしていない。持ち主の Codex が無料プランで `codex exec` が使えないため

## 方針

### 配る中身

- タグ `plugin-v<version>` は、配布物だけを持つ、親の無いコミットを指す。中身は `plugin/`（今の npm の tarball と同じファイル）と `.gitattributes`（`* -text`）だけ
- `.claude-plugin/marketplace.json` の source は `{"source":"git-subdir","url":"https://github.com/iroha924/sphica.git","path":"plugin","ref":"plugin-v0.7.0"}`。バージョンはこの `ref` から読む
- `VERSION_SOURCES` の 4 か所を同じバージョンにする決まりは残す
- `plugin/package.json` は、バージョンの元と梱包するファイルの一覧として残す。`"private": true` を足して誤った公開を止め、`bin` と `keywords` は消す
- 梱包は `npm pack` のまま。`check-tarball.mjs` などの検査がそのまま使える

### Skill

- `plugin/skills/{init,doctor,uninstall}/SKILL.md` と、それぞれの `agents/openai.yaml`
- Claude Code は `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" <command>`、Codex は Skill のディレクトリから見た `../../dist/cli.js` を動かす。グローバルの `sphica` は使わない
- `init` と `uninstall` は、利用者が打ったときだけ動く（`disable-model-invocation: true` と `allow_implicit_invocation: false`）。`init` は GitHub の持ち主を登録するため、AI の判断では始めさせない
- `doctor` は読むだけなので、AI からも始められる。`--reindex` は書き込むため、利用者が頼んだときだけ付ける
- 引数は CLI にあるフラグに限って渡し、利用者の文字列をそのまま shell に貼らない
- `uninstall` は、消えるものを見せて確認を取ってから `--yes` を付ける。プラグインを外す手順は最後に見せる
- 出力の結果と直し方はそのまま伝え、`allowed-tools` には Bash を入れない（実行の前に利用者が見られるようにする）
- CLI のコマンドは `init`、`doctor`、`uninstall` の 3 つのまま増やさない
- CLI の引数は `node:util` の `parseArgs` で読み、表示は字下げの文字だけにする。`@stricli/core`、`@clack/prompts`、`fast-wrap-ansi` を外す。端末での確認の質問もなくし、`uninstall` は `--yes` が無ければ何も消さない

### 案内の文と doctor

- `server/src` の文にある `sphica init` などは、1 つの関数で組み立てて「`/sphica:init`（Codex では `$sphica:init`）」に変える
- DB が古いときの案内は、npm の手順をやめて `/sphica:init` だけにする
- `doctor` は「npm package versions」の節をなくし、動いているプラグインと両ホストのキャッシュを比べる。`npm` は起動しない
- プラグインが壊れて Skill が動かないときの、`node <キャッシュ>/dist/cli.js doctor` の打ち方を troubleshooting に書く

### リリース

- `v<version>` を PR の先頭に付けて始める点、承認の前後の検査、承認が 1 回だけの点は変えない
- 承認の後に、`publish` が次の順で行う: 検査した tarball と同じか確かめる → 来歴と SBOM の証明を付ける → 配布物のコミットを作り、`plugin-v<version>` を push
- `plugin-v<version>` がすでにあれば止める。上書きはしない
- 利用者に届くのは、続く `merge` で main の `marketplace.json` が変わったとき。それより前に失敗しても、誰にも影響しない
- `finish` は、タグの中身と証明付きの tarball が一致するか、main の `ref` がそのタグかを確かめ、tarball を付けて GitHub Release を作る
- 依存だけの PR の比較は、npm の公開物ではなく、直前の `plugin-v*` の中身と比べる
- PR で流す `finish` の試しは、`plugin-v*` が 1 つも無いときだけ、その旨を出して通す。初回のリリースの後の PR で、この例外を消す
- #434（中断したジョブで `report-failure` が黙る）を同じ PR で直す。この issue は、`release.yml` を次に変えるときに直すと決めてある
- 外向きの通信の許可から npm を外す

### PR の前後で GitHub と npm に行う設定

1. タグを付ける前: 環境 `plugin-release` を `npm-release` と同じ条件で作る。`plugin-v*` のタグの更新と削除を誰にも許さない ruleset を足す。作成は許す（CI が作るため。先に作られていたら公開が止まる）
2. 0.7.0 が届いた後: `npm-release` 環境、`claude-directory` ブランチとその ruleset を消す
3. 同じく後: 持ち主が `npm deprecate` を打ち、npm の trusted publisher を外す（npm の認証が要るため）
4. 同じく後: 公開済みの Zenn の記事の「入れ方」を直す。DEV の記事は README へのリンクだけなので直さない

1、2、4 は Claude が行う。2 と 4 は、行う前に対象を示して持ち主に確かめる。

## 採った案と棄却した案

- 採用: リリースごとのタグに配布物を置く。棄却: 1 本のブランチを進める（main の内容と配る中身が別々に変わり、どのバージョンが届くか決まらない）
- 採用: `git-subdir`。棄却: `url` でブランチの根を配る（Codex に履歴 22 MB が付く）
- 採用: 同じリポジトリのタグ。棄却: 配布専用のリポジトリ（CI に別リポジトリへ書ける鍵を置くことになる。今は秘密の値を 1 つも置いていない）
- 採用: 配布物を main で追跡しない。棄却: main に `dist` を入れて `./plugin` を指す（PR のたびに生成物の差分が付き、main への push がそのまま配布になる）
- 採用: npm は非推奨にして残す。棄却: 取り下げる（名前が空き、他人が偽物を置ける）
- 採用: Skill から今の CLI を動かす。棄却: MCP のツールにする（モデルが呼ぶサーバーに、DB の作成と持ち主の登録の権限を渡すことになる）
- 採用: 1 回で移る（持ち主の決定）。棄却: npm への公開をしばらく続ける

## 手順

- S1: marketplace の source、バージョンの読み取り元、`plugin/package.json` を GitHub 向けに変え、0.7.0 にする
- S2: `init`、`doctor`、`uninstall` の Skill を足す
- S3: 案内の文と `doctor` から npm を外す
- S4: 配布物のタグを作る処理と、その検査を足す
- S5: リリースの検査、仕上げ、依存の比較を、タグを見る形に変える
- S6: `release.yml` を npm 無しに変え、#434 を直す
- S7: `claude-directory` 向けの処理を消し、`release:status` を直す
- S8: Windows の CI で、改行を書き換える設定の git から入れた配布物が変わらないことを確かめる
- S9: 利用者向けの文書を英日とも直す
- S10: 開発者向けの文書と決まりを直す
- S11: CLI の引数の読み取りと表示を小さく書き直し、ライブラリを 3 つ外す

## 完了条件

- A1: `mise exec -- bun run verify` → 全部通る
- A2: `git grep -nE "npm i -g|npm publish|npm-release|registry\.npmjs" -- . ":!.claude/plans" ":!server/evals"` → 出るのは、npm の旧パッケージが非推奨であることの説明だけ
- A3: `node scripts/plugin-tag.mjs --tgz <梱包した tarball> --remote <手元の空のリポジトリ>` → タグができ、中身が tarball と一致し、2 回目は失敗する
- A4: `claude plugin install sphica@sphica` → （一時的な HOME、`npm` は必ず失敗する、A3 のリポジトリを指す marketplace）入り、`npm` は 1 度も呼ばれない
- A5: `codex plugin add sphica@sphica` → （A4 と同じ条件）入り、キャッシュに `.git` が無い
- A6: `claude` → 一時的な DB での会話から `/sphica:init`、`/sphica:doctor`、`/sphica:uninstall` を打つと、登録、診断、確認の後の削除が通る
- A7: `codex` → 一時的な HOME での会話から持ち主が `$sphica:init` と `$sphica:doctor` を打つと、登録と診断が通る。書き込みに許可が要るなら、その手順が Skill と文書にある
- A8: `gh pr checks` → 全部成功。`release` の試しと Windows のジョブを含む
- A9: `gh attestation verify sphica-0.7.0.tgz --repo iroha924/sphica` → （公開の後）通り、`plugin-v0.7.0` の `plugin/` と中身が一致する
- A10: `claude plugin update sphica@sphica && codex plugin add sphica@sphica` → （公開の後、持ち主の PC）両方 0.7.0 になり、`doctor` に直すものが出ない。DB の記録の件数が前と同じ

## リスク

- PR を手で merge し、タグが無いまま main の `ref` が変わる → 新しく入れる人が失敗する。今の npm と同じ危険で、merge は CI に任せる決まりを Skill に残す。起きたら `ref` を直前のタグへ戻す
- Codex のサンドボックスが `init` の書き込みを止める → Skill が許可を求める手順を案内する。それでも無理なら、ターミナルで打つコマンドを示す
- `publish` の権限の不足でタグを push できない → main は変わらない。直して新しいバージョンで出し直す
- 公開した 0.7.0 が動かない → 直した新しいバージョンを出す。急ぐときは `ref` を戻す案を持ち主に出す。0.6.78 へ戻すには npm の source に戻すことになる
- 持ち主の PC に古い `npm i -g sphica` が残る → A10 の後に `npm uninstall -g sphica` を行う

## 未解決

なし

## 変更履歴

- 2026-12-22 / S11 を足した / 持ち主が、Skill にするなら CLI とその依存を減らすよう求めた / Go は要らない（持ち主の指示そのもの）

