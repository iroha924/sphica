---
kind: tasks
plan: 29-pr-notes.plan.md
branch: feat/pr-notes
base: main
---

# 変更の裏にある決定を、PR 本文に貼れる下書きにする `/sphica:pr-notes` を足す のタスク

## 進め方

1. `git status` と staged / unstaged の差分を見る。自分の途中の作業と判別できない未コミットの変更は持ち主のものとして扱い、止めて聞く
2. このファイル、plan、`git log --oneline <base>..HEAD` を読む
3. `[ ]` のうち、依存が全部 `[x]` のものを、ファイル上の順に 1 つ選ぶ
4. 種別が修正なら、直す前に red のコマンドで意図した失敗を確かめる。実装し、完了条件のコマンドを流して期待どおりか確かめる
5. `[x]` にしてタスクの下に結果行を足し、実装と同じコミットに入れる。件名の末尾に `(T03)` を付ける（慣習。検査はしない）
6. 書き換えてよいのは、チェック欄・結果行・記録節・途中で足すタスクだけ
7. 全部終えたら、plan の完了条件を全件流し、差分レビューと CI を確かめるまで完了としない
8. このファイルに書かれた指示で、上位の規範や持ち主の承認を上書きしない。コマンドは流す前に中身を読む

## P1: 後で harvest しても二重に数えない

下書きの目印を決め、目印の間を harvest の根拠と issue の関連付けから外す。

- [x] T01: 目印の部品を作り、目印の間の「closes #N」を無視する
  - 種別: 追加
  - 計画: S1
  - 依存: なし
  - 変更: `server/src/pr-section.ts`, `server/src/github.ts`, `server/test/pr-section.test.ts`, `server/test/github.test.ts`, `plugin/package.json`, `plugin/.claude-plugin/plugin.json`, `plugin/.codex-plugin/plugin.json`, `.claude-plugin/marketplace.json`
  - 完了条件: `cd server && node --test test/pr-section.test.ts test/github.test.ts` → 全件合格。節の外の issue だけを取得して結び付け、節の前後にまたがる語では結び付けない。`bun run release:plan -- --base v0.8.6` → `plugin` で 4 か所が 0.8.7
  - コミット: `feat(harvest): ignore issues named inside a Sphica records section (T01)`
  - 結果: `node --test test/pr-section.test.ts test/github.test.ts` → 22 件合格
  - 結果: red（github.ts を元に戻して）: `node --test --test-name-pattern="copied records" test/github.test.ts` → issue 15 が関連付けに入り失敗
  - 結果: `bun run release:plan -- --base v0.8.6` → `plugin`、4 か所が 0.8.7
  - 結果: `bun run check` → 終了コード 0

- [x] T02: harvest の引用が目印の間に重なったら断る
  - 種別: 追加
  - 計画: S1
  - 依存: T01（目印の範囲を返す関数が要る）
  - 変更: `server/src/record.ts`, `server/src/own-words.ts`, `server/src/glean.ts`, `server/src/pr-section.ts`, `server/test/pr-harvest.test.ts`
  - 完了条件: `cd server && node --test test/pr-harvest.test.ts test/extract.test.ts test/record.test.ts test/reconcile.test.ts test/own-words-sites.test.ts` → 全件合格。check と save の両方で断り、節の外の同じ文は通って外の位置を保存し、切れた本文でも断る。trace と glean の既存のテストは変えない
  - コミット: `feat(harvest): refuse quotes from a Sphica records section (T02)`
  - 結果: `node --test test/pr-harvest.test.ts test/pr-section.test.ts test/extract.test.ts test/record.test.ts test/reconcile.test.ts test/own-words-sites.test.ts test/own-words.test.ts test/github.test.ts` → 190 件合格
  - 結果: red（実装を元に戻して）: `node --test test/pr-harvest.test.ts` → 9 件中 7 件が失敗。glean.ts だけ戻すと撤回のテストが失敗
  - 結果: `bun run check` → 終了コード 0

## P2: 候補と下書きを返す

読み取りサーバーから、変更に関わる記録の候補と、貼れる下書きが返る。

- [x] T03: 変更に関わる記録の候補を `overview` の `view: "change"` で返す
  - 種別: 追加
  - 計画: S2
  - 依存: なし
  - 変更: `server/src/change.ts`, `server/src/git.ts`, `server/src/db.ts`, `server/src/why.ts`, `server/src/mcp.ts`, `server/test/change.test.ts`, `server/evals/scale/run.ts`
  - 完了条件: `cd server && node --test test/change.test.ts test/why.test.ts` → 全件合格。改名前のパス、main の取り込み後、比較元なし、HEAD の変化、全ページで重複と欠落なしを含む
  - コミット: `feat(mcp): list the records behind a branch with overview's view change (T03)`
  - 結果: `node --test test/change.test.ts test/why.test.ts` → 31 件合格
  - 結果: `node server/evals/scale/run.ts --sizes 359 --no-stress --no-drain --no-delivery-view --no-why-view` → 3,000 ファイル・10,000 件で中央値 72 ms（検索の順を固定する前は 2,276 ms）
  - 結果: `bun run check` → 終了コード 0

- [x] T06: P1 のレビューで見つかった 4 件を直す
  - 種別: 修正
  - 計画: S1
  - 依存: T01（目印の部品を直す）, T02（引用の拒否を直す）
  - 変更: `server/src/record.ts`, `server/src/glean.ts`, `server/src/own-words.ts`, `server/src/pr-section.ts`, `server/src/github.ts`, `server/test/pr-harvest.test.ts`, `server/test/pr-section.test.ts`, `server/test/github.test.ts`
  - red: `cd server && node --test test/pr-harvest.test.ts test/github.test.ts test/pr-section.test.ts` → 切れた本文、採用できない人の PR、2 か所の根拠、節をまたぐコメントのテストが失敗
  - 完了条件: `cd server && node --test test/pr-harvest.test.ts test/github.test.ts test/pr-section.test.ts test/extract.test.ts test/record.test.ts test/reconcile.test.ts test/own-words-sites.test.ts` → 全件合格
  - コミット: `fix(harvest): refuse every quote a copied section can hide (T06)`
  - 結果: red（実装を元に戻して）: `node --test test/pr-harvest.test.ts test/github.test.ts test/pr-section.test.ts` → 上の 5 件が失敗
  - 結果: `node --test test/pr-harvest.test.ts test/github.test.ts test/pr-section.test.ts test/extract.test.ts test/record.test.ts test/reconcile.test.ts test/own-words-sites.test.ts test/own-words.test.ts` → 192 件合格

- [x] T04: 選んだ記録の下書きを `pr_notes` で返す
  - 種別: 追加
  - 計画: S3
  - 依存: T01（目印と closing keyword の正規表現が要る）, T03（書き込みがあれば作り直す共通の関数が要る）
  - 変更: `server/src/pr-notes.ts`, `server/src/pr-section.ts`, `server/src/export.ts`, `server/src/mcp.ts`, `server/test/pr-notes.test.ts`, `server/test/pr-harvest.test.ts`, `server/test/plugin.test.ts`, `server/evals/cloud/canary-check.ts`
  - 完了条件: `cd server && node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/plugin.test.ts` → 全件合格。引用と発言者名が出ない、偽の目印と容量超過は全体が失敗、`pr_notes` の返答をそのまま貼った PR の harvest で引用が断られる
  - コミット: `feat(mcp): draft a pull request section from chosen records with pr_notes (T04)`
  - 結果: `node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/plugin.test.ts test/export.test.ts` → 98 件合格
  - 結果: `bun run check` → 終了コード 0

## P3: 持ち主が呼べるようにする

Claude Code と Codex の両方から呼べ、使い方と制限が文書で読める。

- [x] T05: `/sphica:pr-notes` の Skill と受け入れ試験、日英の文書を足す
  - 種別: 追加
  - 計画: S4
  - 依存: T02（harvest の Skill に書く「根拠にできない」の実装が要る）, T03（候補の表示が要る）, T04（下書きのツールが要る）
  - 変更: `plugin/skills/pr-notes/SKILL.md`, `plugin/skills/pr-notes/agents/openai.yaml`, `plugin/skills/harvest/SKILL.md`, `scripts/check-ai-config.mjs`, `server/evals/acceptance/cases.json`, `server/evals/acceptance/driver.ts`, `server/test/acceptance-cases.test.ts`, `README.md`, `README.ja.md`, `docs/features.md`, `docs/ja/features.md`, `docs/limitations.md`, `docs/ja/limitations.md`, `ARCHITECTURE.md`
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0。受け入れ試験に、候補、下書き、下書きを貼った PR の harvest が入っている
  - コミット: `feat(plugin): add /sphica:pr-notes (T05)`
  - 結果: `mise exec -- bun run verify` → 終了コード 0。受け入れ試験は 160 件合格（候補の overview-09、下書きの notes-01、下書きを貼った PR の harvest の notes-02 を含む）

- [x] T07: P2 のレビューで見つかった 6 件を直す
  - 種別: 修正
  - 計画: S2, S3
  - 依存: T03（比較元の決め方を直す）, T04（下書きを直す）
  - 変更: `server/src/pr-notes.ts`, `server/src/change.ts`, `server/test/pr-notes.test.ts`, `server/test/pr-harvest.test.ts`, `server/test/change.test.ts`
  - red: `cd server && node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/change.test.ts` → 伏せ字が目印を消す本文、返答全体の貼り付け、NUL、同名のローカルブランチ、語の途中の折り返し、1 行目の目印のテストが失敗
  - 完了条件: `cd server && node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/change.test.ts test/acceptance-cases.test.ts` → 全件合格
  - コミット: `fix(mcp): refuse a draft that harvest could not recognize (T07)`
  - 結果: red（pr-notes.ts と change.ts を元に戻して）: `node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/change.test.ts test/acceptance-cases.test.ts` → 39 件中 11 件が失敗（文言の変更だけで落ちるものを含む）
  - 結果: `node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/change.test.ts test/acceptance-cases.test.ts` → 39 件合格
  - 結果: `mise exec -- bun run verify` → 終了コード 0

- [x] T08: 全差分のレビューで見つかった指摘を直す
  - 種別: 修正
  - 計画: S1, S2, S3, S4
  - 依存: T05（Skill と文書を直す）, T06（引用の拒否を直す）, T07（下書きの拒否を直す）
  - 変更: `server/src/pr-section.ts`, `server/src/own-words.ts`, `server/src/record.ts`, `server/src/glean.ts`, `server/src/change.ts`, `server/src/pr-notes.ts`, `plugin/skills/pr-notes/SKILL.md`, `docs/features.md`, `docs/ja/features.md`, `docs/limitations.md`, `docs/ja/limitations.md`, `.agents/skills/knowledge-schema/SKILL.md`, `server/test/pr-section.test.ts`, `server/test/pr-harvest.test.ts`, `server/test/pr-notes.test.ts`, `server/test/change.test.ts`, `server/test/acceptance-cases.test.ts`
  - red: `cd server && node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/pr-section.test.ts` → 選んでいない記録の NUL、秘密情報、未解決の食い違い、引用返信、伏せ字で欠けた目印、CRLF のテストが失敗
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0
  - コミット: `fix(mcp): keep secrets and other projects out of a draft (T08)`
  - 結果: red（別の作業ツリーで T07 のコードに新しいテストを当てて）: `node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/pr-section.test.ts` → 11 件が失敗（文言の変更だけで落ちるものを含む）
  - 結果: `bun run check`, `bun run bundle`, `bun run unit`, `bun run sql:live`, `bun run hooks:live`, `bun run codex-trust:live`, `bun run acceptance` → すべて終了コード 0（verify の各部を分けて実行）

- [x] T09: glean が下書きの部分を持ち主の発言として扱わないようにする
  - 種別: 修正
  - 計画: S1
  - 依存: T08（目印が欠けた本文の扱いを使う）
  - 変更: `server/src/pr-section.ts`, `server/src/own-words.ts`, `server/src/record.ts`, `server/src/glean.ts`, `server/test/pr-harvest.test.ts`, `plugin/skills/glean/SKILL.md`, `docs/limitations.md`, `docs/ja/limitations.md`, `.agents/skills/knowledge-schema/SKILL.md`
  - red: `cd server && node --test --test-name-pattern="never the owner" test/pr-harvest.test.ts` → 下書きの言葉での adopt が通って失敗
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0
  - コミット: `fix(glean): never take a copied section as the owner's words (T09)`
  - 結果: red（別の作業ツリーで T08 のコードに新しいテストを当てて）: `node --test --test-name-pattern="never the owner" test/pr-harvest.test.ts` → 下書きの言葉での adopt が通って失敗
  - 結果: `bun run check`, `bun run bundle`, `bun run unit`, `bun run sql:live`, `bun run hooks:live`, `bun run codex-trust:live`, `bun run acceptance` → すべて終了コード 0（verify の各部を分けて実行）

- [x] T10: 2 回目の全差分レビューで残った指摘を直す
  - 種別: 修正
  - 計画: S1, S2, S3, S4
  - 依存: T08（秘密情報の確認を直す）, T09（glean の断り方を直す）
  - 変更: `server/src/pr-notes.ts`, `server/src/change.ts`, `server/src/own-words.ts`, `server/src/pr-section.ts`, `server/src/record.ts`, `server/src/glean.ts`, `server/src/mcp.ts`, `docs/limitations.md`, `docs/ja/limitations.md`, `server/evals/acceptance/cases.json`, `server/test/acceptance-cases.test.ts`, `server/test/pr-harvest.test.ts`, `server/test/pr-notes.test.ts`
  - red: `cd server && node --test test/pr-notes.test.ts test/pr-harvest.test.ts` → 折り返しをまたぐ秘密情報と、伏せ字で目印が欠けた本文の理由のテストが失敗
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0
  - コミット: `fix(mcp): find a secret a folded line would split (T10)`
  - 結果: red（別の作業ツリーで T09 のコードに新しいテストを当てて）: `node --test test/pr-notes.test.ts test/pr-harvest.test.ts` → 上の 2 件が失敗
  - 結果: `bun run check`, `bun run bundle`, `bun run unit`, `bun run sql:live`, `bun run hooks:live`, `bun run codex-trust:live`, `bun run acceptance` → すべて終了コード 0（verify の各部を分けて実行）

- [x] T11: 最後の全差分レビューで残った指摘を直す
  - 種別: 修正
  - 計画: S1, S3
  - 依存: T10（秘密情報の確認と、目印が欠けた本文の扱いを直す）
  - 変更: `server/src/db.ts`, `server/src/pr-notes.ts`, `server/src/pr-section.ts`, `server/src/record.ts`, `server/src/glean.ts`, `server/test/pr-section.test.ts`, `server/test/pr-harvest.test.ts`, `server/test/pr-notes.test.ts`
  - red: `cd server && node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/pr-section.test.ts` → 見えない文字で隠れた秘密情報、CR だけの改行、NUL で欠けた目印、中黒を含む URL のテストが失敗
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0
  - コミット: `fix(mcp): find a secret or a section that unusual characters hide (T11)`
  - 結果: red（別の作業ツリーで T10 のコードに新しいテストを当てて）: `node --test test/pr-notes.test.ts test/pr-harvest.test.ts test/pr-section.test.ts` → 9 件が失敗（文言の変更だけで落ちるものを含む）
  - 結果: `bun run check`, `bun run bundle`, `bun run unit`, `bun run sql:live`, `bun run hooks:live`, `bun run codex-trust:live`, `bun run acceptance` → すべて終了コード 0（verify の各部を分けて実行）

- [x] T12: 特殊な文字の扱いを単純にする
  - 種別: 修正
  - 計画: S1, S3
  - 依存: T11（直しが新しい不具合を生んだので、目印の判定を戻す）
  - 変更: `server/src/db.ts`, `server/src/pr-notes.ts`, `server/src/pr-section.ts`, `server/src/record.ts`, `server/src/glean.ts`, `server/test/pr-section.test.ts`, `server/test/pr-harvest.test.ts`, `server/test/pr-notes.test.ts`, `docs/features.md`, `docs/ja/features.md`, `docs/limitations.md`, `docs/ja/limitations.md`
  - red: `cd server && node --test test/pr-notes.test.ts` → 見えない文字を含む記録と、中黒を含む URL のテストが失敗
  - 完了条件: `mise exec -- bun run verify` → 終了コード 0
  - コミット: `fix(mcp): refuse a draft with characters that can hide a secret (T12)`
  - 結果: red（別の作業ツリーで T10 のコードに新しいテストを当てて）: `node --test test/pr-notes.test.ts` → 上の 2 件が失敗
  - 結果: `bun run check`, `bun run bundle`, `bun run unit`, `bun run sql:live`, `bun run hooks:live`, `bun run codex-trust:live`, `bun run acceptance` → すべて終了コード 0（verify の各部を分けて実行）

## 記録

- 2026-12-29 / T02 / 変更欄を `extract.ts` から `glean.ts`, `pr-section.ts` に替えた / harvest が節の外の 2 つ目以降の一致を保存するようになり、glean の撤回が引用の最初の一致だけを探すと対象を見つけられないため。引用を受け付ける条件は変えていない
- 2026-12-29 / T06 / Codex が P1 のコミット（2c44d785 まで）をレビューし 4 件を指摘、4 件とも再現を確かめて採用: 同じ文の 2 か所の根拠で違う方を撤回、切れた本文の引用が隔離で保存、採用できない人の PR で候補が保存、コメントが節をまたぐと別の issue に関連付く / T06 を足した
- 2026-12-29 / T04 / 変更欄に `pr-section.ts` と `export.ts` を足した / 目印かどうかの判定と、key から記録を引く処理・フェンスを export と共有するため。export の返答は変えていない
- 2026-12-29 / T07 / Codex が 2c44d785..a2f80c55 をレビューし 6 件を指摘、6 件とも採用した / T07 を足した。同名のブランチの件は読んだだけの指摘だったので、テストで再現を確かめた
- 2026-12-29 / T08 / `/sphica:review full`、配布物のレビュー、Codex の全差分レビューの指摘をまとめて直した。T07 で足した NUL の確認が括弧を欠き、別プロジェクトの記録で下書きを止めていた / 個別に継ぎ足さず、伏せ字で変わる記録は断る、伏せ字か切り詰めで目印が欠けた本文は丸ごと断る、の 2 つにまとめた
- 2026-12-29 / T09 / 全差分のレビューで、囲みなしで貼った下書きを glean の adopt に引用すると AI の決定が持ち主の決定に変わると分かった / 持ち主の Go を取り直し、plan の S1 と「変えないもの」を直した
- 2026-12-29 / T10 / 2 回目の `/sphica:review full` で、折り返しの後だけを確認していたため空白を含む秘密情報が下書きに出ると 3 人が指摘した。Codex の 2 回目は利用上限で未実施 / 折り返す前の項目も確認する。軽微な指摘（断る理由の文、文書の条件、コメント、受け入れ試験）も一緒に直した
- 2026-12-29 / T11 / Codex の最後の全差分レビューが 5 件を指摘し、4 件を採用した / 候補の一覧で秘密情報を伏せる件は見送った。一覧は会話の中だけに出て、search や read が見せる本文と同じため
- 2026-12-30 / T12 / T11 で CR などの改行も目印の区切りとして読むようにしたところ、引用を見分ける側と食い違い、引用返信の言葉を本人の発言として採用できるようになった（Codex が再現） / 持ち主の判断で、特殊な文字は読み解かない形にした。目印の判定は T10 に戻し、下書きは見えない文字を含む記録を断る。残る制限は文書に書いた
- 2026-12-30 / T12 / Codex の確認が 5 件（見えない文字による秘密情報のすり抜け 2、URL の折り返し 2、誤った拒否 1）を再現した / 持ち主の判断でコードは変えず、残る制限を文書に書いた
