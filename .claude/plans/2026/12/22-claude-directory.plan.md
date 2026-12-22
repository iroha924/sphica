---
kind: plan
status: approved
codex_session: none
codex_rounds: 0
approved_at: 2026-12-22
---

# Claude の公式ディレクトリに申請できる形で Sphica を配る

## 要点

- 0.6.78 で、アイコン、表示名、プライバシーの説明へのリンクを Claude 用の `plugin.json` に足す
- `docs/privacy.md` と日本語版を公開し、README からリンクする
- npm で公開済みの配布物をそのまま置くブランチ `claude-directory` を作る。公式ディレクトリはこのブランチを読む
- リリースのたびに、Claude が手元で `node scripts/directory-branch.mjs` を 1 回流してブランチを進める。忘れたら `release:status` が知らせる
- 申請は持ち主が行う。その前に、ポータルの Validate（提出はしない）で止まる点がないかを見る
- 変えないもの: `release.yml` と CI の権限、MCP の挙動、DB、npm からの入れ方、Codex 側

## 持ち主の決定

- まずは Claude の公式ディレクトリだけで進める。Codex とほかの紹介先は扱わない
- アイコンは D 案（扇形 6 枚を組んだ S）
- ビルド済みの配布用ブランチ、アイコンの同梱、プライバシーの説明の公開を 1 つの計画にまとめる

## 目的

`claude-directory` ブランチを指定した申請が、形の問題で止まらずに審査へ進む。

## 対象外

- 申請そのものと、ポータルでの回答（持ち主のアカウントが要る）
- 規約 1.G（会話の履歴、セッションをまたぐ挙動）に合わせた機能の削減。審査の結果を見て別に決める
- `release.yml` からの自動更新。掲載が決まってから見直す
- #434。`release.yml` を変えないので、次に変えるときまで残す
- README への公式ディレクトリからの入れ方。掲載された後に足す
- デモの撮影

## 前提

- ディレクトリは GitHub のフォルダーを読む。ブランチを指定でき、以後のコミットを追う（https://claude.com/docs/plugins/submit.md 、2026-12-22）
- `plugin/dist`、`plugin/db`、`plugin/README.md`、`plugin/THIRD_PARTY_NOTICES.md` は追跡していない（`.gitignore`）。README が無いフォルダーは提出できない（https://claude.com/docs/plugins/pre-submission-checklist.md 、2026-12-22）
- アイコンは正方形の PNG、一辺 512〜2048 px、2 MB 未満。最初に保存か提出をした時点で固定される（`claude plugin validate --profile directory` の出力、2.1.354）
- `icon`、`privacyPolicyUrl`、`supportUrl`、`documentationUrl` は `plugin.json` に書く。知らない最上位の欄は読み込み時に捨てられる（https://code.claude.com/docs/en/plugins/manifest-reference.md 、2026-12-22）。対応の下限の 2.1.139 で読めることは未検証で、A4 で確かめる
- 今の `plugin/` に `claude plugin validate --profile directory --strict` を流すと、指摘はアイコンが無いことの 1 件だけ（2026-12-22 に実行）
- 256 KiB を超える 5 つの bundle と、Node の hook は人の審査に回る見込み（同チェックリスト）。提出は止まらない
- main の ruleset は既定ブランチだけに掛かる（`gh api repos/iroha924/sphica/rulesets`、2026-12-22）
- Codex との議論はしていない。持ち主の Codex が無料プランで `codex exec` が使えないため

## 方針

### マニフェストとアイコン

- `plugin/.claude-plugin/icon.png` に 1024 px の PNG を置く。元の SVG は `docs/assets/icon.svg` に置く
- Claude 用の `plugin.json` に足す: `displayName: "Sphica"`、`icon: "./.claude-plugin/icon.png"`、`documentationUrl`（README）、`supportUrl`（issues）、`privacyPolicyUrl`（main の `docs/privacy.md`）
- `server/test/tarball.test.ts` に検査を足す: アイコンが PNG の正方形で大きさの条件に合うこと、このリポジトリを指す `privacyPolicyUrl` の先のファイルが在ること
- バージョンは `VERSION_SOURCES` の 4 か所を 0.6.78 にする

### プライバシーの説明

- `docs/privacy.md` と `docs/ja/privacy.md`。集めるもの、使い道、送り先、保存期間、消し方、連絡先を書く。細部は `docs/data.md` へリンクする
- Sphica が見せた記録は会話の一部になり、使っているモデルの提供元へ送られることを書く
- `README.md` と `README.ja.md` の「何を記録し、どこに置くか」に、同じ 1 文とリンクを足す

### 配布用ブランチ

- `scripts/directory-branch.mjs`。引数は `--dry-run` だけ。判定は `scripts/lib/directory-branch.mjs` に分けてテストする
- 手順: npm の `latest` を取り出す → `release-finish.mjs` と同じ条件で `gh attestation verify` → リポジトリの外へ展開 → 中身をブランチの根に置いた木を作る → 1 コミットを積んで push
- 確認の条件は 1 か所に置き、`release-finish.mjs` と共有する
- 初回は親の無いコミット。2 回目からはブランチの先頭を親にする。force push はしない
- コミットの件名は `chore: publish sphica <version>`
- 木が先頭と同じなら何もせず成功する。版が先頭より古い、または同じ版で中身が違うなら失敗する
- 作業ツリーと index に触れない（一時の index を使う）。改行の変換はしない
- `release:status` に、ブランチの版を 1 行足す。`latest` と違えば「remaining」に出す。読めなければ「unknown」
- `plugin-release` スキルの「Confirming it arrived」に、この 1 コマンドを足す

## 採った案と棄却した案

Codex とは比べていない。Claude が比べた案だけを書く。

- 採用: npm の配布物をそのまま置く専用ブランチ。棄却: `plugin/dist` を main で追跡する（ビルドの差分が毎回 PR に混ざり、生成物を追跡しない決まりを崩す）
- 採用: 同じリポジトリのブランチ。棄却: 別のリポジトリ（権限と設定の管理が 1 つ増える）
- 採用: 手元で 1 コマンド。棄却: `release.yml` のジョブ（掲載されるか分からない段階で、書き込み権限のあるジョブを増やす）
- 採用: npm から取り直して証明を確かめる。棄却: 手元で bundle したものを push する（公開したものと同じだと言えない）

## 手順

- S1: アイコンとマニフェストの欄、その検査、バージョン
- S2: プライバシーの説明と README
- S3: 配布用ブランチのスクリプト
- S4: `release:status` とスキルの手順

## 完了条件

- A1: `caffeinate -i mise exec -- bun run verify` → 終了コード 0
- A2: `mise exec -- bun run bundle && claude plugin validate ./plugin --profile directory --strict` → 指摘なし、終了コード 0
- A3: `bun run release:plan -- --base v0.6.77` → `plugin`
- A4: 使い捨ての HOME と Claude Code 2.1.139 で導入して起動 `claude plugin install sphica@<手元のマーケットプレイス>` → 読み込んだ hook とスキルの数が、足した欄を外した場合と同じ
- A5: 0.6.78 の公開後に `node scripts/directory-branch.mjs` → `claude-directory` ができ、木が npm の配布物と一致する
- A6: 2 回目の `node scripts/directory-branch.mjs` → 何もせず終了コード 0
- A7: `claude-directory` を使い捨ての場所に clone し、`claude plugin validate <clone> --profile directory --strict` → 指摘なし
- A8: `bun run release:status` → 配布用ブランチの行が「same files as npm latest」で、残りの作業が無い
- A9: 持ち主がポータルで Validate を押す `https://claude.ai/directory/manage` → 「Blocking」が 0 件

## リスク

- 規約 1.G を理由に却下される → 異議申し立てか、機能を絞った版を別に考える。ブランチは消せば元に戻る
- 名前 `sphica` が取られている → A9 で分かる。別名にすると既存の利用者に響くので、持ち主に聞く
- ディレクトリから入れた人は CLI を別に入れる必要があり、自動更新で CLI とずれる → README の導入の節が申請の説明文になるので、CLI が要ることはそこで伝わる。DB の世代が上がる版では、今と同じく更新の案内が出る
- ブランチを進め忘れる → `release:status` が「remaining」に出す
- アイコンは最初の保存で固定される → 0.6.78 の前にポータルで下書きを作らない

## 未解決

なし

## 変更履歴

- 2026-12-22 / A4 を `plugin validate` から実際の読み込みに変えた / 2.1.139 の `plugin validate` は新しい欄を Unrecognized keys のエラーにするが、導入と読み込みは欄の有無で同じだった（hook 10 件、スキル 9 件） / Go は不要（範囲は同じ）
- 2026-12-22 / `doctor` と `uninstall` が案内するコマンドに、実際の入手元の名前を使う変更を足した / 公式ディレクトリから入れると、`sphica` と決め打ちした更新の案内が失敗すると出荷のレビューで分かった / 持ち主の Go あり（2026-12-22）
- 2026-12-22 / `claude-directory` ブランチの ruleset（作成・更新・削除・強制 push を管理者だけに限る）を、最初の push の直前に足すことにした / 保護が無いと、`npm-release` の承認なしに利用者へコードを配れる / 持ち主の Go あり（2026-12-22）
- 2026-12-22 / `release:status` は、ブランチのバージョンではなく、中身が npm の latest と同じかを出す形に変えた / ブランチが名乗るバージョンは、push した人が書ける / Go は不要（範囲は同じ）
- 2026-12-22 / 保護ルールが足りない間は、`scripts/directory-branch.mjs` が push を断るようにした / 手順書だけでは忘れられる / Go は不要（保護を入れることは Go 済み）
- 2026-12-22 / S3 の判定をやめ、ブランチの木が npm の `latest` と違えば、前に何があっても `latest` を上に積む形にした。保護ルールは素通りできる人も確かめる。`doctor` のバージョンの扱いとプライバシーのページも直す / 前の中身を判定する作りから、3 回続けて穴が見つかった / 2026-12-22 に Go
- 2026-12-22 / バージョンを 0.6.78 に変えた / `doctor` の安全の修正を 0.6.77（#436）として先に出した / 持ち主の Go あり（2026-12-22）
- 2026-12-22 / DB がまだ無いときも、送信待ちのキューに今の上限（30 日・1,000 件）を働かせる変更を足した。DB が在って開けないときは何も捨てない。`doctor` は、プラグインが有効かどうかを判断するのをやめる / 公式ディレクトリから入れて `sphica init` をしない人の発言が、期限なしで溜まると分かった。有効かどうかは、今いるフォルダの設定で答えが変わる / 棄却: 説明にだけ書く（期限なしで溜まり続ける） / 失うもの: DB を消すか移したままだと、登録したリポジトリの未送信の分も上限を超えると消える / 持ち主の Go あり（2026-12-22）
- 2026-12-22 / 上の変更の条件を狭めた。捨てるのは、DB がいつもの場所（`~/.sphica/sphica.db`）にファイルもリンクも無いときだけにし、`spool/calls/` は捨てない / つながっていないディスクにある DB を「無い」と判断して捨てる穴と、`calls/` を期限で消さないという 2026-10-05 の持ち主の決定との衝突が見つかった / 棄却: 捨てる処理ごと外して説明にだけ書く（もう一度重い指摘が出たら、この案に切り替える） / 残る弱点: `SPHICA_DB` が届かないアプリを併用すると、上限を超えた分が消えることがある / 持ち主の Go あり（2026-12-22）
