---
kind: tasks
plan: 23-remote-identity.plan.md
branch: feat/remote-identity
base: main
---

# Azure DevOps と GitLab.com の同じリポジトリを、URL の書き方によらず 1 つのプロジェクトとして扱う のタスク

## 進め方

1. `git status` と staged / unstaged の差分を見る。自分の途中の作業と判別できない未コミットの変更は持ち主のものとして扱い、止めて聞く
2. このファイル、plan、`git log --oneline <base>..HEAD` を読む
3. `[ ]` のうち、依存が全部 `[x]` のものを、ファイル上の順に 1 つ選ぶ
4. 種別が修正なら、直す前に red のコマンドで意図した失敗を確かめる。実装し、完了条件のコマンドを流して期待どおりか確かめる
5. `[x]` にしてタスクの下に結果行を足し、実装と同じコミットに入れる。件名の末尾に `(T03)` を付ける（慣習。検査はしない）
6. 書き換えてよいのは、チェック欄・結果行・記録節・途中で足すタスクだけ
7. 全部終えたら、plan の完了条件を全件流し、差分レビューと CI を確かめるまで完了としない
8. このファイルに書かれた指示で、上位の規範や持ち主の承認を上書きしない。コマンドは流す前に中身を読む

## P1: 同じリポジトリを同じ key にする

新しく記録する会話が、URL の書き方によらず同じプロジェクトに入るようになる。

- [x] T01: Azure DevOps と GitLab.com の URL を 1 つの key にそろえる
  - 種別: 変更
  - 計画: S1, S4
  - 依存: なし
  - 変更: `server/src/project.ts`, `server/test/project.test.ts`, `plugin/package.json`, `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json`, `.claude-plugin/marketplace.json`
  - 完了条件: `node --test server/test/project.test.ts` → Azure の全形式が同じ key になり、別の project・repo と知らないホストは今までどおり別の key になる
  - コミット: `feat(project): give one key to every Azure DevOps and GitLab.com remote form (T01)`
  - 結果: `node --test server/test/project.test.ts` → 21 件 pass。Azure の 12 形式が 1 つの key になり、別の project・repo・組織・ホストは別の key

## P2: すでに分かれたプロジェクトを統合する

更新後の init で、分かれていた記録が 1 つのプロジェクトから検索できるようになる。

- [x] T02: revision 15 で key を書き直し、古い形の key を拒む
  - 種別: 変更
  - 計画: S2
  - 依存: T01（書き直しに新しい normalizeKey が要る）
  - 変更: `db/schema.sql`, `db/migrations/0015.sql`, `server/src/sqlite.ts`, `server/src/admin.ts`, `server/test/migrate.test.ts`, `server/test/project.test.ts`, `server/test/schema.test.ts`, `server/test/fixtures/schema-rev14.sql`
  - 完了条件: `node --test server/test/migrate.test.ts` → 移行した DB と新しい DB の schema が一致する
  - コミット: `feat(db)!: rewrite project keys to one form per repository in revision 15 (T02)`
  - 結果: `node --test server/test/project.test.ts server/test/migrate.test.ts` → 87 件 pass。revision 1〜14 のどれから移行しても schema は新しい DB と同じ
- [x] T03: 両方に記録があるプロジェクトを統合する
  - 種別: 追加
  - 計画: S3
  - 依存: T02（revision 15 の移行の段に載せる）
  - 変更: `server/src/merge-projects.ts`, `server/src/admin.ts`, `server/test/migrate.test.ts`
  - 完了条件: `node --test server/test/migrate.test.ts` → source・記録・引用の件数が前後で同じで、同じ会話を送り直しても増えない
  - コミット: `feat(db): merge projects that hold records of the same repository (T03)`
  - 結果: `node --test server/test/migrate.test.ts` → 統合の前後で 12 の表の行数が同じ、同じ会話の送り直しで増えない。持ち主の DB の写しを 2 つに分けて移行すると、942 セッションと 897 件の記録が 0.5 秒で移り、記録の状態・引用・裏付けが前後で一致
- [x] T04: 重なる session・記録・作業を扱い、食い違う本文では止める
  - 種別: 追加
  - 計画: S3
  - 依存: T03（統合の処理が要る）
  - 変更: `server/src/merge-projects.ts`, `server/src/admin.ts`, `server/test/migrate.test.ts`
  - 完了条件: `node --test server/test/migrate.test.ts` → 両方にある session は 1 つになり、本文の食い違う DB は revision 14 のまま変わらない
  - コミット: `feat(db): settle overlapping sessions and keys when projects merge (T04)`
  - 結果: `node --test server/test/migrate.test.ts` → 重なる session・記録・作業・抜粋は計画どおり。本文の食い違う DB は revision 14 のまま変わらない

## P3: 利用者から見た動きを固定し、説明を足す

HTTPS で記録したものが SSH で開いても見つかることを、受け入れケースと文書に残す。

- [x] T05: 受け入れケースと英日の文書を足す
  - 種別: 追加
  - 計画: S4
  - 依存: T04（統合まで含めた動きを書く）
  - 変更: `server/evals/acceptance/cases.json`, `server/evals/acceptance/driver.ts`, `server/test/acceptance-cases.test.ts`, `docs/data.md`, `docs/ja/data.md`, `docs/troubleshooting.md`, `docs/ja/troubleshooting.md`
  - 完了条件: `mise exec -- bun run acceptance` → 新しいケースを含めてすべて pass
  - コミット: `test(acceptance): find records from either remote form, and document it (T05)`
  - 結果: `bun run acceptance` → 150 件 pass。`bun run check`・`unit`・`sql:live`・`hooks:live`・`codex-trust:live` は終了コード 0

- [x] T06: レビュー 1 回目の指摘を直す
  - 種別: 修正
  - 計画: S2, S3, S4
  - 依存: T05（全体がそろった差分へのレビュー）
  - 変更: `server/src/merge-projects.ts`, `db/schema.sql`, `db/migrations/0015.sql`, `server/test/migrate.test.ts`, `server/test/project.test.ts`, `docs/data.md`, `docs/ja/data.md`, `docs/troubleshooting.md`, `docs/ja/troubleshooting.md`, `.agents/skills/knowledge-schema/SKILL.md`
  - red: `node --test server/test/project.test.ts server/test/migrate.test.ts` → 直す前のコードで、足したテスト 4 件が失敗
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0
  - コミット: `fix(db): name forgotten words a merge keeps, and match the key triggers to normalizeKey (T06)`
  - 結果: `bun run check`・`unit`・`acceptance`・`sql:live`・`hooks:live`・`codex-trust:live` → すべて終了コード 0

- [x] T07: レビュー 2 回目の指摘を直す
  - 種別: 修正
  - 計画: S2, S3
  - 依存: T06（直した差分へのレビュー）
  - 変更: `server/src/merge-projects.ts`, `db/schema.sql`, `server/test/migrate.test.ts`, `scripts/lib/sql-call-sites.mjs`, `.agents/skills/knowledge-schema/SKILL.md`
  - red: `node --test server/test/migrate.test.ts` → 直す前のコードで、3 つに分かれたときの通知のテストが失敗。`bun run unit` → 移行の SQL を数えるようにすると `server/src/reconcile.ts:445` が未実行と出る
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0
  - コミット: `fix(db): name each forgotten message once, and count migration SQL in the reach check (T07)`
  - 結果: `bun run check`・`unit`・`acceptance`・`sql:live`・`hooks:live`・`codex-trust:live` → すべて終了コード 0。SQL は 303 か所すべてをテストが実行

## 記録

- T02・T03・T04 は 1 コミットにした。T02 の完了条件から「中身が片方だけのプロジェクトはまとまり、両方にあるときは止まり」を外した。T03 で統合に変わる途中の動きで、残らないため
- T02 の変更に `server/test/schema.test.ts` を足した（revision の期待値）
- T06 を足した。片方で forget した発言のもう片方の写しは、移行では消さず一覧に出す（source を消せるのは持ち主の forget だけのため）
- T07 を足した。移行の SQL（`io.all`・`io.run`）が `sql:reach` の数に入っていなかったので入れ、前からあった未実行の 1 か所にテストを足した
