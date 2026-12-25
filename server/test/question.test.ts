// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import katakana from "../src/katakana-words.json" with { type: "json" };
import { questionOf, weigh } from "../src/question.ts";
import { queryTerms, terms } from "../src/text.ts";

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
const LISTED = katakana.words.flat();
const words = (question: string) => questionOf(question).words;
const takes = (question: string, text: string) => weigh(questionOf(question), text).strong;
/** What counting the index's terms alone would take */
const byTerms = (question: string, text: string) => {
  const held = new Set(terms(text));
  const asked = queryTerms(question);
  return asked.filter((w) => held.has(w)).length * 2 > asked.length;
};

test("a listed katakana word is one word of a question, alone or beside another, in the spelling that stands for it", () => {
  for (const [question, want] of [
    ["未登録 リポジトリ 知らせ", ["未登録", "リポジトリ", "知"]],
    ["データベースマイグレーション", ["データベース", "マイグレーション"]],
    ["レポジトリのリポジトリ", ["リポジトリ"]],
    ["リポジトリ connectReader の理由", ["リポジトリ", "connectreader"]],
    ["メンテナンスモード", ["メンテナンス", "モード"]],
    ["サーバーレスポンス", ["サーバー", "レスポンス"]],
    ["フィードバックログ", ["フィードバック", "ログ"]],
    ["パス・キー", ["パス", "キー"]],
    ["ﾘﾎﾟｼﾞﾄﾘ", ["リポジトリ"]],
  ] as const)
    assert.deepEqual(words(question), [...want], question);
});

test("a text sharing only one katakana word with a short question is not taken, and neither is one holding its letters in other words", () => {
  for (const [question, text] of [
    ["未登録 リポジトリ 知らせ", "リポジトリの置き場所は人によって違う。"],
    ["エンドポイント", "エンドは固定で、ポイントは変わる。"],
    ["プリンター 設定", "リンターの設定は一つにまとめる。"],
    ["プロキシミティ 上限", "プロキシの上限を決める。"],
    ["サーバーレス", "サーバーレスポンスは JSON にする。"],
    ["ロードマップ", "ダウンロードマップを作る。"],
    ["ロールバック", "ロール・バックアップ・監査を分ける。"],
    ["クラスター", "クラスタイプの一覧を直す。"],
    ["クラスタ", "クラスタグの付け方を決める。"],
    ["ルーター", "メインルータイプを直す。"],
  ] as const)
    assert.ok(!takes(question, text), `${question}: ${text}`);
});

test("a text holding the words is taken in every spelling, and where the splitter cuts a run at another place", () => {
  for (const [question, text] of [
    ["レイテンシー 上限", "レイテンシの上限は 200 ms にする。"],
    ["リファクタリング 分ける", "リファクタは別の PR に分ける。"],
    ["マーケットプレイス 上限", "マーケットプレースの上限を決める。"],
    ["フロントエンド 上限", "フロント・エンドの上限を決める。"],
    ["メンテナンスページ", "メンテナンス中のページを出す。"],
    ["サーバーレスポンス 形式", "レスポンスの形式は JSON にする。"],
    ["フィードバックログ 期限", "フィードバックのログの期限は 30 日。"],
    ["パス・キー 検証", "パスとキーを検証する。"],
    ["ワークフロー 期限", "チームワークフローの期限は 30 日。"],
    ["チェックリスト 期限", "データチェックリストの期限は 30 日。"],
    ["インポートトークナイザ 期限", "トークナイザの期限は 30 日。"],
    ["リポジトリパス 区切り", "リポジトリの区切りはスラッシュにする。"],
  ] as const)
    assert.ok(takes(question, text), `${question}: ${text}`);
});

const piece = fc.oneof(
  fc.constantFrom(...LISTED),
  fc.constantFrom(
    "サーバー",
    "タイプ",
    "ログ",
    "チーム",
    "データ",
    "設定",
    "期限",
    "の",
    "・",
    " ",
    "\n",
    "get_x",
    "Full",
  ),
  fc.string({ maxLength: 4 }),
);
const runs = { seed: 20261225, numRuns: 300 };
const text = fc.array(piece, { maxLength: 8 }).map((ps) => ps.join(""));

test("any text is taken by itself as a question", () => {
  fc.assert(
    fc.property(text, (t) => !words(t).length || takes(t, t)),
    runs,
  );
});

test("a question without a listed word is judged by the index's terms alone", () => {
  fc.assert(
    fc.property(text, text, (q, t) => {
      if (questionOf(q).spellings.length) return;
      assert.deepEqual(words(q), queryTerms(q));
      assert.equal(takes(q, t), byTerms(q, t));
    }),
    runs,
  );
});

test("several texts are weighed together, and whether the first holds any word is told apart", () => {
  const found = weigh(questionOf("リポジトリ 期限 手順"), "リポジトリの期限", "手順");
  assert.deepEqual(found, {
    matched: ["リポジトリ", "期限", "手順"],
    own: true,
    strong: true,
    parts: [],
  });
});

test("the katakana list holds each spelling once, as the splitter's input is folded, and each is found whole", () => {
  assert.equal(new Set(LISTED).size, LISTED.length);
  for (const same of katakana.words)
    for (const w of same) {
      assert.match(w, /^[\p{Script=Katakana}ー]{3,}$/u);
      assert.equal(w, w.normalize("NFKC"));
      assert.deepEqual(words(w), [same[0]], w);
    }
});

test("a long line without a break is judged in time proportional to it, however many terms it has", () => {
  const q = questionOf("リポジトリ 期限");
  assert.ok(weigh(q, `リポジトリの期限 ${"b ".repeat(300_000)}`).strong);
  const at = (n: number) => {
    const line = "リポジトリ検討事項確認作業手順書類整理担".repeat(n);
    return Math.min(
      ...[1, 2, 3].map(() => {
        const t = performance.now();
        weigh(q, line);
        return performance.now() - t;
      }),
    );
  };
  at(500);
  // 10 times the text: about 10 times the time, or 100 when it grows with the square. A busy machine blurs it well under 40
  const [small, large] = [at(1_000), at(10_000)];
  assert.ok(large < small * 40, `${small.toFixed(1)} ms, then ${large.toFixed(1)} ms for 10 times the text`);
});

test("a listed word with a space, a line break, or a mark inside is found where its terms are", () => {
  let tried = 0;
  for (const same of katakana.words)
    for (const word of same) {
      const parts = Array.from(segmenter.segment(word), (x) => x.segment);
      for (const gap of [" ", "\u3000", "\n", "\r\n", "\t", "-", "/", "・", "\u200b"]) {
        const text = `${parts.join(gap)}の期限を決める。`;
        if (!byTerms(`${word} 期限`, text)) continue;
        tried++;
        assert.ok(takes(`${word} 期限`, text), JSON.stringify(text));
      }
    }
  assert.ok(tried > LISTED.length, `${tried} texts tried`);
});

test("a question of any length asks the index for a bounded number of terms", () => {
  const long = Array.from({ length: 2_000 }, (_, i) => `リポジトリ word${i}`).join(" ");
  assert.ok((questionOf(long).match ?? "").split(" OR ").length < 60);
});
