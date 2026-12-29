---
kind: tasks
plan: 29-cut-message-mask.plan.md
branch: docs/match-implementation
base: main
---

# Tasks: keep no part of a secret that the cut of a long message splits

## P1: The fix and its release text

- [x] T01: Drop the masked text next to the cut in `fit()`
  - 種別: 修正
  - 計画: S1
  - 依存: なし
  - 変更: `server/src/capture.ts`, `server/test/capture.test.ts`
  - red: `node --test server/test/capture.test.ts` → the new tests find key lines and token pieces in the stored body
  - 完了条件: `node --test server/test/capture.test.ts` → passes
  - コミット: `fix(capture): keep no part of a secret that the cut of a long message splits`
  - 結果: red: the new test failed at "six 4096-bit keys, start, offset 0" with the fifth key in the body. After the fix: 76 / 76 pass
- [x] T03: Keep the words before the first secret and cover a 16384-bit key
  - 種別: 修正
  - 計画: S1
  - 依存: T01（it changes the same lines）
  - 変更: `server/src/capture.ts`, `server/test/capture.test.ts`
  - red: `node --test server/test/capture.test.ts` → five 16384-bit keys leave a piece
  - 完了条件: `node --test server/test/capture.test.ts` → passes
  - コミット: `fix(capture): keep the words before the first secret and drop a longer edge`
  - 結果: red: failed at "five 16384-bit keys, start, offset 2400". After the fix: 76 / 76 pass
- [ ] T02: Say it in the PR body and release notes of #454
  - 種別: 変更
  - 計画: S2
  - 依存: T01（the notes describe its result）
  - 変更: the PR body
  - 完了条件: `gh pr view 454 --json body` → names the fix, published right before the release
  - コミット: none

## 記録

- 2026-12-29 / T03 / review round 2 found both / added the task
