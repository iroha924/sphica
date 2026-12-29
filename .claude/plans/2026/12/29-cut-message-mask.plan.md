---
kind: plan
status: approved
codex_session: none
codex_rounds: 0
approved_at: 2026-12-29
---

# Keep no part of a secret that the cut of a long message splits

## 要点

- A message over 128 KiB keeps its first and last 8 KiB. When masking shrinks the text there, or one key is longer than the 16 KiB read, the part of a key or token the read cuts off is stored unmasked. After this change it is not stored
- Only `fit()` in `server/src/capture.ts` changes: it reads 64 KiB from each end instead of 16, and never keeps the 16 KiB next to where the read stops, except text before the first secret
- Messages up to 128 KiB, and longer ones without secrets, are stored exactly as today
- When an end is almost all secrets, less than 8 KiB of it is kept; the words before the first secret (or after the last) stay
- It ships in 0.8.5 with #454. Nothing is pushed until the work and its review are done
- What is already stored is not changed; the release notes say how to remove it

## 持ち主の決定

- The fix ships together with the document fixes of #454, in 0.8.5 (2026-12-29)
- A vulnerability fix stays local until it is done and reviewed (record u429)

## 目的

`fit()` leaves no line of a private key and no piece of a token that `mask()` would mask in the whole message, wherever the cut falls.

## 対象外

- Shapes `mask()` does not know (PGP keys, a BEGIN with no END), secrets longer than about 56 KiB, and one longer than 16 KiB split where the reading stops when almost everything before it was masked
- Rewriting what is already in the database: it has no copy of the original to mask again

## 前提

- Reproduced on 88e5a773 with generated keys: 6 keys of 4096 bits leave 49 base64 lines, one 16384-bit key 67, one 20 KB key 126, and 40 JWTs a 600-character piece. One or two 4096-bit keys leave nothing
- `fit()` serves captured prompts and replies, `init --history`, pull request text, and diff hunks (`capture.ts:651`, `github.ts:427`, `github.ts:490`)
- A prototype outside the repository left nothing in any of these cases, returned the same result as today for two long texts without secrets, and took 77 ms on 20 MB (86 ms today)

## 方針

Mask the first and last `MAX_MESSAGE / 2` bytes. From each masked end keep at most `KEEP` bytes, and of the 16 KiB next to where the read stopped only what lies before the first mask (after the last one, at the end): that text has not moved, so it is far from the cut. `redacted` becomes whether a kept part differs from the message's own start or end.

## 採った案と棄却した案

- 採用: read more and drop the masked text next to the cut. It holds for every shape `mask()` knows. 棄却: find only private key ranges before the cut (tokens still leak)
- 棄却: drop an unpaired BEGIN or END at the edge (tokens still leak)
- 棄却: mask the whole message (regular expressions would run over input of any size, which the code avoids on purpose)

## 手順

- S1: tests that fail today, then the fix in `fit()`
- S2: release notes and the PR body of #454

## 完了条件

- A1: `node --test server/test/capture.test.ts` → passes, and the new tests fail on the code before the fix
- A2: `bun run verify` → exit 0
- A3: `/sphica:review full` on the whole branch → no finding that meets the fix criteria is left

## リスク

- A long message whose end is almost all secrets loses the words between them → accepted; the words before the first and after the last stay

## 未解決

なし

## 変更履歴

- 2026-12-29 / named the second length limit under 対象外 / found while implementing / no new Go: the approach is the same
- 2026-12-29 / 16 KiB instead of 8 next to the cut, and the text before the first mask always kept / review round 2: a 16384-bit key split after others left a piece, and a long value took the question before it away / no new Go: it leaks less and keeps more, in the same function
