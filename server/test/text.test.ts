// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import katakana from "../src/katakana-words.json" with { type: "json" };
import {
  bytes,
  clean,
  ftsQuery,
  head,
  heldWords,
  mask,
  privateKeyRanges,
  queryTerms,
  questionWords,
  quoteSpan,
  reason,
  tail,
  terms,
  uuidFrom,
} from "../src/text.ts";

// A quote is placed on the masked text only when masking cannot have changed which occurrence it names
test("quoteSpan refuses quotes that masking touched and places the rest on the masked text", () => {
  const span = (raw: string, quote: string) => quoteSpan(raw, mask(raw), quote);
  // The only match left is inside the placeholder
  assert.equal(span("TOKEN=redacted123\n", "redacted"), null);
  // One occurrence was masked away, another survives: the survivor is not the same one
  assert.equal(span("API_KEY=abc123def456\nuse abc123def456 here\n", "abc123def456"), null);
  // Overlapping occurrences count: the key eats the first ones, the tail keeps one
  assert.equal(span(`AIza${"a".repeat(75)}\n`, "a".repeat(40)), null);
  assert.equal(span("API_KEY=abc123def456\n", "abc123def456"), null);
  const raw = "# ops\nAPI_KEY=abc123def456\nBack up before a release.\n";
  const masked = mask(raw);
  assert.notEqual(masked, raw);
  const got = span(raw, "Back up before a release.");
  assert.ok(got);
  assert.equal(Buffer.from(masked).subarray(got[0], got[1]).toString(), "Back up before a release.");
  // Unmasked text keeps the first match, as before
  assert.deepEqual(quoteSpan("a b a", "a b a", "a"), [0, 1]);
  assert.equal(quoteSpan("abc", "abc", ""), null);
});

// A whole cited file can hold a placeholder on every line; the check must stay linear in its length
test("quoteSpan and privateKeyRanges stay fast on a file masked on every line", () => {
  const raw = "TOKEN=abc123def456\n".repeat(100_000);
  const masked = mask(raw);
  const started = performance.now();
  assert.deepEqual(quoteSpan(raw, masked, "TOKEN"), [0, 5]);
  assert.equal(quoteSpan(raw, masked, "TOKEN=[redacted]\nTOKEN"), null);
  const keys = "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n".repeat(20_000);
  assert.equal(privateKeyRanges(keys).length, 20_000);
  // Unclosed placeholder openings in the file itself must not make the placeholder scan reread to the end
  const open = `API_KEY=abc123def456\n${"[redacted: \n".repeat(100_000)}`;
  assert.deepEqual(quoteSpan(open, mask(open), "API_KEY"), [0, 7]);
  assert.ok(performance.now() - started < 5000, `took ${Math.round(performance.now() - started)} ms`);
});

test("privateKeyRanges gives the byte ranges mask() replaces", () => {
  const key = "-----BEGIN PRIVATE KEY-----\nMIIEvQ\n-----END PRIVATE KEY-----";
  const text = `日本語\n${key}\ntail`;
  const got = privateKeyRanges(text);
  assert.equal(got.length, 1);
  const [a, b] = got[0] ?? [0, 0];
  assert.equal(Buffer.from(text).subarray(a, b).toString(), key);
  assert.equal(mask(text), "日本語\n[redacted: private key]\ntail");
  assert.deepEqual(privateKeyRanges("-----BEGIN PRIVATE KEY-----\nno end"), []);
});

// Hiragana-only words (particles, auxiliaries, and the like) match every row and dilute lexical ranking.
test("terms split Japanese into words and drop hiragana-only words", () => {
  const got = terms("私はなんて言ってた？埋め込みの再ランクを試した");
  for (const w of ["私", "埋", "込", "再", "ランク"])
    assert.ok(got.includes(w), `${w} is missing: ${got.join(",")}`);
  for (const w of ["は", "なんて", "の", "を", "た", "め"]) assert.ok(!got.includes(w), `${w} remains`);
  // Import and query produce the same terms (a different dictionary on one side would miss).
  assert.deepEqual(terms("埋め込み"), terms("埋め込みの"));
});

// Conjugated verbs and English plurals meet their other forms on both sides
test("kanji words drop trailing kana and English plurals become singular", () => {
  assert.deepEqual(terms("入れる"), terms("入れない"));
  assert.deepEqual(terms("package managers"), terms("package manager"));
  for (const w of ["status", "class", "analysis"]) assert.deepEqual([...new Set(terms(w))], [w]);
  const pairs: [string, string][] = [
    ["policies", "policy"],
    ["classes", "class"],
    ["statuses", "status"],
    ["boxes", "box"],
    ["branches", "branch"],
    ["pushes", "push"],
    ["notes", "note"],
    ["cases", "case"],
    ["caches", "cache"],
    ["causes", "cause"],
    ["houses", "house"],
    ["cookies", "cookie"],
  ];
  for (const [plural, one] of pairs) assert.deepEqual(terms(plural), terms(one), `${plural} meets ${one}`);
});

// A question's framing words never decide whether a record answers it
test("query terms drop question framing and keep each subject word once", () => {
  assert.deepEqual(queryTerms("which CI provider do we use"), ["ci", "provider"]);
  // Question words are dropped in the form terms() folds them to, so "does" is not left behind as "doe"
  assert.deepEqual(queryTerms("what does sanitize do"), ["sanitize"]);
  assert.deepEqual(queryTerms("DB サーバーを使わない理由"), ["db", "サーバー", "使"]);
});

// Segmenter splits `docs.ts` and `OT-123`. Questions with ids only match on the whole token.
test("identifiers also become whole terms", () => {
  const got = terms("server/src/db.ts の search_path と OT-123 と #27");
  for (const w of ["server/src/db.ts", "search_path", "ot-123", "#27"])
    assert.ok(got.includes(w), `${w} is missing: ${got.join(",")}`);
});

test("camelCase and snake_case identifiers also give their parts, and names such as SQLite stay whole", () => {
  const got = terms(
    "connectReader と __MAX_COVER_UPLOAD_BYTES と XMLHttpRequest と getUsers と SQLiteVersion",
  );
  for (const w of [
    "connectreader",
    "connect",
    "reader",
    "upload",
    "byte",
    "xmlhttp",
    "request",
    "user",
    "sqlite",
    "version",
  ])
    assert.ok(got.includes(w), `${w} is missing: ${got.join(",")}`);
  assert.ok(!got.includes("sq") && !got.includes("lite"), got.join(","));
  assert.deepEqual(terms("SQLite"), ["sqlite", "sqlite"]);
  // A one-letter part is not a term; an ASCII tail of a Unicode word is not a name; base64 mixes letters and digits inside a part
  assert.ok(!terms("iPhone").includes("i"));
  assert.ok(!terms("naïveReader").includes("ve"));
  assert.ok(!terms("αnameReader").includes("name") && !terms("q\u0301nameReader").includes("name"));
  // Japanese text right after a name ends it
  for (const w of ["connect", "reader", "cover", "upload"])
    assert.ok(terms("connectReaderを使う。MAX_COVER_UPLOAD_BYTESは上限").includes(w), w);
  assert.deepEqual(terms("aGVsbG8gd29ybGQgaGVsbG8"), ["agvsbg8gd29ybgqgagvsbg8", "agvsbg8gd29ybgqgagvsbg8"]);
  // A question names an identifier once, whole
  assert.deepEqual(queryTerms("connectReader"), ["connectreader"]);
});

test("a 1 MiB run of letters is split in linear time (sources hold file excerpts that size)", () => {
  for (const s of ["a".repeat(1 << 20), "aB".repeat(1 << 19), `x${"_a".repeat(1 << 19)}`]) {
    const t0 = performance.now();
    terms(s);
    assert.ok(performance.now() - t0 < 1000, `took ${Math.round(performance.now() - t0)} ms`);
  }
});

test("normalizes full-width and uppercase", () => {
  assert.deepEqual(terms("ＡＢＣ"), terms("abc"));
});

// Unquoted, AND, NEAR, :, and - are read as FTS5 operators, and user text changes the query syntax.
test("FTS5 queries quote each term and double inner quotes", () => {
  assert.equal(ftsQuery("sql:live"), '"sql:live" OR "sql" OR "live"');
  for (const q of ['AND NEAR NOT x" -y *z', 'say "hi"', "col:1 (a) {b}"])
    for (const w of ftsQuery(q)?.split(" OR ") ?? []) assert.match(w, /^"(?:[^"]|"")+"$/, `${q}: ${w}`);
});

test("a question without terms is not searched", () => {
  assert.equal(ftsQuery("のはを"), null);
  assert.equal(ftsQuery("   "), null);
});

// Resending in capture relies on the same conversation or message mapping to the same row.
test("deterministic UUIDs are equal for equal parts and have the version 8 form", () => {
  const a = uuidFrom("1", "claude-code", "session");
  assert.equal(a, uuidFrom("1", "claude-code", "session"));
  assert.notEqual(a, uuidFrom("1", "claude-code", "session2"));
  // Without a separator, ("ab","c") and ("a","bc") would be equal.
  assert.notEqual(uuidFrom("ab", "c"), uuidFrom("a", "bc"));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("cuts by bytes without splitting a character", () => {
  const s = "あいう🙂えお";
  assert.equal(head(s, 4), "あ");
  assert.ok(bytes(head(s, 13)) <= 13);
  assert.equal(tail(s, 6), "えお");
  assert.equal(head("abc", 10), "abc");
});

test("drops NUL (SQLite length and substr stop at NUL)", () => {
  assert.equal(clean(`a${String.fromCharCode(0)}b`), "ab");
});

test("the error reason includes the reasons of inner errors (AggregateError errors and cause)", () => {
  // pg returns an AggregateError with an empty message when connections to every address are refused.
  const refused = new AggregateError([
    new Error("connect ECONNREFUSED ::1:1"),
    new Error("connect ECONNREFUSED 127.0.0.1:1"),
  ]);
  assert.equal(reason(refused), "connect ECONNREFUSED ::1:1 / connect ECONNREFUSED 127.0.0.1:1");
  // fetch keeps the real reason only in cause.
  const fetchFailed = new Error("fetch failed", {
    cause: new Error("getaddrinfo ENOTFOUND api.example.com"),
  });
  assert.equal(reason(fetchFailed), "fetch failed (getaddrinfo ENOTFOUND api.example.com)");
  assert.equal(reason(new Error("キーが無い")), "キーが無い");
  assert.equal(reason(new Error("")), "unknown failure");
  // With an empty message, use the error name and join only the inner errors that have reasons.
  const timeout = new Error("");
  timeout.name = "TimeoutError";
  assert.equal(reason(timeout), "TimeoutError");
  assert.equal(reason(new AggregateError([new Error(""), new Error("b")])), "b");
  assert.equal(reason(new AggregateError([], "", { cause: new Error("c") })), "c");
  assert.equal(reason(new AggregateError([])), "unknown failure");
  assert.equal(reason(Object.create(null)), "unknown failure");
  // Stops even for an error that is its own cause.
  const loop = new Error("a");
  loop.cause = loop;
  assert.equal(reason(loop), "a (a (a (a)))");
  assert.equal(reason("文字列"), "文字列");
});

test("a listed katakana word is one word of a question, alone or inside a run, and is asked for by its fragments", () => {
  assert.deepEqual(questionWords("未登録 リポジトリ 知らせ"), ["未登録", "リポジトリ", "知"]);
  assert.deepEqual(questionWords("データベースマイグレーション"), ["データベース", "マイグレーション"]);
  assert.deepEqual(questionWords("リポジトリのリポジトリ"), ["リポジトリ"]);
  assert.deepEqual(questionWords("リポジトリ connectReader の理由"), ["リポジトリ", "connectreader"]);
  for (const t of terms("マイグレーション"))
    assert.ok(ftsQuery("スレッドマイグレーション")?.includes(`"${t}"`), `the index is asked for ${t}`);
  // A word that is not listed, and a question without katakana, count as the index's terms
  for (const q of ["サブエージェント", "見直す条件 reconsider_when", "which CI provider do we use"])
    assert.deepEqual(questionWords(q), queryTerms(q));
});

test("a text holds a listed katakana word only when it has the word, not its fragments apart", () => {
  const holds = (text: string, word: string) => heldWords(text).has(word);
  assert.ok(holds("アクセストークンはログに出さない。", "トークン"));
  assert.ok(holds("ﾘﾎﾟｼﾞﾄﾘ", "リポジトリ"), "half-width kana is the same word");
  assert.ok(!holds("エンドは固定で、ポイントは変わる。", "エンドポイント"));
  assert.ok(holds("サブエージェントを起動する。", "エージェント"), "the terms stay beside the words");
  for (const text of ["セッションの期限", "connectReader を使う", ""])
    assert.deepEqual(heldWords(text), new Set(terms(text)));
});

test("a listed katakana word is not cut out of a longer word that only holds its letters", () => {
  for (const [question, words] of [
    ["メンテナンスモード", ["メンテナンス", "モード"]],
    ["プリンター", ["プリンター"]],
    ["マルチプレクサ", ["マルチプレクサ"]],
    ["フィードバックログ", ["フィードバック", "ログ"]],
    ["ネットワークフロー", ["ネットワーク", "フロー"]],
    ["サーバーレスポンス", ["サーバー", "レスポンス"]],
    ["ログオフセット", ["ログ", "オフセット"]],
    ["パス・キー", ["パス", "キー"]],
  ] as const)
    assert.deepEqual(questionWords(question), [...words], question);
  for (const [text, word, holds] of [
    ["プリンターを直す", "リンター", false],
    ["サーバーレスポンスを返す", "サーバーレス", false],
    ["ダウンロードマップを作る", "ロードマップ", false],
    ["ロール・バックアップ・監査", "ロールバック", false],
    ["フロント・エンドの上限", "フロントエンド", true],
    ["リポジトリパスの区切り", "リポジトリ", true],
  ] as const)
    assert.equal(heldWords(text).has(word), holds, `${text}: ${word}`);
});

test("a text holds every word of the same text asked as a question", () => {
  for (const w of katakana.words.flat())
    for (const text of [
      `${w}_id`,
      `get_${w}`,
      `${w}数上限`,
      `新${w}化`,
      `ログ${w}モード`,
      `${w}.ts の${w}`,
    ]) {
      const held = heldWords(text);
      for (const q of questionWords(text)) assert.ok(held.has(q), `${text} holds ${q}`);
    }
});

test("the spellings and close forms of a listed katakana word are one word, on both sides", () => {
  for (const [asked, held] of [
    ["レイテンシー", "レイテンシの上限"],
    ["リファクタリング", "リファクタは別の PR"],
    ["コンストラクター", "コンストラクタで開く"],
    ["エントリーポイント", "エントリポイントの名前"],
    ["シリアライザ", "シリアライズの形式"],
  ] as const)
    for (const [q, text] of [
      [asked, held],
      [held, asked],
    ] as const) {
      const [word] = questionWords(q);
      assert.ok(word && heldWords(text).has(word), `${q} meets ${text}`);
      assert.ok(
        terms(text).some((t) => ftsQuery(q)?.includes(`"${t}"`)),
        `the index is asked for ${text}`,
      );
    }
  assert.notDeepEqual(questionWords("シリアライズ"), questionWords("デシリアライズ"));
});

test("the katakana list holds each spelling once, as the splitter's input is folded", () => {
  const all = katakana.words.flat();
  assert.equal(new Set(all).size, all.length);
  for (const same of katakana.words)
    for (const w of same) {
      assert.match(w, /^[\p{Script=Katakana}ー]{3,}$/u);
      assert.equal(w, w.normalize("NFKC"));
      assert.deepEqual(questionWords(w), [same[0]], `${w} is found whole`);
    }
});

test("finding katakana words takes time in proportion to the text", () => {
  const at = (n: number) => {
    const s = "プラグイン".repeat(n);
    return Math.min(
      ...[1, 2, 3, 4, 5].map(() => {
        const t = performance.now();
        heldWords(s);
        return performance.now() - t;
      }),
    );
  };
  at(5_000);
  // 10 times the text: about 10 times the time, or 100 when it grows with the square. A busy machine blurs it well under 40
  const [small, large] = [at(5_000), at(50_000)];
  assert.ok(large < small * 40, `${small.toFixed(1)} ms, then ${large.toFixed(1)} ms for 10 times the text`);
});
