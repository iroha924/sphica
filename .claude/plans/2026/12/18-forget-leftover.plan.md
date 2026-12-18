---
kind: plan
status: approved
codex_session: none
codex_rounds: 0
approved_at: 2026-12-18
---

# forget した本文を DB ファイルに残さない（0.6.76）

## 要点

- forget した本文の写しが、ページの空き領域に残ることがある。公開済みの 0.6.74 で再現した
- すべての書き込みの接続で `secure_delete` を有効にし、これから写しが残らないようにする
- forget の後始末に VACUUM を足し、すでに残っている写しも消す
- 以前のバージョンで forget した人には、`sphica doctor --reindex` で消せるようにして、リリースノートで案内する
- 別の PR と release（0.6.76）で出す。公開するまで issue・PR・ブランチに不具合の中身を出さない

## 持ち主の決定

- #428（0.6.75）を先に仕上げ、forget の修正は計画を作って次の 0.6.76 で出す（2026-12-18、「OK」）
- u34（2026-09-28）: forget は source の行・source_fts・DB と WAL の残りのバイトを消す。DB の外の複製は消さない

## 目的

- 発言が何件あっても、forget が「cleared」と答えた後の `sphica.db` と WAL に、その本文のバイトが残らない（記録自身の文面は除く）
- 以前のバージョンで作った DB でも同じになる

## 対象外

- DB の外の複製（spool、移行前のバックアップ）。u34 で棄却済み
- 記録自身の文面
- ファイルシステムやストレージの側に残る古いブロック

## 前提

- 再現（0.6.74 の main a27cdd41 と PR #428 の head。一時 DB）: 発言の後に 0・1・5 件足しただけなら残りは 0、20 件と 100 件では 1 か所残る。forget の答えはどれも「done」
- 対話の実機でも、`source` の根のページ（葉から内部ページに変わったもの）の未使用の領域に全文が残った
- 書き込み側の `secure_delete = on` だけ、または forget の後の VACUUM だけで、上の 5 通りすべてで残りが 0 になる。ただし、すでに写しがある DB には前者は効かない
- forget の権限では VACUUM は「authorization denied」。VACUUM は ATTACH、CREATE TABLE など 249 種類の操作を authorizer に尋ねる
- 読み取り中の接続があっても VACUUM は通り、checkpoint だけが busy になる。ほかの書き込みがあると「database is locked」
- 所要時間（手元の Mac、一時 DB）: 5 MB で 22 ms、20 MB で 70 ms、59 MB で 178 ms。持ち主の DB は 19 MB
- `integer primary key` の無いテーブルの rowid を使うコードは無い（VACUUM で rowid が変わっても影響しない）

## 方針

- `server/src/db-write.ts` の `connectWriter`: 全ロールで、authorizer を付ける前に `pragma secure_delete = on` を流す
- VACUUM は `server/src/db-write.ts` の中の 1 つの関数だけが流す。forget の接続の authorizer は、その関数が決まった文字列 `vacuum` を実行している間だけ通す。ほかの DDL と ATTACH は今どおり拒む
- `applyForget` の後始末を optimize → VACUUM → checkpoint(TRUNCATE) の順にする。VACUUM か checkpoint が終わらなければ今の「incomplete」を返し、同じ ids でもう一度流すと続きから終わる
- `sphica doctor --reindex` の最後に VACUUM と checkpoint を足す
- README、ASSURANCE、knowledge-schema の Skill の記述を合わせる

## 採った案と棄却した案

- 採用: 書き込み側の `secure_delete` と forget の VACUUM の両方。棄却: 前者だけ（すでにある写しが残る）、後者だけ（次の forget まで、消えた行や移動した行の写しがファイルに残り続ける）
- 採用: forget の接続のまま、VACUUM の間だけ通す。棄却: owner の接続で流す（forget が使う権限の境界を広げる）、ATTACH や CREATE を常に許す（任意のファイルを開ける）
- 採用: 以前の写しは `doctor --reindex` で消す。棄却: `sphica init` の移行で消す（schema は変わらないのに revision を上げることになる）、起動時に黙って流す（持ち主の DB を予告なく書き直す）

## 手順

- S1: 失敗するテストを足す（20 件以上の DB、`secure_delete` なしで作った DB、`doctor --reindex`）
- S2: `connectWriter` の全ロールで `secure_delete` を有効にする
- S3: VACUUM だけを通す関数を `db-write.ts` に足し、`applyForget` の後始末と `reindex` から呼ぶ。権限のテストも足す
- S4: README、ASSURANCE、knowledge-schema の Skill を合わせ、バージョンを 0.6.76 にそろえる（バージョンは最初にパッケージの入力を変えるコミットに入れる）
- S5: 送信時間と bundle を前後で測り、レビュー、対話の実機での確認、PR、release

## 完了条件

- A1: `cd server && node --test test/forget.test.ts` → 直す前は、20 件以上を足した DB と `secure_delete` なしで作った DB のテストが失敗し（red）、直した後は全件 pass。読み取り中・書き込み中の接続があると「incomplete」になり、もう一度流すと終わるテストを含む
- A2: `caffeinate -i mise exec -- bun run verify` → exit 0。各ロールで ATTACH と DDL が拒まれるテストが今どおり通る
- A3: `HOME=<写しが残った一時 DB のある場所> sphica doctor --reindex` → 写しが 0 になり、索引の検査が通る
- A4: `gh pr checks <PR>` → 全部 pass（Windows を含む）。`/sphica:review full` の指摘の扱いが PR にある
- A5: 持ち主が対話で /sphica:forget を `SPHICA_HOME=<一時> claude` → 終わった後の DB ファイルと WAL に、消した本文が無い

## リスク

- VACUUM には DB と同じくらいの空き容量が要る → 足りなければ「incomplete」と答え、forget 自体は成立している
- `secure_delete` で書き込みが遅くなる → capture の送信時間を前後で測り、PR に書く

## 未解決

なし

## 変更履歴

- 2026-12-19 / VACUUM を、forget の接続の authorizer を開けて流す形から、`clearDeletedText` が revision を確かめて開く専用の接続で流す形にした。後始末が終わらない理由（別のセッション、空き容量など）を返す / レビューで、VACUUM の失敗が checkpoint まで止めることと、authorizer を開ける間は revision を確かめないことが見つかった / VACUUM を「revision を確かめたトランザクションの中だけで書く」決定（2026-10-14）の例外とする / Go あり（2026-12-19）
- 2026-12-19 / 「公開するまで中身を出さない」は、push するまで出さない、に読み替える / release には PR と CI が先に要る。push から公開までを続けて進める / 不要
