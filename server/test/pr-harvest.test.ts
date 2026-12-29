// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Harvesting a pull request whose text carries a section of copied records: nothing in the section backs a new record, whatever place
// of the record quotes it, and the same words outside it still do.
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { bindOwner } from "../src/admin.ts";
import { beginGlean, beginHarvest, checkText, saveText } from "../src/extract.ts";
import { type Get, readPull } from "../src/github.ts";
import { prNotes } from "../src/pr-notes.ts";
import { SECTION_BEGIN, SECTION_END } from "../src/pr-section.ts";
import { message, project, type TempDb, tempDb } from "./temp-db.ts";

const HANA = { login: "hana", id: 1, type: "User" };
/** A pull request with this body, and one comment when given, by the owner unless someone else is named */
const pull =
  (body: string, comment = "", user = HANA, author_association = "OWNER"): Get =>
  async (q) =>
    (
      {
        "pulls/3": {
          number: 3,
          title: "Notes",
          body,
          html_url: "u",
          created_at: "2026-03-01T00:00:00Z",
          user,
          author_association,
        },
        "issues/3/comments": comment
          ? [
              {
                id: 1,
                body: comment,
                html_url: "u",
                created_at: "2026-03-02T00:00:00Z",
                user,
                author_association,
              },
            ]
          : [],
        "pulls/3/reviews": [],
        "pulls/3/comments": [],
        "pulls/3/commits": [],
      } as Record<string, unknown>
    )[q.split("?")[0] ?? ""];

const WORDS = "キューは SQLite に置く。";
const section = (eol = "\n") => [SECTION_BEGIN, "1. decision do", `   text: ${WORDS}`, SECTION_END].join(eol);
const sourceOf = (db: TempDb, kind: string) =>
  Number((db.owner.prepare("select id from source where kind = ?").get(kind) as { id: number }).id);
const count = (db: TempDb) => Number(db.owner.prepare("select count(*) as n from unit").get()?.n);
const spanOf = (db: TempDb, table: "unit_evidence" | "unit_adoption") =>
  db.owner.prepare(`select span_start as a, span_end as b from ${table}`).get() as { a: number; b: number };

const aliases = ["queue", "sqlite", "storage", "キュー", "保存", "置き場", "harvest", "収穫"];
const deadEnd = (s: number, quote = WORDS) => ({
  key: "tried",
  kind: "dead_end",
  text: "A queue elsewhere did not work",
  evidence: [{ source: `s${s}`, quote, role: "states" }],
  aliases,
});
const decision = (s: number, over: object = {}) => ({
  key: "queue",
  kind: "decision",
  stance: "do",
  text: "Keep the queue in SQLite",
  evidence: [{ source: `s${s}`, quote: WORDS, role: "states" }],
  adoption: [{ source: `s${s}`, quote: WORDS }],
  aliases,
  ...over,
});

async function withPull(
  body: string,
  comment: string,
  run: (db: TempDb, p: number, id: string) => Promise<void>,
) {
  const db = tempDb();
  try {
    const p = project(db);
    bindOwner({ id: 1, login: "hana" }, db.file);
    const { run: id } = await beginHarvest(db.ingest, p, 3, pull(body, comment));
    await run(db, p, id);
  } finally {
    await db.done();
  }
}

/** Both check and save refuse the record, and nothing is written */
async function refusedBoth(db: TempDb, p: number, id: string, unit: object, why: RegExp) {
  const record = { units: [unit] };
  const checked = await checkText(db.ingest, id, p, null, record);
  assert.equal(checked.ok, false, checked.text);
  assert.match(checked.text, why);
  await assert.rejects(saveText(db.ingest, id, p, null, record), why);
  assert.equal(count(db), 0);
}

const COPIED = /only in a "Sphica records" section/;

for (const [name, body] of [
  ["fenced", `What changed.\n\`\`\`text\n${section()}\n\`\`\`\n`],
  ["with CR alone", `What changed.\r${section("\r")}\rDone.`],
  ["with CRLF", `What changed.\r\n${section("\r\n")}\r\nDone.`],
  ["in a quote reply", `> What changed.\n${section().replaceAll(/^/gm, "> ")}\n\nAgreed.`],
  ["indented", `What changed.\n${section().replaceAll(/^/gm, "    ")}`],
] as const)
  test(`harvest: a quote only in a copied section backs no record (${name})`, () =>
    withPull(body, "", async (db, p, id) => {
      const s = sourceOf(db, "pr_body");
      await refusedBoth(db, p, id, deadEnd(s), COPIED);
      await refusedBoth(db, p, id, decision(s), COPIED);
    }));

test("harvest: an adoption, an option, and a reconsider quote from a copied section are refused too", () =>
  withPull(`Go with it.\n${section()}`, "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    const own = [{ source: `s${s}`, quote: "Go with it.", role: "states" }];
    await refusedBoth(db, p, id, decision(s, { evidence: own }), /adoption: the quote in s\d+ is only in/);
    const option = { text: "Files", outcome: "rejected", why: "slow" };
    const copied = [{ source: `s${s}`, quote: WORDS }];
    await refusedBoth(
      db,
      p,
      id,
      decision(s, { evidence: own, adoption: [], options: [{ ...option, evidence: copied }] }),
      COPIED,
    );
    await refusedBoth(
      db,
      p,
      id,
      decision(s, {
        evidence: own,
        adoption: [],
        options: [
          {
            ...option,
            evidence: [{ source: `s${s}`, quote: "Go with it." }],
            reconsider_when: "it grows",
            reconsider_quote: { source: `s${s}`, quote: WORDS },
          },
        ],
      }),
      /reconsider_quote: the quote in s\d+ is only in/,
    );
  }));

test("harvest: the same words outside the section are quoted, at their own place", () => {
  const body = `前置き。\n${section()}\n${WORDS}`;
  return withPull(body, "", async (db, p, id) => {
    const record = { units: [decision(sourceOf(db, "pr_body"))] };
    assert.match(await saveText(db.ingest, id, p, null, record), /harvest:3\/queue active/);
    const start = Buffer.byteLength(body.slice(0, body.lastIndexOf(WORDS)), "utf8");
    const at = { a: start, b: start + Buffer.byteLength(WORDS, "utf8") };
    assert.deepEqual({ ...spanOf(db, "unit_evidence") }, at);
    assert.deepEqual({ ...spanOf(db, "unit_adoption") }, at);
  });
});

test("harvest: a section in one text leaves another text's words alone", () =>
  withPull(section(), WORDS, async (db, p, id) => {
    await refusedBoth(db, p, id, deadEnd(sourceOf(db, "pr_body")), COPIED);
    assert.match(
      await saveText(db.ingest, id, p, null, { units: [deadEnd(sourceOf(db, "pr_comment"))] }),
      /tried active/,
    );
  }));

// Too long a body keeps only its two ends: the begin line is lost here, so where the section stood cannot be told
test("harvest: a cut body that kept one marker backs nothing", () => {
  const long = Array.from({ length: 200 }, (_, i) => `   ${i}. ${WORDS.repeat(3)}`).join("\n");
  const body = `${"あ".repeat(45_000)}\n${SECTION_BEGIN}\n${long}\n${SECTION_END}\nAfter it.`;
  return withPull(body, "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    const kept = db.owner.prepare("select text, truncated from source where id = ?").get(s) as {
      text: string;
      truncated: number;
    };
    assert.equal(kept.truncated, 1);
    assert.ok(!kept.text.includes(SECTION_BEGIN) && kept.text.includes(SECTION_END));
    // Words after the section, words of it that were kept, and words that were cut: none can be told apart
    for (const quote of ["After it.", WORDS, "words no longer there"])
      await refusedBoth(db, p, id, deadEnd(s, quote), /s\d+: cut or masked, it lost one end/);
  });
});

// Whoever wrote the pull request, a record is not saved on words copied from one, not even as a candidate
test("harvest: someone who cannot adopt gets the same refusal for a copied adoption", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    const { run: id } = await beginHarvest(
      db.ingest,
      p,
      3,
      pull(`Outside.\n${section()}`, "", { login: "guest", id: 9, type: "User" }, "NONE"),
    );
    const s = sourceOf(db, "pr_body");
    const own = [{ source: `s${s}`, quote: "Outside.", role: "states" }];
    await refusedBoth(db, p, id, decision(s, { evidence: own }), COPIED);
  } finally {
    await db.done();
  }
});

test("harvest: a lone marker in a whole body is only a line someone wrote", () =>
  withPull(`${SECTION_BEGIN}\n${WORDS}`, "", async (db, p, id) => {
    const record = { units: [deadEnd(sourceOf(db, "pr_body"))] };
    assert.match(await saveText(db.ingest, id, p, null, record), /tried active/);
  }));

// Harvest may have quoted a later occurrence, so the first one in the text is not always the one a retraction means
test("glean: a retraction by quote finds the evidence harvest took from outside the section", () => {
  const body = `${section()}\n${WORDS}\nIt also failed on Windows.`;
  return withPull(body, "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    const unit = deadEnd(s);
    unit.evidence.push({ source: `s${s}`, quote: "It also failed on Windows.", role: "states" });
    await saveText(db.ingest, id, p, null, { units: [unit] });
    const o = message(db, p, { id: "g1", text: "その根拠は取り消す。", session: "g1" });
    const g = await beginGlean(db.ingest, p, "g1");
    const revision = Number(db.owner.prepare("select revision from unit").get()?.revision);
    const said = { reason_source: `s${o}`, reason_quote: "その根拠は取り消す。" };
    const ops = [
      { op: "retract_evidence", unit: "harvest:3/tried", revision, source: `s${s}`, quote: WORDS, ...said },
    ];
    assert.match(await saveText(db.ingest, g, p, null, { ops }), /evidence/);
    const live = db.owner
      .prepare("select span_start as a from unit_evidence where retracted_at is null")
      .all() as { a: number }[];
    assert.deepEqual(
      live.map((l) => l.a),
      [Buffer.byteLength(body.slice(0, body.indexOf("It also")), "utf8")],
    );
  });
});

// Two places of one source with the same words, both cited: taking back the wrong one would leave the record standing on the other
test("glean: a retraction whose words stand at two cited places is refused", () =>
  withPull(`${section()}\n${WORDS}`, "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    await saveText(db.ingest, id, p, null, { units: [deadEnd(s)] });
    const o = message(db, p, { id: "g1", text: "Take it back.", session: "g1" });
    const step = async (op: object) => {
      const g = await beginGlean(db.ingest, p, "g1");
      const revision = Number(db.owner.prepare("select revision from unit").get()?.revision);
      const ops = [{ unit: "harvest:3/tried", revision, source: `s${s}`, quote: WORDS, ...op }];
      return saveText(db.ingest, g, p, null, { ops });
    };
    // Glean may cite the section itself, whose words come first
    await step({ op: "add_evidence", role: "states" });
    await assert.rejects(
      step({ op: "retract_evidence", reason_source: `s${o}`, reason_quote: "Take it back." }),
      /2 pieces of evidence quote those words at different places/,
    );
    assert.equal(
      db.owner.prepare("select count(*) as n from unit_evidence where retracted_at is null").get()?.n,
      2,
    );
  }));

// The whole way round: what pr_notes drafts, pasted as it is or without its fence, comes back as no new record
test("harvest: a pull request carrying the draft of a saved record adds nothing from it", () =>
  withPull(WORDS, "", async (db, p, id) => {
    await saveText(db.ingest, id, p, null, { units: [decision(sourceOf(db, "pr_body"))] });
    const made = await prNotes(db.reader, p, ["harvest:3/queue"]);
    assert.ok("text" in made, JSON.stringify(made));
    const draft = /^(`{3,})text\n[\s\S]*?^\1$/m.exec(made.text)?.[0] ?? "";
    const line = /text: (.*)/.exec(draft)?.[1] ?? "";
    assert.ok(line.length > 5, draft);
    // The whole reply too, notes and all
    for (const [n, body] of [
      [2, made.text],
      [0, `Work.\n\n${draft}\n`],
      [1, `Work.\n\n${draft.split("\n").slice(1, -1).join("\n")}\n`],
    ] as const) {
      const again = await beginHarvest(db.ingest, p, 3, pull(body));
      const s = Number(db.owner.prepare("select max(id) as id from source where kind = 'pr_body'").get()?.id);
      for (const unit of [
        deadEnd(s, line),
        decision(s, {
          key: `again-${n}`,
          evidence: [{ source: `s${s}`, quote: line, role: "states" }],
          adoption: [],
        }),
      ]) {
        const checked = await checkText(db.ingest, again.run, p, null, { units: [unit] });
        assert.equal(checked.ok, false);
        assert.match(checked.text, COPIED);
      }
      assert.equal(count(db), 1);
    }
  }));

// The notes beside the draft name the issues in it; pasted along, they must not read as closing them
test("harvest: a reply of pr_notes pasted whole links the pull request to no issue it names", () =>
  withPull(WORDS, "", async (db, p, id) => {
    await saveText(db.ingest, id, p, null, {
      units: [decision(sourceOf(db, "pr_body"), { text: "This fixes #12" })],
    });
    const made = await prNotes(db.reader, p, ["harvest:3/queue"]);
    assert.ok("text" in made && made.text.includes("these issues: #12"), JSON.stringify(made));
    assert.deepEqual((await readPull(pull(made.text), 3)).closes, []);
  }));

// Masking reads an empty value on to the next line, which would be the section's last
test("pr_notes refuses a record whose text would take the end of the section with it when harvest masks it", () =>
  withPull(WORDS, "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    await saveText(db.ingest, id, p, null, {
      units: [decision(s, { text: "Run with an empty value like KEY=" })],
    });
    const made = await prNotes(db.reader, p, ["harvest:3/queue"]);
    assert.match("error" in made ? made.error : "", /looks like a secret, or a name such as KEY=/);
  }));

// Masking runs over the whole body, so words outside the draft can take one of its lines with them
test("harvest: a masked body that lost one end of the section backs no record at all", () => {
  const key = (end: string) => `-----${end} PRIVATE KEY-----`;
  return withPull(
    `The header is ${key("BEGIN")}.\n${section().replace("1. ", `1. ${key("END")} `)}`,
    "",
    (db, p, id) => refusedBoth(db, p, id, deadEnd(sourceOf(db, "pr_body")), /cut or masked, it lost one end/),
  );
});

test("harvest: lines copied from a CRLF section as they were shown are refused, and those outside it are not", () =>
  withPull(`Mine\r\nhere.\r\n${section("\r\n")}`, "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    await refusedBoth(db, p, id, deadEnd(s, `1. decision do\n   text: ${WORDS}`), COPIED);
    const checked = await checkText(db.ingest, id, p, null, { units: [deadEnd(s, "Mine\nhere.")] });
    assert.doesNotMatch(checked.text, COPIED);
  }));

// The section can say an AI decided; its words in the owner's pull request are still not the owner deciding
test("glean: a copied section is evidence, never the owner's own words", () =>
  withPull(`${section()}\nI choose this.`, "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    await saveText(db.ingest, id, p, null, {
      units: [
        decision(s, {
          evidence: [{ source: `s${s}`, quote: "I choose this.", role: "states" }],
          adoption: [],
        }),
      ],
    });
    const state = () => db.owner.prepare("select lifecycle, revision from unit order by id limit 1").get();
    message(db, p, { id: "g1", text: "Go on.", session: "g1" });
    const step = async (record: object) =>
      checkText(db.ingest, await beginGlean(db.ingest, p, "g1"), p, null, record);
    const adopt = (quote: string) => ({
      ops: [
        { op: "adopt", unit: "harvest:3/queue", revision: Number(state()?.revision), source: `s${s}`, quote },
      ],
    });
    const refusedAdopt = await step(adopt(WORDS));
    assert.equal(refusedAdopt.ok, false);
    assert.match(refusedAdopt.text, COPIED);
    // A new record too, by its adoption and by what it would replace
    const own = decision(s, { key: "new" });
    assert.match((await step({ units: [own] })).text, COPIED);
    const over = await step({ units: [{ ...own, adoption: [], supersedes: "harvest:3/queue" }] });
    assert.match(over.text, /need the owner's or a maintainer's words/);
    const cites = await step({ units: [{ ...own, adoption: [] }] });
    assert.equal(cites.ok, true, cites.text);
    const said = await step(adopt("I choose this."));
    assert.equal(said.ok, true, said.text);
  }));

test("glean: a masked body that lost one end of the section is no one's own words, and says why", () => {
  const key = (end: string) => `-----${end} PRIVATE KEY-----`;
  const body = `I choose\r\nthis.\r\nThe header is ${key("BEGIN")}.\r\n${section("\r\n").replace("1. ", `1. ${key("END")} `)}`;
  return withPull(body, "", async (db, p) => {
    const s = sourceOf(db, "pr_body");
    message(db, p, { id: "g1", text: "Go on.", session: "g1" });
    const g = await beginGlean(db.ingest, p, "g1");
    // As the text is shown, with LF
    const quote = "I choose\nthis.";
    const unit = decision(s, {
      evidence: [{ source: `s${s}`, quote: "I choose", role: "states" }],
      adoption: [{ source: `s${s}`, quote }],
    });
    const checked = await checkText(db.ingest, g, p, null, { units: [unit] });
    assert.equal(checked.ok, false);
    assert.match(checked.text, /adoption: s\d+: cut or masked, it lost one end/);
  });
});

test("a section whose end a NUL hides backs no record, and is no one's own words", () =>
  withPull(section().replace(WORDS, `${WORDS}\u0000`), "", async (db, p, id) => {
    const s = sourceOf(db, "pr_body");
    await refusedBoth(db, p, id, deadEnd(s), /it lost one end of a "Sphica records" section/);
    // Saved from other words, then adopted with the copied ones
    const said = message(db, p, { id: "g1", text: "Look at the queue.", session: "g1" });
    const g = await beginGlean(db.ingest, p, "g1");
    const evidence = [{ source: `s${said}`, quote: "Look at the queue.", role: "states" }];
    await saveText(db.ingest, g, p, null, { units: [decision(said, { evidence, adoption: [] })] });
    const { key, revision } = db.owner.prepare("select key, revision from unit").get() as {
      key: string;
      revision: number;
    };
    const next = await beginGlean(db.ingest, p, "g1");
    const op = { op: "adopt", unit: key, revision, source: `s${s}`, quote: WORDS };
    const adopted = await checkText(db.ingest, next, p, null, { ops: [op] });
    assert.equal(adopted.ok, false);
    assert.match(adopted.text, /it lost one end of a "Sphica records" section/);
  }));
