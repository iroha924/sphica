---
kind: tasks
plan: 18-forget-leftover.plan.md
branch: fix/forget-cleanup
base: main
---

# forget した本文を DB ファイルに残さない（0.6.76） のタスク

## 進め方

1. `git status` と staged / unstaged の差分を見る。自分の途中の作業と判別できない未コミットの変更は持ち主のものとして扱い、止めて聞く
2. このファイル、plan、`git log --oneline <base>..HEAD` を読む
3. `[ ]` のうち、依存が全部 `[x]` のものを、ファイル上の順に 1 つ選ぶ
4. 種別が修正なら、直す前に red のコマンドで意図した失敗を確かめる。実装し、完了条件のコマンドを流して期待どおりか確かめる
5. `[x]` にしてタスクの下に結果行を足し、実装と同じコミットに入れる。件名の末尾に `(T03)` を付ける（慣習。検査はしない）
6. 書き換えてよいのは、チェック欄・結果行・記録節・途中で足すタスクだけ
7. 全部終えたら、plan の完了条件を全件流し、差分レビューと CI を確かめるまで完了としない
8. このファイルに書かれた指示で、上位の規範や持ち主の承認を上書きしない。コマンドは流す前に中身を読む

## P1: forget が、消した本文の写しをファイルに残さない

forget の後も、`doctor --reindex` の後も、消した本文のバイトが DB ファイルと WAL に無い。

- [x] T01: 全ロールで `secure_delete` を有効にし、forget の後始末に VACUUM を足し、バージョンを 0.6.76 にそろえる
  - 種別: 修正
  - 計画: S1, S2, S3, S4
  - 依存: なし
  - 変更: `server/src/db-write.ts`, `server/src/forget.ts`, `server/test/forget.test.ts`, `server/test/db.test.ts`, `plugin/package.json`, `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json`, `.claude-plugin/marketplace.json`
  - red: `cd server && node --test --test-name-pattern="no bytes|left by" test/forget.test.ts` → 行が増えた DB と、`secure_delete` なしで書かれた DB で本文がファイルに残るため失敗する
  - 完了条件: `cd server && node --test test/forget.test.ts test/db.test.ts` → 全件 pass
  - コミット: `fix(forget): rewrite the database file so page splits leave no copy of forgotten text`
  - 結果: 直す前に `node --test --test-name-pattern="no bytes|left by|taking the lock" test/forget.test.ts` → 足した 3 件が失敗（red）。db.test.ts に足した 2 件も失敗
  - 結果: `cd server && node --test test/forget.test.ts test/db.test.ts` → 65 件 pass（レビューの直しの前）
  - 結果: レビューの直しの前に `node --test --test-name-pattern="cannot run still|write an anchor first" test/forget.test.ts` → 足した 2 件が失敗（red）

- [x] T02: `sphica doctor --reindex` でも、以前の forget が残した写しを消す
  - 種別: 修正
  - 計画: S1, S3
  - 依存: T01（バージョンを 0.6.76 にしたコミットの後でないと pre-commit が拒む）
  - 変更: `server/src/admin.ts`, `server/src/cli.ts`, `server/test/admin.test.ts`
  - red: `cd server && node --test --test-name-pattern="reindex" test/admin.test.ts` → 消した行の写しが reindex の後もファイルに残るため失敗する
  - 完了条件: `cd server && node --test test/admin.test.ts` → 全件 pass
  - コミット: `fix(doctor): clear the copies earlier forgets left when reindexing`
  - 結果: 直す前に `node --test --test-name-pattern="reindex clears" test/admin.test.ts` → 「may still be in the database file」が出ずに失敗（red）
  - 結果: `cd server && node --test test/admin.test.ts test/cli.test.ts` → 52 件 pass

- [x] T03: README、ASSURANCE、knowledge-schema の Skill を実装に合わせ、送信時間と bundle を前後で測る
  - 種別: 変更
  - 計画: S4, S5
  - 依存: T01（書く内容が決まる）, T02（reindex の説明を書く）
  - 変更: `README.md`, `README.ja.md`, `ASSURANCE.md`, `.agents/skills/knowledge-schema/SKILL.md`
  - 完了条件: `caffeinate -i mise exec -- bun run verify` → exit 0
  - コミット: `docs(forget): say how deleted text is cleared from the database file`
  - 結果: `caffeinate -i mise exec -- bun run verify` → exit 0、acceptance 151/151。capture.js 393,515、cli.js 654,390、mcp-record.js 1,884,125 バイト（予算内）
  - 結果: `node <scratchpad>/r2fix/perf.ts` → 発言 1 件の書き込み（16.5 MB の DB、50 件を 12 回の中央値）は `secure_delete` なし 0.158 ms、あり 0.160 ms。forget は VACUUM を含めて 78 ms

## 記録
2026-12-18 / T01 / 別の接続が VACUUM した後、その接続で全文検索の表に初めて触れる文が `delete from source` だと、1 回だけ `no such table: source` になる。ingest の接続でも、`begin immediate` の直後の文が `unit_anchor` か `unit_command` への書き込みなら起きる（レビューで見つかった。はじめは ingest では起きないと書いていた）。今の保存の経路は先に表を読むので当たらないが、`begin immediate` の中で表を 1 回読むようにした / 開いたままの接続が読み書きを続けられるテストを足した
2026-12-18 / T01 / 接続を開くときに `secure_delete` を有効にするので、forget の接続が自分で流す必要がなくなった / authorizer の許可から `secure_delete` を外した
2026-12-19 / T01 / VACUUM が失敗すると checkpoint も飛ばし、0.6.75 なら消せた WAL の本文が残っていた（レビューで見つかった） / VACUUM と checkpoint を `clearDeletedText`（db-write.ts）1 つにまとめ、VACUUM が失敗しても checkpoint を流す。終わらなかった理由を返す
2026-12-19 / T01 / forget の接続に VACUUM を通す必要がなくなった / `clearDeletedText` が専用の接続を開き（開くときに revision を確かめる）、決まった 2 文だけを流す。forget の接続は VACUUM も checkpoint も拒む
2026-12-19 / T01 / レビューの 2 回目: 空き容量の案内が、壊れた DB や読み取り専用のファイルにも出ていた。必要な容量も約 2 倍なのに 1 倍と書いていた / 案内をやめ、SQLite のメッセージをそのまま返す。ASSURANCE.md と ARCHITECTURE.md に authorizer の例外を書いた。この直しはレビューの後
2026-12-19 / T01 / `begin immediate` の直後に表を読む処理を削る指摘は見送った / 今の保存の経路は当たらないが、FTS のトリガーから始まる書き込みが足されたときに 1 回だけ失敗するのを、呼び出し側が忘れられない場所で防ぐ
2026-12-19 / T02 / A3: 0.6.75 のコードで forget した一時 DB（done と返り、写しが 1 か所残る）に、今回のビルドの `sphica doctor --reindex` を流すと 0 か所になり、索引の検査も通った / なし
2026-12-19 / T01 / A5: 持ち主が対話の Claude Code で /sphica:forget を流した後、DB・WAL・shm に本文が 0 か所（前は 2 か所）、integrity_check は ok。件数を間違えたときの拒否は、前の質問への答えになったので実機では未確認 / なし
