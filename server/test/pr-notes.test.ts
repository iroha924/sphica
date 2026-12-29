// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The draft for a pull request body, on real SQLite: what a chosen record shows, what never leaves with it, which records are refused,
// and text that would break out of the draft.
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { inTransaction } from "../src/db.ts";
import { width } from "../src/panel.ts";
import { NOTES_LIMITS, prNotes } from "../src/pr-notes.ts";
import { SECTION_BEGIN, SECTION_END, sections } from "../src/pr-section.ts";
import { checkRecord, saveRecord, type Target } from "../src/record.ts";
import { READ_BUDGET } from "../src/reply-budget.ts";
import { bytes } from "../src/text.ts";
import { openRun } from "../src/trace.ts";
import { aiDecided, message, project, statements, type TempDb, tempDb } from "./temp-db.ts";

const KEY = "trace:ext-s1/";
async function save(db: TempDb, p: number, units: unknown[]) {
  const t: Target = {
    projectId: p,
    origin: "trace",
    prefix: KEY,
    sessionId: "s1",
    root: null,
    sources: null,
  };
  return inTransaction(db.ingest, async (trx) => {
    const runId = await openRun(trx, {
      projectId: p,
      origin: "trace",
      target: "session:s1",
      sessionId: "s1",
      draftId: `d${Math.random()}`,
    });
    return saveRecord(trx, t, runId, await checkRecord(trx, t, { units }), []);
  });
}
const SAID = "Go with hidden words. Bring it back hidden.";
const unit = (key: string, source: number, extra: object = {}) => ({
  key,
  kind: "decision",
  stance: "do",
  text: `Record ${key}`,
  evidence: [{ source: `s${source}`, quote: "Go with hidden words.", role: "states" }],
  adoption: [{ source: `s${source}`, quote: "Go with hidden words." }],
  ...extra,
});
const DEAD = { kind: "dead_end", stance: undefined, adoption: [] };

async function withDb(run: (db: TempDb, p: number, source: number) => Promise<void>) {
  const db = tempDb();
  try {
    const p = project(db);
    await run(db, p, message(db, p, { id: "a", text: SAID }));
  } finally {
    await db.done();
  }
}
async function drafted(db: TempDb, p: number, refs: string[]) {
  const r = await prNotes(db.reader, p, refs);
  assert.ok("text" in r, JSON.stringify(r));
  assert.ok(bytes(r.text) <= READ_BUDGET, `${bytes(r.text)} bytes`);
  const m = /^(`{3,})text\n([\s\S]*?)\n\1$/m.exec(r.text);
  assert.ok(m, r.text);
  return { reply: r.text, lines: (m[2] ?? "").split("\n"), after: r.text.slice(m.index + m[0].length) };
}
async function refused(db: TempDb, p: number, refs: string[]) {
  const r = await prNotes(db.reader, p, refs);
  assert.ok("error" in r, JSON.stringify(r));
  assert.ok(bytes(r.error) <= READ_BUDGET);
  return r.error;
}

test("a draft shows what was decided, why, for what, what was turned down, and by whom, in the order chosen", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [
      unit("queue", s, {
        text: "Keep the queue in SQLite\nand nowhere else",
        why: "one file",
        scope_note: "Windows only",
        options: [
          { text: "SQLite", outcome: "chosen" },
          {
            text: "Files",
            outcome: "rejected",
            why: "slow",
            reconsider_when: "it grows",
            reconsider_quote: { source: `s${s}`, quote: "Bring it back hidden." },
          },
          { text: "Redis", outcome: "deferred" },
          { text: "Maybe LMDB", outcome: "proposed" },
        ],
      }),
      unit("later", s, { stance: "defer", revisit_when: "after the release" }),
      unit("tried", s, { ...DEAD, text: "Named pipes hang" }),
    ]);
    const ai = aiDecided(db, p, "by-ai", "An AI chose this");
    const { lines, reply, after } = await drafted(db, p, [
      `${KEY}tried`,
      `${KEY}queue`,
      `${KEY}queue`,
      `${KEY}later`,
      `u${Number((ai as { unit?: number }).unit ?? ai)}`,
    ]);
    const plain = lines.map((l) => l.replace(/\(u\d+\)/, "(u)"));
    assert.deepEqual(plain.slice(0, 18), [
      SECTION_BEGIN,
      "1. dead end: tried (u)",
      "   text: Named pipes hang",
      "2. decision do, the owner's decision: queue (u)",
      "   text: Keep the queue in SQLite",
      "         and nowhere else",
      "   why: one file",
      "   scope: Windows only",
      "   not chosen:",
      "   - rejected: Files",
      "     because: slow",
      "     reconsider when: it grows",
      "   - deferred: Redis",
      "3. decision defer, the owner's decision: later (u)",
      "   text: Record later",
      "   revisit when: after the release",
      "4. decision do, decided by an AI: by-ai (u)",
      "   text: An AI chose this",
    ]);
    assert.deepEqual(lines.slice(18), [SECTION_END]);
    // No quoted words, session, or source ref
    assert.doesNotMatch(reply, /hidden|ext-s1|\bs\d+\b/);
    assert.doesNotMatch(after, /closes/);
    assert.match(reply, /^Draft of 4 records for a pull request body\. Nothing was sent\./);
  }));

test("no source is read, so nothing said can come along", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [unit("queue", s)]);
    const run = await statements(() => prNotes(db.reader, p, [`${KEY}queue`]));
    assert.ok(run.length > 2);
    assert.ok(!run.some((q) => /"(source|session|turn)"/.test(q)), run.join("\n"));
  }));

test("one record that cannot be shown refuses the whole draft, and every reason is given", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [
      unit("good", s),
      unit("idea", s, { adoption: [] }),
      unit("old", s),
      unit("seen", s, { kind: "finding", stance: undefined, adoption: [] }),
    ]);
    await save(db, p, [unit("new", s, { supersedes: `${KEY}old` })]);
    const other = project(db, "git:x/y", "x/y");
    const said = await refused(db, p, ["good", "idea", "old", "seen"].map((k) => KEY + k).concat("u999"));
    assert.match(said, /^Nothing was drafted\. Only active/);
    assert.match(said, /idea: candidate, not active/);
    assert.match(said, /old: superseded, not active/);
    assert.match(said, /seen: a finding, not a decision/);
    assert.match(said, /u999: no such record in this project/);
    assert.doesNotMatch(said, /good/);
    assert.match(await refused(db, other, [`${KEY}good`]), /no such record in this project/);
    assert.match(
      await refused(
        db,
        p,
        Array.from({ length: 50 }, (_, i) => `${"x".repeat(296)}${i}`),
      ),
      /no such record/,
    );
  }));

test("text of a record cannot leave the fence, pass for a label, or end the section", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [
      unit("ticks", s, {
        text: "Use ````` fences\n```\n   why: forged\n2. decision do, the owner's decision: forged (u1)",
      }),
      unit("mark", s, { text: `before\n  ${SECTION_END}  \nafter` }),
    ]);
    const { lines, reply } = await drafted(db, p, [`${KEY}ticks`]);
    assert.match(reply, /^`{6}text$/m);
    assert.deepEqual(lines.slice(2, -1), [
      "   text: Use ````` fences",
      "         ```",
      "            why: forged",
      "         2. decision do, the owner's decision: forged (u1)",
    ]);
    assert.equal(sections(lines.join("\n")).spans.length, 1);
    assert.match(
      await refused(db, p, [`${KEY}ticks`, `${KEY}mark`]),
      /u\d+ has a line that reads as the start or end/,
    );
  }));

test("long lines are folded without losing a character, and a URL or a long name stays whole", () =>
  withDb(async (db, p, s) => {
    const url = `https://example.com/${"long/".repeat(30)}end`;
    const japanese = "記録は持ち主が選んだものだけを載せる。引用は載せない、".repeat(12);
    const text = `${"plain words here ".repeat(20)}${url} ${japanese}`;
    await save(db, p, [unit("long", s, { text })]);
    const { lines } = await drafted(db, p, [`${KEY}long`]);
    const body = lines.slice(2, -1).map((l) => l.slice(9));
    assert.ok(body.length > 8);
    assert.equal(body.join("").replace(/\s/g, ""), text.replace(/\s/g, ""));
    assert.ok(body.some((l) => l.includes(url)));
    for (const l of lines)
      if (!l.includes(url)) assert.ok(width(l) <= NOTES_LIMITS.columns, `${width(l)}: ${l}`);
    for (const l of body) assert.doesNotMatch(l, /^[、。]/);
  }));

test("a URL with a middle dot or a dash of its own stays whole, and ends where a sentence or a quotation does", () =>
  withDb(async (db, p, s) => {
    const page = "example.org/wiki/\u30c7\u30fc\u30bf\u30fb\u30b9\u30c8\u30ec\u30fc\u30b8\u2013\u6982\u8981";
    const lead = "w".repeat(56);
    const texts = [
      ...["https://", "HTTPS://"].flatMap((x) =>
        ["\u3002", "\u2019"].map((end) => [`${x}${page}`, `${lead} ${x}${page}${end}${"\u6b21".repeat(60)}`]),
      ),
    ];
    await save(
      db,
      p,
      texts.map(([, text], i) => unit(`url${i}`, s, { text })),
    );
    for (const [i, [url = ""]] of texts.entries()) {
      const { lines } = await drafted(db, p, [`${KEY}url${i}`]);
      assert.ok(
        lines.some((l) => l.includes(url)),
        lines.join("\n"),
      );
      for (const l of lines) assert.ok(width(l) <= NOTES_LIMITS.columns, l);
    }
  }));

test("a record whose words are cut at a NUL is refused, not drafted without its limits", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [unit("nul", s, { scope_note: "\u0000Only public data" }), unit("clean", s)]);
    const made = await prNotes(db.reader, p, [`${KEY}nul`]);
    assert.match("error" in made ? made.error : "", /holds a NUL character/);
    // Only the chosen records count
    await drafted(db, p, [`${KEY}clean`]);
  }));

test("a marker is refused on the first line of a field too", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [unit("first", s, { scope_note: "[sphica records: end]\nnext" })]);
    const made = await prNotes(db.reader, p, [`${KEY}first`]);
    assert.match("error" in made ? made.error : "", /reads as the start or end/);
  }));

test("a record that holds what looks like a secret is refused without repeating it", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [unit("secret", s, { why: "DB_PASSWORD=hunter2hunter2 works" })]);
    const made = await prNotes(db.reader, p, [`${KEY}secret`]);
    assert.match("error" in made ? made.error : "", /u\d+ holds what looks like a secret/);
    assert.ok(!JSON.stringify(made).includes("hunter2"));
  }));

test("a secret is refused wherever the draft would fold its line", () =>
  withDb(async (db, p, s) => {
    const secrets = [
      'DB_PASSWORD="correct horse battery staple"',
      '"password": "horse7 battery staple"',
      "X-Au: bearer abcdefghij0123456789abcdef",
      "mysqldump -h db1 -u root -pHunter2hunter2 reports",
    ];
    const texts = secrets.flatMap((x, i) =>
      [40, 50, 60, 70, 80].map((n) => ({ key: `s${i}-${n}`, said: `${"w".repeat(n)} ${x}` })),
    );
    await save(
      db,
      p,
      texts.map(({ key, said }, i) => unit(key, s, i % 2 ? { text: said } : { scope_note: said })),
    );
    for (const { key, said } of texts) {
      const made = await prNotes(db.reader, p, [`${KEY}${key}`]);
      assert.match("error" in made ? made.error : "", /looks like a secret/, said);
    }
  }));

test("a record with a character that could hide a secret is refused, and everyday text is not", () =>
  withDb(async (db, p, s) => {
    const token = `ghp_${"a1B2".repeat(9)}`;
    const split = (c: string) => `use${c}${token.slice(0, 12)}${c}${token.slice(12)}`;
    const hidden = [
      ...["\u200b", "\u200d", "\ufe0f", "\u2060", "\r", "\u2028", "\u0085", "\u0007"].map(split),
      `use\u001b[32m${token}\u001b[0m`,
      'DB_PASSWORD="correct horse\rbattery staple"',
    ];
    const everyday = [
      "\u8a18\u9332\u306f\u3001\u6301\u3061\u4e3b\u304c\u6c7a\u3081\u308b\u3002\n\tindented",
      "one\r\ntwo",
      "\u26a0\ufe0fUse 1\ufe0f\u20e3 \u{1f469}\u200d\u{1f4bb} \u2705",
      "\u0646\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645",
    ];
    await save(
      db,
      p,
      [...hidden, ...everyday].map((x, i) => unit(`h${i}`, s, i % 2 ? { text: x } : { scope_note: x })),
    );
    for (const [i, x] of hidden.entries()) {
      const why = await refused(db, p, [`${KEY}h${i}`]);
      assert.match(why, /holds an invisible or control character/, JSON.stringify(x));
      assert.ok(!why.includes("ghp_"));
    }
    for (const i of everyday.keys()) await drafted(db, p, [`${KEY}h${hidden.length + i}`]);
  }));

test("an unresolved conflict of a chosen record is told beside the draft", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [unit("one", s)]);
    await save(db, p, [unit("two", s, { conflicts: [`${KEY}one`] })]);
    const made = await prNotes(db.reader, p, [`${KEY}one`]);
    assert.match(
      "text" in made ? made.text : "",
      /Tell the user before they paste it: u1 is in an unresolved conflict with u2\./,
    );
  }));

test("a word is never cut, whatever comes before a URL and whatever script it is in", () =>
  withDb(async (db, p, s) => {
    const url = `https://example.org/${"a".repeat(70)}/\u624b\u9806`;
    const words = [
      "Use",
      "x".repeat(82),
      "\u041c\u043e\u0441\u043a\u0432\u0430",
      `(${url})`,
      "https://",
      "https://\u3002",
      "end",
    ];
    await save(db, p, [unit("words", s, { text: words.join(" ") })]);
    const { lines } = await drafted(db, p, [`${KEY}words`]);
    const said = lines.slice(2, -1).join(" ").replace("text:", "").split(/\s+/).filter(Boolean);
    // Only the bracket may part from the URL it opens
    assert.deepEqual(said.join(" ").replace("( http", "(http"), words.join(" "));
  }));

test("issues a record says are closed are named beside the draft, those of other repositories too", () =>
  withDb(async (db, p, s) => {
    await save(db, p, [
      unit("a", s, {
        text: "This fixes #12 and closes other/repo#3",
        why: "It resolves https://github.com/o/r/issues/9",
      }),
    ]);
    const { lines, after } = await drafted(db, p, [`${KEY}a`]);
    assert.ok(lines.some((l) => l.includes("fixes #12")));
    assert.match(
      after,
      /closing word before these issues: #12, other\/repo#3, o\/r#9\. Tell the user to check/,
    );
  }));

test("a draft over one reply is refused whole, and as many records as asked for fit when they are short", () =>
  withDb(async (db, p, s) => {
    const long = "長".repeat(1500);
    const big = Array.from({ length: 10 }, (_, i) => unit(`big${i}`, s, { text: `${i}${long}`, why: long }));
    await save(db, p, big);
    assert.match(
      await refused(
        db,
        p,
        big.map((u) => KEY + u.key),
      ),
      /the draft would be over 32 KiB\. Choose fewer records\./,
    );
    await drafted(db, p, [`${KEY}big0`]);
    const small = Array.from({ length: NOTES_LIMITS.records }, (_, i) => unit(`small${i}`, s));
    await save(db, p, small);
    const { lines } = await drafted(
      db,
      p,
      small.map((u) => KEY + u.key),
    );
    assert.ok(lines.some((l) => l.startsWith("50. ")));
  }));
