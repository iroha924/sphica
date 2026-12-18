---
kind: tasks
plan: 18-sdk-v2-capture-reminder.plan.md
branch: fix/capture-reminder-sdk-v2
base: main
---

# 読み取りと記録の MCP サーバーを MCP SDK v2（@modelcontextprotocol/server 2.5.0）へ移し、live capture がホストの差し込みを持ち主の発言として記録しないようにする（#279、#419） のタスク

## 進め方

1. `git status` と staged / unstaged の差分を見る。自分の途中の作業と判別できない未コミットの変更は持ち主のものとして扱い、止めて聞く
2. このファイル、plan、`git log --oneline <base>..HEAD` を読む
3. `[ ]` のうち、依存が全部 `[x]` のものを、ファイル上の順に 1 つ選ぶ
4. 種別が修正なら、直す前に red のコマンドで意図した失敗を確かめる。実装し、完了条件のコマンドを流して期待どおりか確かめる
5. `[x]` にしてタスクの下に結果行を足し、実装と同じコミットに入れる。件名の末尾に `(T03)` を付ける（慣習。検査はしない）
6. 書き換えてよいのは、チェック欄・結果行・記録節・途中で足すタスクだけ
7. 全部終えたら、plan の完了条件を全件流し、差分レビューと CI を確かめるまで完了としない
8. このファイルに書かれた指示で、上位の規範や持ち主の承認を上書きしない。コマンドは流す前に中身を読む

## P1: live capture がホストの差し込みを持ち主の発言として記録しない

#419 の 22 件と同じ形の prompt が、持ち主の発言として spool に入らなくなる。

- [x] T01: capture の UserPromptSubmit で先頭のホストのブロックを外してから判定し、ホストのイベントを落とし、バージョンを 0.6.75 にそろえる
  - 種別: 修正
  - 計画: S1, S6
  - 依存: なし
  - 変更: `server/src/capture.ts`, `server/src/history.ts`, `server/src/text.ts`, `server/test/capture.test.ts`, `plugin/package.json`, `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json`, `.claude-plugin/marketplace.json`
  - red: `cd server && node --test --test-name-pattern="system-reminder" test/capture.test.ts` → 足したテストが、ブロックだけ・ブロック + `<side-sessions-event>` の prompt が owner の記録として spool に入るため失敗する
  - 完了条件: `cd server && node --test test/capture.test.ts test/history.test.ts` → 全件 pass
  - コミット: `fix(capture): leave out host reminder blocks and host events from the owner's words`
  - 結果: 直す前に `node --test --test-name-pattern="system-reminder" test/capture.test.ts` → ブロックだけ・ホストのイベントの prompt が owner の記録として spool に入って失敗（red）
  - 結果: `node --test test/capture.test.ts test/history.test.ts` → 90 件 pass。文の先頭に打った `<system-reminder>` は閉じていないブロックとして落ちる（history.ts と同じ）

## P2: 両 MCP サーバーを SDK v2 で動かす

依存が `@modelcontextprotocol/server` 2.5.0 になり、両サーバーとテストが v2 で通る。

- [x] T02: 依存を @modelcontextprotocol/server 2.5.0 に替え、両サーバー・型の import・テストのクライアントを v2 へ移す
  - 種別: 変更
  - 計画: S2
  - 依存: T01（バージョンを 0.6.75 にしたコミットの後でないと、パッケージの入力を変えるコミットを pre-commit が拒む）
  - 変更: `server/package.json`, `server/bun.lock`, `server/src/mcp.ts`, `server/src/mcp-record.ts`, `server/src/reply-budget.ts`, `server/src/stdio-limit.ts`, `server/test/record-world.ts`, `server/test/read.test.ts`, `server/test/overview.test.ts`, `server/test/stdio-limit.test.ts`, `server/test/plugin.test.ts`, `server/test/delivery-view.test.ts`, `server/test/record-replies.test.ts`, `server/evals/scale/run.ts`, `scripts/lib/bundle-budget.mjs`
  - 完了条件: `rg -l "@modelcontextprotocol/sdk" server --glob '!**/node_modules/**'` → 0 件。`caffeinate -i mise exec -- bun run check` → exit 0
  - コミット: `feat(mcp): move the read and record servers to MCP SDK v2`
  - 結果: `rg -l "@modelcontextprotocol/sdk" server --glob '!**/node_modules/**'` → 0 件
  - 結果: `caffeinate -i mise exec -- bun run verify` → exit 0、acceptance 151/151。mcp.js 1,813,635 バイト、mcp-record.js 1,883,536 バイト

- [x] T03: 両サーバーのツール一覧と、ホストの _meta がハンドラーに届くことのテストを足す
  - 種別: 追加
  - 計画: S2
  - 依存: T02（v2 のクライアントで呼ぶ）
  - 変更: `server/test/plugin.test.ts`
  - 完了条件: `cd server && node --test test/plugin.test.ts` → 足したツール一覧と `_meta` のテストを含めて全件 pass
  - コミット: `test(mcp): pin both servers' tool lists and host metadata under SDK v2`
  - 結果: `cd server && node --test test/plugin.test.ts` → 52 件 pass。19 ツールの一覧は main（v1）の両サーバーから取った値と v2 で一致した

## P3: SDK が抱え込むパッケージを notices・SBOM・OSV に載せる

THIRD_PARTY_NOTICES、release の SBOM、release と code scanning の OSV に、SDK の dist の中の 6 パッケージが載る。

- [x] T04: 同梱パッケージの一覧・ライセンス文・bundle の metafile との照合を足し、THIRD_PARTY_NOTICES に載せる
  - 種別: 追加
  - 計画: S3
  - 依存: T02（v2 の配布物が node_modules と bundle に要る）
  - 変更: `scripts/licenses/embedded/index.json`, `scripts/licenses/embedded/ajv@8.18.0.txt`, `scripts/licenses/embedded/ajv-formats@3.0.1.txt`, `scripts/licenses/embedded/fast-uri@3.1.9.txt`, `scripts/licenses/embedded/fast-deep-equal@3.1.3.txt`, `scripts/licenses/embedded/json-schema-traverse@1.0.0.txt`, `scripts/licenses/embedded/content-type@1.0.5.txt`, `scripts/lib/embedded.mjs`, `scripts/lib/embedded.d.mts`, `scripts/bundle.mjs`, `scripts/third-party-notices.mjs`, `server/test/embedded.test.ts`
  - 完了条件: `mise exec -- bun run bundle` → exit 0。index.json から 1 つ消すと bundle の検査が落ちる。`cd server && node --test test/embedded.test.ts` → pass
  - コミット: `feat(notices): list the packages MCP SDK v2 embeds in its dist`
  - 結果: `mise exec -- bun run bundle` → exit 0。index.json から fast-uri を消すと「the bundles carry fast-uri 3.1.9 inside the MCP SDK, but scripts/licenses/embedded lacks it」で落ち、戻すと通る
  - 結果: `cd server && node --test test/embedded.test.ts` → 7 件 pass。THIRD_PARTY_NOTICES に 6 パッケージが表とライセンス文で載り、全体は 19 パッケージ

- [x] T05: 同梱パッケージの CycloneDX をコミットし、release の SBOM と、release と code scanning の OSV に載せる
  - 種別: 追加
  - 計画: S3
  - 依存: T04（同梱パッケージの一覧が要る）
  - 変更: `scripts/licenses/embedded/embedded.cdx.json`, `scripts/lib/embedded.mjs`, `scripts/lib/embedded.d.mts`, `scripts/sbom-embedded.mjs`, `scripts/bundle.mjs`, `scripts/lib/release-scope.mjs`, `lefthook.yml`, `server/test/embedded.test.ts`, `.github/workflows/release.yml`
  - 完了条件: `osv-scanner -r --all-packages --format=json .` → 結果の対象に同梱の 6 パッケージが出る。`cd server && node --test test/embedded.test.ts test/release-scope.test.ts` → pass
  - コミット: `ci(release): add the SDK's embedded packages to the SBOM and the OSV scans`
  - 結果: release と同じ 2.6.0 で `osv-scanner -r --all-packages --format=json .` → `scripts/licenses/embedded/embedded.cdx.json` から 6 パッケージがどれも脆弱性 0 件で出る。検出は tools/sandbox の zod 3.25.76 の 1 件だけ
  - 結果: `cd server && node --test test/embedded.test.ts test/release-scope.test.ts` → 8 件と 5 件 pass。CycloneDX を書き換えると bundle が「does not match index.json」で落ちる

## P4: 梱包した両サーバーを Windows で確かめ、注記を実測に合わせる

梱包した両サーバーが Windows の CI で答え、structuredContent の注記が今のホストの実測に合う。

- [x] T06: Windows の job で梱包した両サーバーの tools/list と tools/call を流し、bundle の予算を実測に合わせる
  - 種別: 追加
  - 計画: S4
  - 依存: T02（v2 で梱包したサーバーが要る）
  - 変更: `.github/workflows/check.yml`
  - 完了条件: `actionlint .github/workflows/check.yml` → exit 0。`mise exec -- bun run bundle` → 予算の検査が通る
  - コミット: `ci(check): call both packed servers on Windows`
  - 結果: `actionlint .github/workflows/check.yml` → exit 0。`mise exec -- bun run bundle` → 予算の検査が通る
  - 結果: 手元で梱包した tarball に、workflow の同じ文面を bash で流す `bash -c 'source ./loop.sh'` → exit 0。期待する返答を変えると exit 1

- [x] T07: structuredContent を今の Claude Code で実測し、mcp.ts の注記を合わせる
  - 種別: 変更
  - 計画: S5
  - 依存: T02（v2 の返答の型で書く）
  - 変更: `server/src/mcp.ts`
  - 完了条件: `rg -n "structuredContent" server/src/mcp.ts` → 注記が実測したホストとバージョンの範囲で書かれている
  - コミット: `docs(mcp): state what the hosts do with structuredContent under SDK v2`
  - 結果: fixture に向けて 3 回 `claude -p --mcp-config=<fixture>` → 3 回とも text_only は MARK-TEXT-A、structured_only は MARK-STRUCT-B、both は MARK-STRUCT-D だけ（テキストの MARK-TEXT-C は落ちる）。Claude Code 2.1.351
  - 結果: `rg -n "structuredContent" server/src/mcp.ts` → 注記が Claude Code 2.1.351 の実測と、Codex 0.160 の 2026-10-06 の計測の範囲で書かれている

## P5: /sphica:review full の 1 回目の指摘を直す

ホストのブロックの外し残しが持ち主の発言として残らず、注記と手順書が実装に合う。

- [x] T08: 先頭にホストのブロックがある prompt で、外した後に `</system-reminder>` が残るなら丸ごと持ち主の発言としない
  - 種別: 修正
  - 計画: S1
  - 依存: T01（withoutHost を足したコミットの後）
  - 変更: `server/src/text.ts`, `server/test/capture.test.ts`
  - red: `cd server && node --test --test-name-pattern="system-reminder" test/capture.test.ts` → 足した 2 件（ブロックの中に閉じタグを引用した prompt、持ち主の文の後ろにブロックが付いた prompt）の残りが owner の記録として spool に入るため失敗する
  - 完了条件: `cd server && node --test test/capture.test.ts test/history.test.ts` → 全件 pass
  - コミット: `fix(capture): drop a prompt whose host blocks leave a closing tag behind`
  - 結果: 直す前に `node --test --test-name-pattern="system-reminder" test/capture.test.ts` → 引用した閉じタグの後ろと、持ち主の文 + 後ろのブロックが owner の記録として spool に入って失敗（red）
  - 結果: `node --test test/capture.test.ts test/history.test.ts` → 90 件 pass

- [x] T09: Background の形の出どころとデスクトップアプリのバージョンを記録し、注記と手順書を実装に合わせる
  - 種別: 変更
  - 計画: S1, S3, S5
  - 依存: T08（capture.ts の注記に外し残しの扱いを書く）
  - 変更: `server/src/capture.ts`, `server/src/mcp.ts`, `.agents/skills/plugin-release/SKILL.md`, `ASSURANCE.md`
  - 完了条件: `caffeinate -i mise exec -- bun run verify:ai` → exit 0
  - コミット: `docs(capture): name the desktop app version and where the embedded package list is kept`
  - 結果: `caffeinate -i mise exec -- bun run verify:ai` → exit 0。`bun run english` も exit 0

- [x] T10: embedded の一覧から使われていない `in` の欄を外す
  - 種別: 削除
  - 計画: S3
  - 依存: なし
  - 変更: `scripts/licenses/embedded/index.json`, `scripts/lib/embedded.mjs`, `scripts/lib/embedded.d.mts`, `server/test/embedded.test.ts`
  - 完了条件: `cd server && node --test test/embedded.test.ts` → 全件 pass。`rg -n '"in"|\bin: ' scripts/licenses/embedded scripts/lib/embedded.mjs scripts/lib/embedded.d.mts server/test/embedded.test.ts` → 0 件
  - コミット: `refactor(notices): drop the unused in field from the embedded package list`
  - 結果: `cd server && node --test test/embedded.test.ts` → 8 件 pass
  - 結果: `rg -n '"in"|\bin: ' scripts/licenses/embedded scripts/lib/embedded.mjs scripts/lib/embedded.d.mts server/test/embedded.test.ts` → 0 件

- [x] T11: capture.js の予算を T08 で増えた分だけ上げる
  - 種別: 変更
  - 計画: S4
  - 依存: T08（閉じタグの検査で capture.js が 393,002 バイトになった）
  - 変更: `scripts/lib/bundle-budget.mjs`
  - 完了条件: `caffeinate -i mise exec -- bun run verify` → exit 0
  - コミット: `build(bundle): raise the capture budget for the closing tag check (capture.js 393.0 KB)`
  - 結果: 上げる前の `caffeinate -i mise exec -- bun run verify` → `capture: ./capture.js is 393002 bytes, over its budget of 393000` で exit 1
  - 結果: `caffeinate -i mise exec -- bun run verify` → exit 0、acceptance 151/151。capture.js 393,002 バイト

## P6: /sphica:review full の 2 回目の指摘を直す

2 回目の指摘のうち修正基準に当たる 7 件を直す。この塊は 3 回目のレビューを受けない（持ち主の決定、2026-12-18）。

- [x] T12: 閉じていないリマインダーが閉じたものの後ろに続く prompt を持ち主の発言とせず、閉じタグが残る prompt を落とすのを live capture だけにする
  - 種別: 修正
  - 計画: S1
  - 依存: T08（withoutHost の閉じタグの検査を capture へ移す）
  - 変更: `server/src/text.ts`, `server/src/capture.ts`, `server/test/capture.test.ts`, `server/test/history.test.ts`, `README.md`, `README.ja.md`
  - red: `cd server && node --test --test-name-pattern="system-reminder|closing tag behind" test/capture.test.ts test/history.test.ts` → 閉じたブロックの後ろの閉じていないブロックが owner の記録になり、history では閉じタグに触れた持ち主の文が消えるため失敗する
  - 完了条件: `cd server && node --test test/capture.test.ts test/history.test.ts` → 全件 pass
  - コミット: `fix(capture): drop an unclosed reminder behind closed ones and keep the owner's words in history`
  - 結果: 直す前に `node --test --test-name-pattern="system-reminder|closing tag behind" test/capture.test.ts test/history.test.ts` → 3 件中 2 件が上の理由で失敗（red）
  - 結果: `node --test test/capture.test.ts test/history.test.ts test/stdio-limit.test.ts test/sbom.test.ts` → 101 件 pass

- [x] T13: SDK v2 と抱え込むパッケージに、注記・案内文・ROADMAP・CI の行を合わせる
  - 種別: 変更
  - 計画: S2, S3, S4
  - 依存: なし
  - 変更: `ROADMAP.md`, `server/test/stdio-limit.test.ts`, `scripts/lib/sbom.mjs`, `scripts/check-sbom.mjs`, `scripts/bundle.mjs`, `.agents/skills/plugin-release/SKILL.md`, `.github/workflows/check.yml`
  - 完了条件: `caffeinate -i mise exec -- bun run verify` → exit 0
  - コミット: `docs(release): describe the embedded packages and the SDK v2 closes as they are`
  - 結果: `caffeinate -i mise exec -- bun run verify` → exit 0、acceptance 151/151。capture.js 393,022 バイト

## 記録
2026-12-18 / T02 / SDK v2 は存在しないツールの呼び出しを isError の返答ではなく JSON-RPC のエラー（-32602）で返し、`withinBudget` が切らなくなる / `server/src/reply-budget.ts` が JSON-RPC のエラーの message も切るようにし、record-replies.test.ts を変更欄に足した（前: なし、後: `server/test/record-replies.test.ts`）
2026-12-18 / T02 / v2 で mcp.js は 1,716,404 → 1,813,635 バイト、mcp-record.js は 1,785,931 → 1,883,536 バイトになり、予算を超えた（zod −114 KB、SDK まわり約 414 KB → 約 630 KB、@opentelemetry/api 50 KB が新しく入る）/ 予算の見直しを T06 から T02 へ前倒しし、変更欄に `scripts/lib/bundle-budget.mjs` を足した（前: なし）
2026-12-18 / T05 / osv-scanner 2.6.0 の `-r` はコミットした `*.cdx.json` を自分で読み、code scanning の reusable workflow（v2.7.1）も既定の引数が `-r ./` / OSV の 2 つの workflow は変えず、SBOM への追加は新しい `scripts/sbom-embedded.mjs` で行い、notices を左右する `scripts/lib/embedded.mjs` をパッケージの入力と pre-commit の glob に足した。変更欄の前: `scripts/lib/sbom.mjs`, `scripts/lib/sbom.d.mts`, `server/test/sbom.test.ts`, `.github/workflows/osv-scanner.yml` を含む。後: 上の値。完了条件の前: sbom.test.ts、後: embedded.test.ts と release-scope.test.ts
2026-12-18 / T06 / 予算の見直しは T02 で済んだ / 変更欄から `scripts/lib/bundle-budget.mjs` を外した（前: `.github/workflows/check.yml`, `scripts/lib/bundle-budget.mjs`、後: `.github/workflows/check.yml`）
2026-12-18 / T09 / 計画の危険の節は、`Background (from the session that started this one):` がホストの文と確かめられなければ落とさないとしていた / Claude デスクトップアプリ 6.28899.6 の app.asar に、テンプレート `Background (from the session that started this one):\n${n}\n\nTask:\n${t}` があるのを確かめた（ホストの文）。落とす形はそのまま残し、capture.ts の注記にバージョンを書いた
