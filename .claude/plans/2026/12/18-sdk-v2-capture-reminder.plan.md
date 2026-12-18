---
kind: plan
status: approved
codex_session: none
codex_rounds: 0
approved_at: 2026-12-18
---

# 読み取りと記録の MCP サーバーを MCP SDK v2（@modelcontextprotocol/server 2.5.0）へ移し、live capture がホストの差し込みを持ち主の発言として記録しないようにする（#279、#419）

## 要点

- 依存を `@modelcontextprotocol/sdk` 1.32.1 から `@modelcontextprotocol/server` 2.5.0（固定）へ替える。テストのクライアントは devDependency の `@modelcontextprotocol/client` 2.5.0。express・hono・jose など v1 の依存が抜ける
- 接続は今と同じ 2025 年版の手書きの stdio。Claude Code 2.1.351 は `server/discover` を断られると `initialize` 2025-11-25 に戻り、Codex 0.163.0 は最初から 2025-06-18 で来ることを実測した。`forget_apply` の確認ダイアログは書き換えない
- 変えないもの: ツールの名前・引数・返答、ホストの `_meta` の扱い、10 MiB を超える受信で理由を書いて終了コード 1 で止まる挙動
- SDK が自分の dist に抱え込む 6 パッケージ（ajv 8.18.0 など）を、ライセンス文・THIRD_PARTY_NOTICES・release の SBOM・release と code scanning の OSV に載せ、SDK を上げて中身が変わったら bundle が落ちるようにする
- #419: live capture は UserPromptSubmit の prompt から先頭の `<system-reminder>` ブロックを外してから判定し、外して空になるもの、ホストのイベント（`<side-sessions-event>`、`<ci-monitor-event>`、別のセッションが始めたセッションの「Background (from the session that started this one):」）を記録しない
- 塊: #419 の修正 → SDK v2 への移行とテスト → 同梱パッケージの notices / SBOM / OSV → Windows の CI と bundle の予算 → structuredContent の注記 → 0.6.75 で release

## 持ち主の決定

- 次に片付けるのは #419 と #279。可能なら 1 つの PR にまとめてよい（2026-12-18、「OK 可能なら1つのPRにまとめていい」）
- #279 の要求: 両サーバーを SDK v2 へ移し、`sql:live`・acceptance・本物の Claude Code と Codex のセッション（CLI と MCP は別々に）で確かめる。bundle の前後を測って PR に書く。mcp.ts の structuredContent の注記を確かめ直す
- #279 の再開の条件は「fast-uri 3.1.9 以降を同梱した SDK のバージョンが 7 日の待ちを過ぎたとき」（2026-10-27 の持ち主の決定）

## 目的

- 梱包した 0.6.75 の `mcp.js` と `mcp-record.js` が `@modelcontextprotocol/server` 2.5.0 で動き、Claude Code 2.1.351 と codex-cli 0.163.0 で今と同じツール一覧・返答・caller の記録になる
- THIRD_PARTY_NOTICES、release の SBOM、release の OSV の行、main の code scanning に、SDK が抱え込むパッケージが名前とバージョンつきで載る
- bundle の前後のバイト数と内訳が PR にある
- live capture が、#419 の 22 件と同じ形の入力を持ち主の発言として記録しない。持ち主が打った文の前にホストのブロックが付いたものは、ブロックを外した文だけを記録する

## 対象外

- 2026-07-28 版の配信（`serveStdio`、`forget_apply` の `inputRequired` と署名した `requestState` への書き換え）。ホストが 2026 年版しか受け付けなくなったら別 issue
- 既に記録された 22 件の行を直すこと。capture の行を書き換える経路は無く、消すのは `forget_apply` だけ（持ち主が要るなら別に決める）
- 受信の上限の大きさを変えること
- SDK 2.6.0（2026-12-17 公開。7 日の待ちの中）

## 前提

- npm（2026-12-18 取得）: `@modelcontextprotocol/server` 2.5.0 は 2026-12-08T15:41Z 公開で、`server/bunfig.toml` の `minimumReleaseAge = 604800` を過ぎている。依存は `@modelcontextprotocol/core` 2.5.0、zod ^4.2.0、@opentelemetry/api ~1.9.0。SLSA v1 の provenance あり。maintainers は 6 人
- 2.5.0 の dist が抱え込むパッケージ（`//#region ../../node_modules/.pnpm/<name>@<version>` の印）: ajv 8.18.0、ajv-formats 3.0.1、fast-uri 3.1.9、fast-deep-equal 3.1.3、json-schema-traverse 1.0.0、content-type 1.0.5、@cfworker/json-schema 4.1.1（workerd 用の provider だけ）。6 つとも osv.dev に既知の脆弱性なし（2026-12-18 照会）。今の `server/bun.lock` は ajv 8.20.0 なので、ajv は 8.18.0 に下がる
- 2.5.0 の stdio は受信が上限を超えると `ReadBuffer exceeded maximum size of ${this._maxBufferSize} bytes` のエラーで transport を閉じる。今の `server/src/stdio-limit.ts` はその文の先頭で見分けている
- 実測（2026-12-18、今の v1 の `plugin/dist/mcp.js` を、方向と method だけを書く中継で挟み、一時の SPHICA_HOME で headless）: Claude Code 2.1.351 は `server/discover` → -32601 → `initialize` 2025-11-25 → tools/list → tools/call。codex-cli 0.163.0 は `initialize` 2025-06-18 → tools/list（モデルの呼び出しは 400 で失敗し、tools/call までは届かない）
- Codex は持ち主のアカウントでモデルを呼べない（2026-11-08 から。`codex exec` が 400）。Codex のツール呼び出しは headless でも対話でも確かめられない
- 2026-10-06 の計測（Claude Code 2.1.291、Codex 0.160.1）: structuredContent を返すと Claude Code はテキストを落とし、Codex は両方を渡した（3 回ずつ）。今のバージョンでは未検証
- 今の bundle（main a27cdd41、`bun run bundle`）: `mcp.js` 1,716,404 バイト、`mcp-record.js` 1,785,931 バイト
- #419: UserPromptSubmit の入力に、人が打ったかどうかを示す欄は無い（https://code.claude.com/docs/en/hooks、2026-12-18）。持ち主の手元の transcript で、先頭が `<system-reminder>` の user 行は 32 件。`origin` の無い非 meta の 20 件は、ブロックの後ろが `<side-sessions-event>` 18 件、`<ci-monitor-event>` 1 件、`Background (from the session that started this one):` 1 件で、どれも `turnOrigin: "sdk"`。`origin.kind = "human"` の 3 件は、ブロックの後ろが持ち主の文
- `server/src/history.ts:65-67` の `HOST_BLOCKS` と `withoutHost` が、import で同じブロックを外している（閉じていないブロックは全体を落とす）
- 2026-10-06 の計画（`feat/h1-sdk-v2` の `.claude/plans/2026/10/06-h1-sdk-v2.plan.md`）と T01〜T11 の実装は、2.2.0 と当時の main に対するもの。main はその後 748 コミット進んでいる。コードは参考にして写し、ブランチは取り込まない

## 方針

- #419（`server/src/capture.ts`）:
  - `HOST_BLOCKS` と `withoutHost` を `history.ts` から両方が使える場所（`server/src/text.ts`）へ移し、capture の UserPromptSubmit で `withoutHost(prompt).trimStart()` を判定と記録の対象にする。空なら記録しない
  - `INJECTED` のタグの一覧に `side-sessions-event` と `ci-monitor-event` を足し、`^Background \(from the session that started this one\):` を足す
  - turn を開く処理（`openTurn`）は今どおり、記録しない prompt でも走らせる
  - テストは `server/test/capture.test.ts` に、#419 の 3 つの形（ブロックだけ、ブロック + ホストのイベント、ブロック + 持ち主の文）と閉じていないブロックを足す
- 依存: `server/package.json` の dependencies の `@modelcontextprotocol/sdk` を外し、`"@modelcontextprotocol/server": "2.5.0"` を足す。devDependencies に `"@modelcontextprotocol/client": "2.5.0"`。`server/bun.lock` を作り直す
- サーバー（`server/src/mcp.ts`、`server/src/mcp-record.ts`）:
  - `McpServer` は `@modelcontextprotocol/server`、`StdioServerTransport` は `@modelcontextprotocol/server/stdio` から
  - ハンドラーの第 2 引数を `ctx` にし、`ctx.mcpReq._meta` と `ctx.mcpReq.signal` を読む。instructions、annotations、`capabilities.experimental`、テキストだけの返答、workspace と caller の決め方は変えない
  - `forget_apply` は `server.server.getClientCapabilities()` と `server.server.elicitInput` のまま。型が変わった所だけ直す
  - 接続は `new StdioServerTransport()` の既定の上限のままにし、`stopOnOverflow` を v2 の型で使い続ける
  - `server/src/reply-budget.ts` と `server/src/stdio-limit.ts` の型の import を v2 へ
- テスト: SDK のクライアントを使うテスト（`rg -l "@modelcontextprotocol/sdk" server/test`）を `@modelcontextprotocol/client` へ移す。足すテスト:
  - 両サーバーのツール一覧（名前、description、annotations、required、`additionalProperties: false`）を期待と比べ、知らない引数が拒否される
  - `_meta` の `claudecode/toolUseId`、`x-codex-turn-metadata`、Codex の sandbox の cwd がハンドラーに届く
  - 10 MiB を超える 1 行で、今と同じ stderr の 1 行と終了コード 1 で止まる（今のテストが v2 で通ること）
- 同梱パッケージ:
  - 一覧は `scripts/licenses/embedded/index.json`（名前、バージョン、SPDX、ライセンス文の出どころ）と、各パッケージのライセンス文 `scripts/licenses/embedded/<name>@<version>.txt`。それぞれそのバージョンの npm tarball から写す
  - 照合は `scripts/lib/embedded.mjs` に置き、`scripts/bundle.mjs` が予算の検査の隣で流す。metafile から bundle に入った `@modelcontextprotocol/*/dist/` のファイルを取り、region の印を読み、pnpm の peer の接尾辞（`_ajv@8.18.0`）を外して、一覧と完全に一致しなければ落ちる。metafile が無ければ落ちる
  - `scripts/third-party-notices.mjs` は、npm で解決したパッケージの後に一覧の各パッケージを表とライセンス文に足す
  - 一覧から作る CycloneDX `scripts/licenses/embedded/embedded.cdx.json` をコミットし、照合と同じ検査で index.json と食い違えば落とす。release.yml の `sbom` job は syft の出力にこの component を足してから upload し、`osv` job と `.github/workflows/osv-scanner.yml` はこのファイルを `-L` で渡す。osv-scanner の `-r` がこのファイルを自分で拾うなら `-L` は要らない（実装で確かめ、拾うなら workflow を変えない）
- 梱包と Windows: `.github/workflows/check.yml` の Windows job で、梱包した `mcp.js` と `mcp-record.js` の両方に tools/list と 1 回の tools/call を流す（今ある分は確かめて足りない分だけ足す）
- bundle: `scripts/lib/bundle-budget.mjs` の `BUDGETS` は実測で変わったときだけ直す
- structuredContent: 出荷しない fixture サーバー（scratchpad）に、テキストだけ・structuredContent だけ・両方（別々の目印）の 3 つのツールを置き、Claude Code の headless で 3 回ずつ受け取った内容を答えさせる。Codex は流せないので 2026-10-06 の計測を引き、注記に確かめたバージョンを書く
- release: `bun run release:plan -- --base v0.6.74` で種別を見てから、最初にパッケージの入力を変えるコミットで npm、3 つの plugin manifest、marketplace を 0.6.75 にそろえる。`plugin-release` の手順どおり

## 採った案と棄却した案

- 採用: 2025 年版の手書きの stdio 接続。棄却: `serveStdio`（Claude Code が 2026 年版で接続し、`forget_apply` の書き換えが要る）
- 採用: 受信の上限は SDK の既定（10 MiB）のままにし、今の `stopOnOverflow` を使い続ける。棄却: 上限を外す（2026-10-06 の計画の案。v1 にも上限があると分かり、今の挙動を変えることになる）
- 採用: 2.5.0 に固定。棄却: 2.6.0（7 日の待ちの中）
- 採用: #419 は形で見分ける（ブロックを外し、既知のホストのイベントを落とす）。棄却: hook から transcript の `turnOrigin` を読む（transcript は遅れることがあると公式が書いていて、hook の時間の予算も増える）
- 採用: 同梱パッケージは一覧と CycloneDX をコミットし、bundle の metafile と照合する。棄却: workflow の job が metafile を読む（job が bundle に依存する）、同梱パッケージを通常の依存として入れる（出荷の形と違う）
- 採用: #419 と #279 を 1 つの PR と 1 つの release にまとめる。棄却: 別々の PR（持ち主がまとめてよいと言った。release が 1 回で済む）

## 手順

- S1: #419 の修正（capture の判定とテスト）
- S2: 依存を v2 へ替え、両サーバーとテストのクライアントを移し、ツール一覧・`_meta`・上限のテストを足す
- S3: 同梱パッケージの一覧・照合・notices・CycloneDX・SBOM・OSV
- S4: Windows の CI と bundle の予算
- S5: structuredContent の実測と mcp.ts の注記
- S6: バージョンを 0.6.75 にそろえる

## 完了条件

- A1: `caffeinate -i mise exec -- bun run verify` → exit 0（最後の HEAD で）
- A2: `cd server && node --test test/capture.test.ts` → #419 の形のテストを含めて全件 pass
- A3: `mise exec -- bun run bundle` → exit 0。`scripts/licenses/embedded/index.json` から 1 つ消すと bundle の検査が落ちることを確かめる
- A4: `rg -n "ajv|fast-uri|fast-deep-equal|json-schema-traverse|content-type" plugin/THIRD_PARTY_NOTICES.md` → 同梱の 6 パッケージが表とライセンス文に載る
- A5: `gh run view <PR の release dry run の id> --log` と artifact の `sbom.cdx.json` → `sbom` の artifact に同梱の 6 パッケージがあり、`prepare` の check-sbom が通り、OSV の結果に同梱のパッケージがスキャンの対象として出る
- A6: `gh pr checks <PR>` → 全部 pass。Windows のログで梱包した両サーバーの tools/list と tools/call が通っている
- A7: `npm pack` の tarball をリポジトリの外で展開し、node_modules の無い場所で一時の DB に向けて、SDK のクライアントから `node <展開先>/package/plugin/dist/mcp.js` と `node <展開先>/package/plugin/dist/mcp-record.js` → 両方で initialize・tools/list・tools/call が返る
- A8: 梱包した v2 のサーバーを中継で挟み `claude -p` と `codex exec` → Claude Code は `server/discover` に -32601 が返って `initialize` 2025-11-25 に戻り、Codex は `initialize` 2025-06-18 → tools/list まで通る
- A9: 中継（一時の SPHICA_HOME を渡し `SPHICA_DB` を消す）を挟み、status・search・read と trace_begin・record_context・record_check・record_save を呼ばせる `claude -p --mcp-config=<中継の設定>` → すべて返り、一時の DB の caller の列が今と同じ形で入る。持ち主の `~/.sphica` の DB と spool の更新時刻は変わらない
- A10: CLI は MCP と別に `HOME=<一時> sphica init` と `HOME=<一時> sphica doctor` → どちらも通る
- A11: 持ち主が対話で、使い捨てのリポジトリで /sphica:forget を `SPHICA_HOME=<一時> claude` → 確認に違う数を打つと何も消えず、正しい数を打つと消える
- A12: structuredContent の fixture を 3 回 `claude -p` → 結果が PR にあり、`server/src/mcp.ts` の注記がそれに合う
- A13: main と PR の head で `bun run bundle` → 前後のバイト数と内訳が PR にある
- A14: release の後に `bun run release:status` → consistent。release の run が全 job success、merge 後の main の OSV と Scorecard の run が success で、code scanning に同梱のパッケージの新しいアラートが出ていない

## リスク

- Codex でツール呼び出しを確かめられない → `_meta` は SDK のクライアントのテストで、接続は中継の A8 で見る。Codex 固有の不具合が出たら次の release で直す。PR 本文に確かめていないことを書く
- 次の Claude Code が 2026 年版だけで接続するようになる → 2026 年版の配信を別 issue で先に進める
- osv-scanner が CycloneDX を `-L` でも読まない → 止めて、release の OSV と code scanning に載せる別の形を持ち主と決める
- `Background (from the session that started this one):` が、ホストではなく親のセッションのモデルが書いた文だった → 落とす根拠が 1 件だけなので、実装中に形の出どころを確かめ、ホストの文と確かめられなければ落とさない（PR に書く）
- bundle が小さくならない → 実測をそのまま PR に書く

## 未解決

なし

## 変更履歴
