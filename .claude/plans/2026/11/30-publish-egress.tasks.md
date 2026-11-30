---
kind: tasks
plan: 30-publish-egress.plan.md
branch: ci/publish-egress-raw-ip
base: main
---

# publish の事前チェックで、生の IP への通信も止まっているかを確かめる のタスク

## P1: 事前チェック

AWS の runner で harden-runner の block が効いていないとき、`publish` が npm に出す前に止まる。

- [x] T01: 事前チェックを 3 段にし、止まったときの手順を `plugin-release` に足す
  - 種別: 修正
  - 計画: 方針 1〜3
  - 依存: なし
  - 変更: `.github/workflows/release.yml`, `.agents/skills/plugin-release/SKILL.md`
  - red: 使い捨てブランチの run 46431104010 → AWS の 3 job（`enp39s0`）で、直す前のチェックが成功し、9.9.9.9 と 208.67.222.222 に TCP でつながった
  - 完了条件: 同じ run で、AWS の job は新しいチェックが失敗し、Azure の job は成功する
  - コミット: `ci(release): stop publish when raw IP traffic is not blocked (T01)`
  - 結果: 上の run で、AWS の 3 job は `old=success new=failure`、Azure の 5 job（`eth0`）は `old=success new=success`。`actionlint` → 0

## 記録

- 2026-11-30 / T01 / 実測（run 46431104010）: AWS の 3 job（`enp39s0`）は直す前のチェックが通り、9.9.9.9 と 208.67.222.222 の 443 に TCP でつながった。Azure の 5 job（`eth0`）は届かない。AWS の割合は 8 job 中 3（このときの 1 回だけの数）
- 2026-11-30 / T01 / `/sphica:review` の round 1 の指摘（コメントの事実、Skill の順序と条件、対照の失敗の読み方）を直した。対照が curl と TCP の 2 つになった（実測の時点で既に 2 つ。計画の本文だけ 1 つだった）。`2>/dev/null` と文言を変えたので、いまの本文は runner では流していない（162 通りのスタブで合否の論理は同じ）
- 2026-11-30 / T01 / round 2 の後、持ち主の選択（A）で Skill の項を短くし、名前に届いたときの表示に宛先を足した。この修正は `/sphica:review` を通していない（`review-shipping` は差分を読み、文言の指摘 2 件を直した）。計画の「disable-sudo は upstream の仕事」は誤りで、固定した Action に入力がある（この PR では設定しない）
