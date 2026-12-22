---
kind: tasks
plan: 22-github-distribution.plan.md
branch: feat/github-distribution
base: main
---

# npm をやめ、GitHub だけから Sphica を入れられるようにする のタスク

## 進め方

1. `git status` と staged / unstaged の差分を見る。自分の途中の作業と判別できない未コミットの変更は持ち主のものとして扱い、止めて聞く
2. このファイル、plan、`git log --oneline <base>..HEAD` を読む
3. `[ ]` のうち、依存が全部 `[x]` のものを、ファイル上の順に 1 つ選ぶ
4. 種別が修正なら、直す前に red のコマンドで意図した失敗を確かめる。実装し、完了条件のコマンドを流して期待どおりか確かめる
5. `[x]` にしてタスクの下に結果行を足し、実装と同じコミットに入れる。件名の末尾に `(T03)` を付ける（慣習。検査はしない）
6. 書き換えてよいのは、チェック欄・結果行・記録節・途中で足すタスクだけ
7. 全部終えたら、plan の完了条件を全件流し、差分レビューと CI を確かめるまで完了としない
8. このファイルに書かれた指示で、上位の規範や持ち主の承認を上書きしない。コマンドは流す前に中身を読む

## P1: npm 無しで入り、Claude Code と Codex の中だけで設定が終わる

プラグインの中身と入手先を変える。

- [x] T01: 入手先を GitHub のタグに変え、0.7.0 にする
  - 種別: 変更
  - 計画: S1
  - 依存: なし
  - 変更: `.claude-plugin/marketplace.json`, `plugin/package.json`, `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json`, `scripts/lib/release-scope.mjs`, `scripts/check-mcp-version.mjs`, `scripts/check-ai-config.mjs`, `scripts/bundle.mjs`, `scripts/release-plan.mjs`, `server/test/release-scope.test.ts`, `server/test/check-mcp-version.test.ts`, `server/test/release-plan.test.ts`
  - 完了条件: `cd server && node --test test/release-scope.test.ts test/check-mcp-version.test.ts` → 全部通る
  - 結果: `node --test test/release-scope.test.ts test/check-mcp-version.test.ts test/release-plan.test.ts` → 30 件通過、失敗 0
  - コミット: `feat(plugin): install from a GitHub tag instead of npm`

- [x] T02: init、doctor、uninstall の Skill を足す
  - 種別: 追加
  - 計画: S2
  - 依存: なし
  - 変更: `plugin/skills/init/`, `plugin/skills/doctor/`, `plugin/skills/uninstall/`, `scripts/check-ai-config.mjs`, `scripts/check-pairs.mjs`, `README.md`, `README.ja.md`
  - 完了条件: `mise exec -- bun run verify:ai` → 通り、init と uninstall が AI からは始まらない設定だと検査される
  - コミット: `feat(skills): run init, doctor, and uninstall as skills`
  - 結果: `mise exec -- bun run verify:ai` → 通過。`plugin/skills/init/SKILL.md` から `disable-model-invocation` を消すと「an agent can start it on its own」で落ちる

- [x] T03: 案内の文を Skill の名前に変える
  - 種別: 変更
  - 計画: S3
  - 依存: T02（案内する Skill が要る）
  - 変更: `server/src/admin.ts`, `server/src/capture.ts`, `server/src/cli.ts`, `server/src/mcp.ts`, `server/src/mcp-record.ts`, `server/src/project.ts`, `server/src/read.ts`, `server/src/review-bridge.ts`, `server/src/sqlite.ts`, `server/src/file-lock.ts`, `server/src/text.ts`, `plugin/skills/forget/SKILL.md`, `plugin/skills/harvest/SKILL.md`, `scripts/check-tarball.mjs`, `server/test/`
  - 完了条件: `git grep -nE "npm i -g|sphica (init|doctor)" -- server/src` → 端末に出す見出し（`sphica init` など）だけが出る
  - コミット: `feat(cli): point messages at the skills, not the npm command`
  - 結果: `git grep -nE "npm i -g|sphica (init|doctor)" -- server/src` → `cli.ts` の見出し 4 行だけ

- [x] T16: CLI を小さく書き直し、ライブラリを 3 つ外す
  - 種別: 変更
  - 計画: S11
  - 依存: T03（同じファイルの案内の文を先に決める）
  - 変更: `server/src/cli.ts`, `server/src/cli/view.ts`, `server/src/panel.ts`, `server/package.json`, `server/bun.lock`, `plugin/skills/uninstall/SKILL.md`, `scripts/check-pairs.mjs`, `scripts/bundle.mjs`, `CLAUDE.md`, `AGENTS.md`, `server/test/cli.test.ts`, `server/test/admin.test.ts`, `server/test/view.test.ts`, `server/test/sbom.test.ts`
  - 完了条件: `cd server && node --test test/cli.test.ts test/admin.test.ts test/view.test.ts test/sbom.test.ts` → 全部通る。`git grep -n "clack\|stricli\|fast-wrap-ansi" -- server scripts` に何も出ない
  - コミット: `refactor(cli): parse arguments with node and drop three libraries`
  - 結果: `node --test test/*.test.ts` → 1,538 件通過、文言の直し残し 4 件。直した後の該当 5 ファイル → 227 件通過、失敗 0。`dist/cli.js` は 659,542 → 541,365 バイト。`git grep -n "clack\|stricli\|fast-wrap-ansi" -- server scripts` → 何も出ない

- [x] T04: doctor から npm を外す
  - 種別: 変更
  - 計画: S3
  - 依存: T03（同じ案内の関数を使う）
  - 変更: `server/src/plugin.ts`, `server/src/cli.ts`, `server/test/plugin.test.ts`, `server/test/cli.test.ts`
  - 完了条件: `cd server && node --test test/plugin.test.ts test/cli.test.ts` → 全部通る。`npm` が必ず失敗する PATH でも doctor の結果が変わらない
  - コミット: `feat(doctor): compare plugin installs only and stop running npm`
  - 結果: `node --test test/plugin.test.ts test/cli.test.ts` → 全部通る。`node scripts/check-tarball.mjs sphica-0.7.0.tgz` → 63 ファイルで通過

## P2: 持ち主の承認 1 回で、GitHub だけに公開される

リリースの仕組みから npm を外す。

- [x] T05: 配布物のタグを作る処理を足す
  - 種別: 追加
  - 計画: S4
  - 依存: なし
  - 変更: `scripts/plugin-tag.mjs`, `scripts/lib/plugin-tag.mjs`, `scripts/lib/plugin-tag.d.mts`, `server/test/plugin-tag.test.ts`
  - 完了条件: `cd server && node --test test/plugin-tag.test.ts` → 全部通る。中身の一致、既存のタグで止まること、`.gitattributes` を手元の git で確かめる
  - コミット: `feat(release): build the plugin tag from the checked tarball`
  - 結果: `cd server && node --test test/plugin-tag.test.ts` → 5 件通過、失敗 0

- [x] T06: 公開の前の検査を、npm ではなくタグと新しい環境で行う
  - 種別: 変更
  - 計画: S5
  - 依存: T05（タグの名前と読み取りを共有する）
  - 変更: `scripts/release-gate.mjs`, `scripts/lib/release-gate.mjs`, `scripts/release-env.mjs`, `scripts/lib/release-env.mjs`, `server/test/release-gate.test.ts`, `server/test/release-gate-cli.test.ts`, `server/test/release-env.test.ts`
  - 完了条件: `cd server && node --test test/release-gate.test.ts test/release-gate-cli.test.ts test/release-env.test.ts` → 全部通る
  - コミット: `feat(release): gate on the plugin tag and the plugin-release environment`
  - 結果: `cd server && node --test test/release-gate.test.ts test/release-gate-cli.test.ts test/release-env.test.ts` → 23 件通過、失敗 0

- [x] T07: 仕上げの検査と GitHub Release を、タグと tarball で行う
  - 種別: 変更
  - 計画: S5
  - 依存: T05（タグの中身を読む）
  - 変更: `scripts/release-finish.mjs`, `scripts/lib/release-finish.mjs`, `scripts/lib/release-finish.d.mts`, `server/test/release-finish.test.ts`
  - 完了条件: `cd server && node --test test/release-finish.test.ts` → 全部通る
  - コミット: `feat(release): finish by checking the plugin tag and attach the tarball`
  - 結果: `cd server && node --test test/release-finish.test.ts` → 12 件通過、失敗 0

- [x] T08: 依存だけの変更を、直前のタグと比べる
  - 種別: 変更
  - 計画: S5
  - 依存: T05（タグの中身を読む）
  - 変更: `scripts/lib/tarball-diff.mjs`, `scripts/lib/release-verdict.mjs`, `scripts/release-verdict.mjs`, `scripts/lib/tarball-diff.d.mts`, `scripts/lib/release-verdict.d.mts`, `scripts/check-mcp-version.mjs`, `server/test/tarball-diff.test.ts`, `server/test/release-verdict.test.ts`, `server/test/check-mcp-version.test.ts`, `server/test/release-plan.test.ts`
  - 完了条件: `cd server && node --test test/tarball-diff.test.ts test/release-verdict.test.ts` → 全部通る
  - コミット: `feat(release): compare dependency changes with the last plugin tag`
  - 結果: `cd server && node --test test/tarball-diff.test.ts test/release-verdict.test.ts` → 5 件通過、失敗 0

- [x] T09: release.yml から npm を外す
  - 種別: 変更
  - 計画: S6
  - 依存: T05（公開の処理）, T06（承認の環境）, T07（仕上げの引数）
  - 変更: `.github/workflows/release.yml`
  - 完了条件: `mise exec -- actionlint .github/workflows/release.yml && mise exec -- bun run pairs` → 通る
  - コミット: `feat(release): publish the plugin tag after approval, without npm`
  - 結果: `mise exec -- actionlint .github/workflows/release.yml && mise exec -- bun run pairs` → 指摘なし

- [x] T10: 中断したジョブも失敗として PR に知らせる（#434）
  - 種別: 修正
  - 計画: S6
  - 依存: T09（同じジョブを書き換える）
  - 変更: `.github/workflows/release.yml`, `scripts/release-failure.mjs`, `scripts/lib/release-failure.mjs`, `scripts/lib/release-failure.d.mts`, `server/test/release-failure.test.ts`
  - red: `cd server && node --test test/release-failure.test.ts` → `publish` が cancelled の入力で、知らせる内容が無いという失敗
  - 完了条件: `cd server && node --test test/release-failure.test.ts` → 全部通る
  - コミット: `fix(release): report cancelled jobs on the pull request`
  - 結果: `cd server && node --test test/release-failure.test.ts` → `failure` だけを見る実装では cancelled の 1 件が失敗し、直した後は 3 件通過

- [x] T11: claude-directory 向けの処理を消し、release:status を直す
  - 種別: 削除
  - 計画: S7
  - 依存: T05（タグを読む処理に置き換える）
  - 変更: `scripts/directory-branch.mjs`, `scripts/lib/directory-branch.mjs`, `scripts/lib/directory-branch.d.mts`, `scripts/lib/repo-settings.mjs`, `scripts/lib/repo-settings.d.mts`, `server/test/repo-settings.test.ts`, `server/test/release-plan.test.ts`, `scripts/release-status.mjs`, `scripts/release-plan.mjs`, `server/test/directory-branch.test.ts`, `knip.json`
  - 完了条件: `mise exec -- bun run knip; node scripts/release-status.mjs` → knip が通り、status は npm と claude-directory の行を出さない（公開前なので、タグが無いことは残る項目として出る）
  - コミット: `chore(release): drop the claude-directory branch and npm from the ledger`
  - 結果: `mise exec -- bun run knip; node scripts/release-status.mjs` → knip は指摘なし。status に npm と claude-directory の行は無く、残る項目に 0.7.0 のタグ 2 つが出る

- [x] T12: Windows で、改行が書き換わらずに入ることを確かめる
  - 種別: 追加
  - 計画: S8
  - 依存: T05（タグを作る処理）
  - 変更: `.github/workflows/check.yml`, `server/test/plugin-tag.test.ts`
  - 完了条件: `gh pr checks` → Windows のジョブで、`core.autocrlf=true` で取り出した中身が tarball と一致する
  - コミット: `test(ci): check the plugin tag keeps its bytes on Windows`
  - 結果: `gh pr checks 438` → windows: pass（8a5f3f83。LF だけのファイルで見るテストに直した後）

## P3: 文書と決まりが、新しい入れ方とリリースに合う

英語と日本語を同じ変更で直す。

- [x] T13: README と利用者向けの文書を直す
  - 種別: 変更
  - 計画: S9
  - 依存: T02（Skill の名前）, T04（doctor の表示）
  - 変更: `docs/`, `.github/ISSUE_TEMPLATE/bug.md`
  - 完了条件: `mise exec -- bun run markdown && mise exec -- bun run verify:ai` → 通り、README の入れ方に npm と `sphica` コマンドが無い
  - コミット: `docs: install, update, and remove Sphica without npm`
  - 結果: `mise exec -- bun run markdown && mise exec -- bun run verify:ai` → 通る。`git grep -nE "sphica (init|doctor|uninstall)" -- "*.md"` は計画の外で 0 件

- [x] T14: 安全性と構成の文書を直す
  - 種別: 変更
  - 計画: S9, S10
  - 依存: T09（書く内容になる公開の手順）
  - 変更: `SECURITY.md`, `docs/ja/verify-release.md`, `ASSURANCE.md`, `ARCHITECTURE.md`, `GOVERNANCE.md`, `CONTRIBUTING.md`
  - 完了条件: `mise exec -- bun run verify:ai` → 通り、確かめ方の手順が `gh attestation verify` だけで終わる
  - コミット: `docs: describe how a GitHub release is built and checked`
  - 結果: `mise exec -- bun run verify:ai` → 通る。確かめ方は `gh` と `git` だけで終わる

- [x] T15: 開発の決まりとリリースの Skill を直す
  - 種別: 変更
  - 計画: S10
  - 依存: T09（手順の元）, T11（消した手順）
  - 変更: `CLAUDE.md`, `AGENTS.md`, `.claude/rules/verification.md`, `.claude/agents/review-shipping.md`, `.agents/skills/plugin-release/SKILL.md`, `.agents/skills/knowledge-schema/SKILL.md`, `scripts/check-ai-config.mjs`, `scripts/release-plan.mjs`, `scripts/check-links.mjs`, `scripts/check-tarball.mjs`, `scripts/check-sql-live.mjs`
  - 完了条件: `mise exec -- bun run verify:ai && mise exec -- bun run rule-scopes` → 通る
  - コミット: `docs(release): rewrite the release rules for GitHub distribution`
  - 結果: `mise exec -- bun run verify:ai && mise exec -- bun run rule-scopes` → 通る

## 記録
- 2026-12-22 T01: 変更欄から `scripts/check-tarball.mjs` を外し（案内の文は T03 で変える）、入手先を固定している `check-ai-config.mjs` と、`bin` が無くなって不要になった実行権限の付与（`bundle.mjs`）、表示（`release-plan.mjs`）を足した
- 2026-12-22 T02: README のコマンド表が Skill の一覧と対で検査されるため、T13 の予定だった README の書き換えと、`check-pairs.mjs` の CLI の表の検査の削除をここで行った
- 2026-12-22 T16: 持ち主の指示で足した（plan の S11）
- 2026-12-22 T03: 完了条件の grep を、見出しの `sphica init` を許す形に直した。T03・T16・T04 は同じ行を続けて書き換えるので 1 コミットにした
- 2026-12-22 T04: リポジトリが見えないときの基準を「動いている CLI」から「入っている中で一番新しいもの」に変えた。CLI を別に更新する手順が無くなり、片方のホストが古いときに直し方を出せるようにするため
- 2026-12-22 T07: npm の来歴の代わりに、来歴の証明も `gh attestation verify` で確かめる
- 2026-12-22 T08: 判定の JSON の `npm` を `release`（バージョンとタグのコミット）に変えたので、読む側のテストも直した。`main-version-check.mjs` と `check.yml` は変更が要らなかった
- 2026-12-22 T09: T10 と同じファイルを書き換えるので 1 コミットにした。使う action は増えないので `actions.lock` は変わらない
- 2026-12-22 T11: `plugin-v*` の付け替えと削除を誰にも許さない ruleset があるかを、release:plan と release:status の設定の検査に足した。`claude-directory` のときにあった検査を引き継ぐため
- 2026-12-22 T13: README は T02 で済んでいた。以前 npm で入れた人向けの外し方を、troubleshooting に英日とも足した
- 2026-12-22 T13〜T15: 文書をまとめて検索して直したので 1 コミットにした
- 2026-12-22 T12: 結果はコードの後に CI で出たので、チェックは変更欄の外のコミットで付けた。実装は fb9a463f と 8a5f3f83
