---
kind: plan
status: approved
approved_at: 2026-11-30
---

# publish の事前チェックで、生の IP への通信も止まっているかを確かめる

## 要点

- `release.yml` の `publish` は、harden-runner の block が効いているかを `https://example.com` に届くかだけで見ている。これは DNS の段階で止まるので、パケットの段階の block が効かなくても通る
- 事前チェックに「名前を使わない TCP 接続も止まること」と「許可した宛先には届くこと」を足す。どちらかが崩れたら npm に出す前に止める
- 出荷物は変わらない（release kind は `none`）

## 持ち主の決定

- 2026-11-30: 生の IP のチェックを足す（upstream の修正を待つ案は選ばなかった）
- 2026-11-30: この計画で Go。確かめ方は A（使い捨てブランチで流す）
- 2026-11-30: grill-codex は省く（持ち主が Codex を解約したため。レビューは `/sphica:review full` と `review-shipping`）

## 前提

- harden-runner v2.23.0 が入れる agent v0.18.1 は、OUTPUT の規則を `eth0` に固定している（`step-security/agent` の `firewall.go`）。v0.18.2（2026-11-25）は既定の経路から interface を検出し、「AWS では `enp39s0` など」とコメントにある。harden-runner の main は v2.23.0 と同じコミットで、v0.18.2 を入れる版はまだ無い
- v0.6.73 の `publish`（run 45395550117）は AWS の runner（us-west-2）で、agent v0.18.1 で走り、事前チェックは通った（`curl: (28) Connection timed out`）。v0.6.71 と v0.6.72 は Azure（security レーンの報告。v0.6.73 だけ自分で確かめた）
- upstream の step-security/harden-runner#721（open）の本文は `curl https://example.com` が通るという報告で、メンテナーの「再現した」（2026-11-17）はこれへの返答。AWS の runner で生の IP が通るという分析は別の利用者の 2026-11-20 のコメントで、メンテナーは「調査中」と返しただけ
- 実測（run 46431104010、2026-11-30）: AWS の 3 job（`enp39s0`）は直す前のチェックが通り、9.9.9.9 と 208.67.222.222 の 443 に TCP でつながった。Azure の 5 job（`eth0`）は届かない
- 未検証: `publish` ジョブそのもの（リリースでしか走らない）。probe は同じ runner の種類・同じ設定の別 job
- agent は DNS over HTTPS のため `8.8.8.8`・`8.8.4.4`・`1.1.1.1` の 443 を、agent 自身の UID だけに許可する。混乱しないよう、チェックの宛先にはこの 3 つを使わない
- 事前チェックは checkout より前に走るので、`scripts/` のファイルは使えない（inline で書く）

## 方針

`Is traffic outside the allowed endpoints blocked` の中身を次の 3 段にする。

1. **対照**: `https://registry.npmjs.org/-/ping` に届くこと。届かなければ「block か障害か区別できない」として止める。curl が無い・ネットワークが落ちている場合に、下の 2 つが空振りで通るのを防ぐ
2. **名前**: `https://example.com` に届かないこと（今と同じ）
3. **生の IP**: `9.9.9.9:443` と `208.67.222.222:443` に TCP でつながらないこと。`timeout 10 bash -c '</dev/tcp/<ip>/443'` を使う。TLS は見ない（証明書の失敗を「止まった」と読み違えない）。運営の違う 2 つにして、片方が落ちていても空振りしない

どれかに届いたら、宛先を書いて `exit 1`。

## 影響と費用

- AWS の runner に当たると `publish` が止まる。直近 3 回のリリースでは 1 回が AWS。止まったら npm には出ていないので、`gh run rerun <run-id> --failed` でもう一度流す。持ち主の承認がもう 1 回要る
- `plugin-release` の Skill の「When a job fails」に、このチェックで止まったときは、メッセージごとに原因を分けて、版を上げずに再実行する、と足す（今は「Fix it, bump the version」になる）
- harden-runner が agent v0.18.2 を取り込んだら、Dependabot の更新（cooldown 7 日）で入れれば、AWS でも通るようになる。チェックは外さない

## 選ばなかった案

- upstream を待つ: その間、AWS に当たると block が効かないまま publish する
- `https://<ip>` を curl で叩く: 証明書の名前が合わないと exit 60 になり、届いているのに止まったと読み違える
- ICMP や DNS の生パケット: runner の設定しだいで元から通らず、block の証拠にならない
- `disable-sudo`・interface の検出を自分で足す: upstream の仕事で、こちらで持つと壊れ方が増える

## 確かめ方

- **red**: 直す前の事前チェックを、block の効かない runner で流すと通ってしまうこと。**green**: 同じ job で新しいチェックが止まること。Azure の job では新しいチェックが通ること
- 手段は 2 つ。`publish` 自体はリリースでしか走らないので、どちらも本番ではない
  - **A（おすすめ）**: 使い捨てのブランチに、block モードの harden-runner と新旧のチェックだけを並べた workflow（`ubuntu-24.04` を 8 job、権限は `contents: read` だけ、シークレットなし）を置いて流し、AWS と Azure の両方の結果を取ってからブランチを消す。公開リポジトリなので、run のログは公開される（upstream の #721 が同じ内容を公開済み）。8 job とも AWS に当たらないこともある
  - **B**: 流さずに、次のリリースの `publish` で初めて確かめる。ログに余計なものは残らないが、AWS で止まることは実測できない
- `actionlint`、`bun run verify`、`release:plan`（`none`）、`/sphica:review full`、`review-shipping`

## 完了条件

- [ ] 事前チェックが 3 段になり、A なら red と green の run の URL が PR 本文にある（B なら「未検証」と書く）
- [ ] `plugin-release` の Skill に再実行の手順がある
- [ ] CI が全項目 pass
