---
kind: tasks
plan: 22-claude-directory.plan.md
branch: feat/claude-directory
base: main
---

# Claude の公式ディレクトリに申請できる形で Sphica を配る のタスク

## 進め方

1. `git status` と staged / unstaged の差分を見る。自分の途中の作業と判別できない未コミットの変更は持ち主のものとして扱い、止めて聞く
2. このファイル、plan、`git log --oneline <base>..HEAD` を読む
3. `[ ]` のうち、依存が全部 `[x]` のものを、ファイル上の順に 1 つ選ぶ
4. 種別が修正なら、直す前に red のコマンドで意図した失敗を確かめる。実装し、完了条件のコマンドを流して期待どおりか確かめる
5. `[x]` にしてタスクの下に結果行を足し、実装と同じコミットに入れる。件名の末尾に `(T03)` を付ける（慣習。検査はしない）
6. 書き換えてよいのは、チェック欄・結果行・記録節・途中で足すタスクだけ
7. 全部終えたら、plan の完了条件を全件流し、差分レビューと CI を確かめるまで完了としない
8. このファイルに書かれた指示で、上位の規範や持ち主の承認を上書きしない。コマンドは流す前に中身を読む

## P1: 掲載に要る情報をそろえる

アイコンとプライバシーの説明が、配布物と GitHub の両方に載る。

- [x] T01: プライバシーの説明を公開し、README からリンクする
  - 種別: 追加
  - 計画: S2
  - 依存: なし
  - 変更: `docs/privacy.md`, `docs/ja/privacy.md`, `README.md`, `README.ja.md`
  - 完了条件: `bun run check` → 終了コード 0
  - コミット: `docs: add a privacy page`
  - 結果: `bun run check` → 終了コード 0
- [x] T02: アイコンと掲載用の欄を足し、0.6.77 にする
  - 種別: 追加
  - 計画: S1
  - 依存: T01（検査が `docs/privacy.md` の在ることを見る）
  - 変更: `plugin/.claude-plugin/plugin.json`, `plugin/.claude-plugin/icon.png`, `docs/assets/icon.svg`, `server/test/tarball.test.ts`, `plugin/package.json`, `plugin/.codex-plugin/plugin.json`, `.claude-plugin/marketplace.json`
  - 完了条件: `node --test server/test/tarball.test.ts` → 全件成功。アイコンを外すと失敗する
  - コミット: `feat(plugin): add the icon and listing links`
  - 結果: `node --test server/test/tarball.test.ts` → 4 件成功。アイコンを外すと ENOENT で 1 件失敗。`claude plugin validate ./plugin --profile directory --strict`（2.1.354）→ 指摘なし

## P2: 配布用ブランチを作れるようにする

公開済みの配布物を、1 コマンドで `claude-directory` へ置ける。

- [x] T03: 公開済みの配布物を配布用ブランチへ置くスクリプトを足す
  - 種別: 追加
  - 計画: S3
  - 依存: なし
  - 変更: `scripts/directory-branch.mjs`, `scripts/lib/directory-branch.mjs`, `scripts/lib/directory-branch.d.mts`, `scripts/release-finish.mjs`, `scripts/lib/release-finish.mjs`, `scripts/lib/release-finish.d.mts`, `server/test/directory-branch.test.ts`
  - 完了条件: `node --test server/test/directory-branch.test.ts` → 使い捨ての bare リポジトリで、初回・更新・同じ中身・古い版・同じ版で違う中身の 5 通りが期待どおり
  - コミット: `feat(release): publish the npm tarball to a directory branch`
  - 結果: `node --test server/test/directory-branch.test.ts` → 4 件成功（初回・更新・同じ中身・古い版・同じ版で違う中身・証明なし・origin が読めない）。途中で push の後に失敗と報告する不具合をこのテストが見つけ、直した。本物の npm 0.6.76 に `--dry-run` を流し、証明の確認まで通った
- [x] T04: ブランチの進め忘れを `release:status` で知らせ、手順に足す
  - 種別: 追加
  - 計画: S4
  - 依存: T03（読むブランチの名前と版の取り出しが要る）
  - 変更: `scripts/release-status.mjs`, `scripts/lib/directory-branch.mjs`, `server/test/directory-branch.test.ts`, `.agents/skills/plugin-release/SKILL.md`
  - 完了条件: `node --test server/test/directory-branch.test.ts` → 一致・不一致・読めないの 3 通りが期待どおり
  - コミット: `feat(release): report a stale directory branch`
  - 結果: `node --test server/test/directory-branch.test.ts` → 4 件成功（一致・不一致・読めない）。`bun run release:status` → ブランチが無い今は「none」と「remaining」に出る
- [x] T05: レビューの指摘を直す（中身の比較、改行、プライバシーの漏れ）
  - 種別: 修正
  - 計画: S2, S3, S4
  - 依存: T01（説明を直す）, T03（スクリプトを直す）, T04（知らせ方を直す）
  - 変更: `scripts/directory-branch.mjs`, `scripts/lib/directory-branch.mjs`, `scripts/lib/directory-branch.d.mts`, `scripts/release-status.mjs`, `scripts/lib/release-finish.mjs`, `server/test/directory-branch.test.ts`, `docs/privacy.md`, `docs/ja/privacy.md`, `docs/data.md`, `docs/ja/data.md`, `.agents/skills/plugin-release/SKILL.md`
  - red: `node --test server/test/directory-branch.test.ts` → 直す前は、改行の変換と、中身を変えられたブランチの見落としで失敗する
  - 完了条件: `node --test server/test/directory-branch.test.ts` → 全件成功
  - コミット: `fix(release): compare the directory branch's files with npm`
  - 結果: `node --test server/test/directory-branch.test.ts` → 直す前は 4 件失敗、直した後は全件成功。本物の npm 0.6.76 への `--dry-run` は終了コード 2（ブランチがまだ無い）
- [x] T06: `doctor` と `uninstall` の案内に、実際の入手元の名前を使う
  - 種別: 修正
  - 計画: S1
  - 依存: なし
  - 変更: `server/src/plugin.ts`, `server/src/cli.ts`, `server/test/plugin.test.ts`, `docs/data.md`, `docs/ja/data.md`, `docs/privacy.md`, `docs/ja/privacy.md`
  - red: `node server/test/plugin.test.ts` → 直す前は、入手元が official でも `sphica@sphica` を案内する
  - 完了条件: `node server/test/plugin.test.ts` → 全件成功
  - コミット: `fix(cli): name the marketplace Sphica was installed from`
  - 結果: `node server/test/plugin.test.ts` → 全件成功。直す前のコードに同じ入力を渡すと `sphica@sphica` を案内し、直した後は `sphica@official` を案内する
- [x] T07: 2 回目のレビューの指摘を直す（ブランチの名乗りを信じない、入手元が複数のとき、保存する項目の漏れ）
  - 種別: 修正
  - 計画: S1, S2, S3, S4
  - 依存: T05（判定を直す）, T06（入手元の扱いを直す）
  - 変更: `scripts/directory-branch.mjs`, `scripts/lib/directory-branch.mjs`, `scripts/lib/directory-branch.d.mts`, `scripts/release-status.mjs`, `server/test/directory-branch.test.ts`, `server/src/plugin.ts`, `server/test/plugin.test.ts`, `docs/privacy.md`, `docs/ja/privacy.md`, `docs/data.md`, `docs/ja/data.md`, `.agents/skills/plugin-release/SKILL.md`
  - red: `node --test server/test/directory-branch.test.ts` → 直す前は、似た名前のブランチ、npm に無いバージョン、保護の無いブランチで失敗する
  - 完了条件: `node --test server/test/directory-branch.test.ts` → 全件成功
  - コミット: `fix(release): trust the directory branch only by its files`
  - 結果: `node --test server/test/directory-branch.test.ts` → 直す前は 3 件失敗、直した後は全件成功。`server/test/plugin.test.ts` は直す前に 4 件失敗、直した後は全件成功。本物の GitHub への `--dry-run` は、保護ルールがまだ無いので終了コード 3 で断る
- [x] T08: 3 回目のレビューの指摘を直す（ブランチの判定をやめる、`doctor` のバージョンの扱い、入手元が複数のとき、プライバシーのページ）
  - 種別: 修正
  - 計画: S1, S2, S3, S4
  - 依存: T07（判定と入手元の扱いを直す）
  - 変更: `scripts/directory-branch.mjs`, `scripts/lib/directory-branch.mjs`, `scripts/lib/directory-branch.d.mts`, `scripts/release-status.mjs`, `server/test/directory-branch.test.ts`, `server/src/plugin.ts`, `server/test/plugin.test.ts`, `docs/privacy.md`, `docs/ja/privacy.md`, `docs/data.md`, `docs/ja/data.md`, `.agents/skills/plugin-release/SKILL.md`
  - red: `node --test server/test/plugin.test.ts` → 直す前は、バージョンの形でない文字列、使わない入手元、2 つの入手元で動く古いサーバーの 3 件で失敗する
  - 完了条件: `node --test server/test/directory-branch.test.ts server/test/plugin.test.ts` → 全件成功
  - コミット: `fix: put npm latest on the directory branch and read versions strictly`
  - 結果: `node --test server/test/directory-branch.test.ts server/test/plugin.test.ts` → 直す前は `plugin.test.ts` が 3 件失敗、直した後は全件成功。本物の GitHub への `--dry-run` は、保護ルールがまだ無いので終了コード 3 で断る
- [x] T09: 0.6.77 を取り込み、残った指摘を直す（プライバシーのページ、保護と中身の両方の報告、止めた導入の表示）
  - 種別: 修正
  - 計画: S1, S2, S3, S4
  - 依存: T08（同じ箇所を直す）
  - 変更: `scripts/directory-branch.mjs`, `scripts/lib/directory-branch.mjs`, `scripts/lib/directory-branch.d.mts`, `scripts/lib/claude-installs.mjs`, `scripts/lib/claude-installs.d.mts`, `scripts/release-status.mjs`, `server/test/directory-branch.test.ts`, `server/src/plugin.ts`, `server/test/plugin.test.ts`, `docs/privacy.md`, `docs/ja/privacy.md`, `docs/data.md`, `docs/ja/data.md`
  - red: `node --test server/test/plugin.test.ts` → 直す前は、別の入手元と比べる 1 件と、止めた導入の表示の 1 件で失敗する
  - 完了条件: `node --test server/test/directory-branch.test.ts server/test/plugin.test.ts` → 全件成功
  - コミット: `fix: say what the directory branch, doctor, and the privacy page left out`
  - 結果: `node --test server/test/directory-branch.test.ts server/test/plugin.test.ts` → 直す前は `plugin.test.ts` が 2 件失敗、直した後は 73 件すべて成功
- [x] T10: キューの上限を `init` の前にも働かせ、`doctor` を単純にし、プライバシーのページを実際の動きに合わせる
  - 種別: 修正
  - 計画: S1, S2, S3, S4
  - 依存: T09（同じ箇所を直す）
  - 変更: `server/src/capture.ts`, `server/test/capture.test.ts`, `server/src/plugin.ts`, `server/test/plugin.test.ts`, `scripts/directory-branch.mjs`, `scripts/lib/directory-branch.mjs`, `scripts/release-status.mjs`, `server/test/directory-branch.test.ts`, `docs/privacy.md`, `docs/ja/privacy.md`, `docs/data.md`, `docs/ja/data.md`
  - red: `node --test server/test/capture.test.ts` → 直す前は、DB が無いときにキューが上限を超えて残る
  - 完了条件: `node --test server/test/capture.test.ts server/test/plugin.test.ts server/test/directory-branch.test.ts` → 全件成功
  - コミット: `fix(capture): bound the queue before sphica init`
  - 結果: `node --test server/test/capture.test.ts server/test/plugin.test.ts server/test/directory-branch.test.ts` → 直す前は、キュー・`doctor`・ブランチのテストが失敗し、直した後は 147 件すべて成功
- [x] T11: キューを捨てる条件を狭め、`calls/` を残し、説明の足りない点を足す
  - 種別: 修正
  - 計画: S1, S2, S4
  - 依存: T10（同じ箇所を直す）
  - 変更: `server/src/capture.ts`, `server/src/cli.ts`, `server/src/plugin.ts`, `server/test/capture.test.ts`, `server/test/cli.test.ts`, `server/test/plugin.test.ts`, `docs/privacy.md`, `docs/ja/privacy.md`, `docs/data.md`, `docs/ja/data.md`, `README.md`
  - red: `node --test server/test/capture.test.ts` → 直す前は、つながっていない場所の DB でもキューが消える
  - 完了条件: `node --test server/test/capture.test.ts server/test/cli.test.ts server/test/plugin.test.ts` → 全件成功
  - コミット: `fix(capture): drop queued records only when no database was made`
  - 結果: `node --test server/test/capture.test.ts server/test/cli.test.ts server/test/plugin.test.ts` → 直す前は 4 件が失敗し、直した後はすべて成功
- [x] T12: DB が無いときの案内と説明を、remote の無いリポジトリでも正しい文にする
  - 種別: 修正
  - 計画: S1
  - 依存: T11（同じ文を直す）
  - 変更: `server/src/capture.ts`, `server/test/capture.test.ts`, `docs/data.md`, `docs/ja/data.md`
  - red: `node --test server/test/capture.test.ts` → 直す前は、remote の無いリポジトリでもキューで待つと案内する
  - 完了条件: `node --test server/test/capture.test.ts` → 全件成功
  - コミット: `fix(capture): say which conversations wait without a database`
  - 結果: `node --test server/test/capture.test.ts` → 直す前は 2 件が失敗し、直した後は 74 件すべて成功

## 記録
