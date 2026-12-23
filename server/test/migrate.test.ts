// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Whether db/migrations/ moves an older database to the current revision without losing rows, ending with the same definitions as a
// fresh db/schema.sql. fixtures/schema-revN.sql is db/schema.sql as the last release at revision N shipped it.

import "./isolate-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { migrate as migrateFile } from "../src/admin.ts";
import { connectWriter, openWriter } from "../src/db-write.ts";
import { SCHEMA_REVISION } from "../src/db.ts";
import { beginGlean, beginTrace, saveText } from "../src/extract.ts";
import { sessionId } from "../src/knowledge.ts";
import { sha256 } from "../src/text.ts";

const root = path.join(import.meta.dirname, "..", "..");
const REV1 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev1.sql"), "utf8");
const REV2 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev2.sql"), "utf8");
const REV3 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev3.sql"), "utf8");
const REV4 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev4.sql"), "utf8");
const REV5 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev5.sql"), "utf8");
const REV6 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev6.sql"), "utf8");
const REV7 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev7.sql"), "utf8");
const REV8 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev8.sql"), "utf8");
const REV9 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev9.sql"), "utf8");
const REV10 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev10.sql"), "utf8");
const REV11 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev11.sql"), "utf8");
const REV12 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev12.sql"), "utf8");
const REV13 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev13.sql"), "utf8");
const REV14 = fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev14.sql"), "utf8");
const CURRENT = fs.readFileSync(path.join(root, "db", "schema.sql"), "utf8");
const now = new Date("2026-09-20T00:00:00Z").toISOString();

let dir: string;
let open: DatabaseSync[];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-migrate-"));
  open = [];
});
afterEach(() => {
  for (const raw of open) raw.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const files = new Map<DatabaseSync, string>();
const create = (name: string, schema: string): DatabaseSync => {
  const raw = connectWriter("owner", path.join(dir, name), true);
  open.push(raw);
  files.set(raw, path.join(dir, name));
  raw.exec("pragma journal_mode = wal");
  raw.exec(schema);
  return raw;
};

/** Migrates the way `sphica init` does, and returns what it printed. raw stays open, as a session's connection does during init. */
const migrate = (raw: DatabaseSync): string => {
  const said: string[] = [];
  const log = console.log;
  console.log = (t: string) => said.push(t);
  try {
    migrateFile(files.get(raw) ?? "");
  } finally {
    console.log = log;
  }
  return said.join("\n");
};

/**
 * Table, index, view, and trigger definitions by (type, name). A renamed table's stored SQL quotes its name, so quotes and spacing are dropped.
 * The planner's statistics tables are left out: a finished migration refreshes them, and a fresh database has none yet.
 */
const definitions = (raw: DatabaseSync) =>
  new Map(
    (
      raw
        .prepare(
          "select type, name, sql from sqlite_schema where sql is not null and name not like 'sqlite_stat%'",
        )
        .all() as {
        type: string;
        name: string;
        sql: string;
      }[]
    ).map((r) => [`${r.type} ${r.name}`, r.sql.replaceAll('"', "").replace(/\s+/g, " ").trim()]),
  );

const fill = (raw: DatabaseSync) => {
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  run("insert into project (key, name) values ('git:github.com/o/r', 'o/r')");
  run(
    "insert into session (id, project_id, host, external_id, started_at) values ('s1', 1, 'claude-code', 'e1', ?)",
    now,
  );
  const text = "Use SQLite. Decided.";
  run(
    "insert into source (project_id, kind, artifact, external_id, revision, session_id, author_kind, created_at, available_at, captured_at, text, original_bytes, content_hash, indexed) values (1, 'session_message', 'session:s1', 'm1', 1, 's1', 'owner', ?, ?, ?, ?, ?, ?, 1)",
    now,
    now,
    now,
    text,
    Buffer.byteLength(text),
    sha256(text),
  );
  run(
    "insert into extraction_run (project_id, origin, target, status, started_at) values (1, 'trace', 'session:s1', 'saved', ?)",
    now,
  );
  run(
    "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (1, 'trace:session:s1/k', 'decision', 'do', 'Use SQLite', 'supported', 1, ?, ?)",
    now,
    sha256("Use SQLite"),
  );
  run(
    "insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at) values (1, 1, 0, 10, 'states', 1, ?)",
    now,
  );
  run(
    "insert into unit_adoption (unit_id, route, source_id, span_start, span_end, run_id, added_at) values (1, 'owner_statement', 1, 12, 20, 1, ?)",
    now,
  );
  run(
    "insert into unit_option (unit_id, position, text, outcome, why) values (1, 1, 'Postgres', 'rejected', 'a server')",
  );
  run(
    "insert into unit_evidence (unit_id, option_id, source_id, span_start, span_end, role, run_id, added_at) values (1, 1, 1, 0, 10, 'rejects', 1, ?)",
    now,
  );
  run(
    "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (1, null, 'candidate', ?, 'extracted', 1)",
    now,
  );
  run(
    "insert into unit_state (unit_id, from_state, to_state, at, reason, source_id, run_id) values (1, 'candidate', 'active', ?, 'found', 1, 1)",
    now,
  );
};

const TABLES = [
  "project",
  "session",
  "source",
  "extraction_run",
  "unit",
  "unit_option",
  "unit_evidence",
  "unit_adoption",
  "unit_state",
];
// Rows a migration writes itself (its runs, and the states its judging writes) are left out: the rows compared are the owner's
const OWN: Record<string, string> = {
  extraction_run: "where origin <> 'migration'",
  unit_state:
    "where run_id is null or run_id not in (select id from extraction_run where origin = 'migration')",
};
const counts = (raw: DatabaseSync) =>
  TABLES.map((t) =>
    Number((raw.prepare(`select count(*) as n from ${t} ${OWN[t] ?? ""}`).get() as { n: number }).n),
  );

for (const [from, schema] of [
  [1, REV1],
  [2, REV2],
  [3, REV3],
  [4, REV4],
  [5, REV5],
  [6, REV6],
  [7, REV7],
  [8, REV8],
  [9, REV9],
  [10, REV10],
  [11, REV11],
  [12, REV12],
  [13, REV13],
  [14, REV14],
] as const)
  test(`a migrated revision ${from} database has the same definitions as a fresh current database`, () => {
    const old = create("old.db", schema);
    migrate(old);
    const fresh = create("fresh.db", CURRENT);
    assert.deepEqual(definitions(old), definitions(fresh));
    assert.equal(
      (old.prepare("pragma user_version").get() as { user_version: number }).user_version,
      SCHEMA_REVISION,
    );
    assert.deepEqual(
      old
        .prepare("pragma integrity_check")
        .all()
        .map((r) => ({ ...r })),
      [{ integrity_check: "ok" }],
    );
  });

test("migration keeps every row, the state history, and its ids, and the database keeps working", () => {
  const raw = create("old.db", REV1);
  fill(raw);
  const before = counts(raw);
  const states = raw
    .prepare(
      "select id, unit_id, from_state, to_state, at, reason, source_id, run_id from unit_state order by id",
    )
    .all();
  migrate(raw);
  assert.deepEqual(counts(raw), before);
  assert.deepEqual(
    raw
      .prepare(
        "select id, unit_id, from_state, to_state, at, reason, source_id, run_id from unit_state order by id",
      )
      .all(),
    states,
  );
  assert.deepEqual(
    raw
      .prepare("select distinct forget_id from unit_state")
      .all()
      .map((r) => ({ ...r })),
    [{ forget_id: null }],
  );
  assert.equal(
    (raw.prepare("select lifecycle from unit where id = 1").get() as { lifecycle: string }).lifecycle,
    "active",
  );
  // Ids keep counting up after the rebuild, and the state rules still run
  raw
    .prepare(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (1, 'active', 'candidate', ?, 'r', 1)",
    )
    .run(now);
  assert.equal(Number((raw.prepare("select max(id) as n from unit_state").get() as { n: number }).n), 3);
  assert.throws(
    () =>
      raw
        .prepare(
          "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (1, 'active', 'candidate', ?, 'r', 1)",
        )
        .run(now),
    /current lifecycle/,
  );
  assert.equal(
    Number(
      (
        raw.prepare("select count(*) as n from source_fts where source_fts match 'sqlite'").get() as {
          n: number;
        }
      ).n,
    ),
    1,
  );
});

// Capture checks only the generation, so it keeps writing into a database of an older revision until init migrates it
const CAPTURE_VIEWS = ["capture_session", "capture_message", "capture_edit", "capture_delivery"];
for (const [from, schema] of [
  [1, REV1],
  [2, REV2],
  [3, REV3],
  [4, REV4],
  [5, REV5],
  [6, REV6],
  [7, REV7],
  [8, REV8],
  [9, REV9],
  [10, REV10],
  [11, REV11],
  [12, REV12],
  [13, REV13],
  [14, REV14],
] as const)
  test(`every capture view has the same columns at revision ${from} as now`, () => {
    const old = create("old.db", schema);
    const fresh = create("fresh.db", CURRENT);
    for (const view of CAPTURE_VIEWS) {
      const columns = (raw: DatabaseSync) => raw.prepare(`pragma table_info(${view})`).all();
      assert.notDeepEqual(columns(fresh), [], `${view} exists now`);
      assert.deepEqual(columns(old), columns(fresh), view);
    }
  });

test("a fixture of every earlier revision is kept, each at its own revision", () => {
  const current = Number(/pragma user_version = (\d+);/.exec(CURRENT)?.[1]);
  const kept = fs
    .readdirSync(path.join(import.meta.dirname, "fixtures"))
    .filter((f) => /^schema-rev\d+\.sql$/.test(f));
  assert.deepEqual(
    kept.sort(),
    Array.from({ length: current - 1 }, (_, i) => `schema-rev${i + 1}.sql`).sort(),
  );
  for (const [from, schema] of [
    [1, REV1],
    [2, REV2],
    [3, REV3],
    [4, REV4],
    [5, REV5],
    [6, REV6],
    [7, REV7],
  ] as const)
    assert.match(schema, new RegExp(`pragma user_version = ${from};`));
});

test("capture writes into a migrated database", () => {
  const old = create("old.db", REV1);
  fill(old);
  migrate(old);
  const capture = connectWriter("capture", path.join(dir, "old.db"));
  open.push(capture);
  const text = "and use WAL";
  capture
    .prepare(
      "insert into capture_message (external_id, session_id, turn_id, speaker, created_at, captured_at, text, truncated, redacted, original_bytes, content_hash) values ('m2', 's1', 't', 'owner', ?, ?, ?, 0, 0, ?, ?)",
    )
    .run(now, now, text, Buffer.byteLength(text), sha256(text));
  assert.equal(Number((old.prepare("select count(*) as n from source").get() as { n: number }).n), 2);
});

test("migrating revision 5 keeps every delivery and its units in the main conversation, and both capture views write", () => {
  const raw = create("old.db", REV5);
  fill(raw);
  raw
    .prepare(
      "insert into delivery (session_id, event, outcome, reason, path, eligible, omitted, chars, at) values ('s1', 'pre_read', 'emitted', null, 'src/db.ts', 2, 1, 40, ?)",
    )
    .run(now);
  raw.prepare("insert into delivery_unit (delivery_id, unit_id) values (1, 1)").run();
  const rows = (r: DatabaseSync) =>
    r
      .prepare(
        "select id, session_id, event, outcome, reason, path, eligible, omitted, chars, at from delivery order by id",
      )
      .all()
      .map((x) => ({ ...x }));
  const before = rows(raw);
  migrate(raw);
  assert.deepEqual(rows(raw).slice(0, 1), before);
  assert.deepEqual(
    raw
      .prepare("select agent_id from delivery")
      .all()
      .map((x) => ({ ...x })),
    [{ agent_id: null }],
  );
  assert.deepEqual(
    raw
      .prepare("select delivery_id, unit_id from delivery_unit")
      .all()
      .map((x) => ({ ...x })),
    [{ delivery_id: 1, unit_id: 1 }],
  );
  const capture = connectWriter("capture", path.join(dir, "old.db"));
  open.push(capture);
  capture
    .prepare(
      "insert into capture_delivery (session_id, event, outcome, eligible, at, units) values ('s1', 'pre_read', 'emitted', 1, ?, '[1]')",
    )
    .run(now);
  capture
    .prepare(
      "insert into capture_delivery_scoped (session_id, agent_id, event, outcome, eligible, at, units) values ('s1', 'agent-a', 'pre_read', 'emitted', 1, ?, '[1]')",
    )
    .run(now);
  assert.deepEqual(
    raw
      .prepare(
        "select d.agent_id, x.unit_id from delivery d join delivery_unit x on x.delivery_id = d.id where d.id > 1 order by d.id",
      )
      .all()
      .map((x) => ({ ...x })),
    [
      { agent_id: null, unit_id: 1 },
      { agent_id: "agent-a", unit_id: 1 },
    ],
  );
});

test("migrating revision 6 keeps every delivery unit, and capture prunes an idle session's deliveries with their units", () => {
  const raw = create("old.db", REV6);
  fill(raw);
  const old = "2026-01-01T00:00:00.000Z";
  raw
    .prepare(
      "insert into delivery (session_id, agent_id, event, outcome, eligible, at) values ('s1', null, 'pre_read', 'emitted', 1, ?), ('s1', 'agent-a', 'pre_read', 'emitted', 1, ?)",
    )
    .run(old, old);
  raw.prepare("insert into delivery_unit (delivery_id, unit_id) values (1, 1), (2, 1)").run();
  const units = (r: DatabaseSync) =>
    r
      .prepare("select delivery_id, unit_id from delivery_unit order by delivery_id")
      .all()
      .map((x) => ({ ...x }));
  const before = units(raw);
  migrate(raw);
  assert.deepEqual(units(raw), before);
  assert.deepEqual(raw.prepare("pragma foreign_key_check").all(), []);
  const capture = connectWriter("capture", path.join(dir, "old.db"));
  open.push(capture);
  capture.prepare("insert into capture_delivery_prune (cutoff) values (?)").run(now);
  assert.deepEqual(raw.prepare("select id from delivery").all(), []);
  assert.deepEqual(units(raw), []);
});

test("migration keeps unit_state's id counter, so an id once used is never handed out again", () => {
  const raw = create("old.db", REV1);
  fill(raw);
  // A unit removed with its states leaves the counter above the highest id left
  raw
    .prepare(
      "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, 'gone', 'finding', 'gone', 'supported', 1, ?, ?)",
    )
    .run(now, sha256("gone"));
  raw
    .prepare(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (2, null, 'candidate', ?, 'r', 1)",
    )
    .run(now);
  raw.prepare("delete from unit where id = 2").run();
  migrate(raw);
  raw
    .prepare(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (1, 'active', 'candidate', ?, 'r', 1)",
    )
    .run(now);
  assert.equal(Number((raw.prepare("select max(id) as n from unit_state").get() as { n: number }).n), 4);
});

// A rebuilt table is copied column by column: a column left out, or two swapped, would keep every count and still lose what was recorded
test("migrating revision 4 keeps every column of every row", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  raw
    .prepare(
      "update extraction_run set session_id = 's1', input_bytes = 42, draft_id = 'draft', finished_at = ?",
    )
    .run(new Date("2026-09-21T00:00:00Z").toISOString());
  const tables = (
    raw
      .prepare(
        "select name from sqlite_schema where type = 'table' and sql not like 'CREATE VIRTUAL%' and name not like '%\\_fts\\_%' escape '\\' and name not like 'sqlite\\_%' escape '\\' order by name",
      )
      .all() as { name: string }[]
  ).map((t) => t.name);
  assert.ok(tables.includes("extraction_run") && tables.length >= 25, tables.join(" "));
  const rows = () =>
    new Map(
      tables
        .filter((t) => raw.prepare("select 1 from sqlite_schema where type = 'table' and name = ?").get(t))
        .map((t) => [
          t,
          raw
            .prepare(`select * from ${t} ${OWN[t] ?? ""} order by rowid`)
            .all()
            .map((r) => ({ ...r })),
        ]),
    );
  const before = rows();
  // The run's reason is the one column revision 5 drops, and was never written
  assert.ok(
    Object.entries(before.get("extraction_run")?.[0] ?? {}).every(([k, v]) => v !== null || k === "reason"),
  );
  migrate(raw);
  const after = rows();
  // Columns revision 5 drops are left out of the comparison, and so are tables it drops. Columns later revisions add start null
  for (const [table, list] of before) {
    const now = after.get(table);
    if (!now) continue;
    const columns = new Set(Object.keys(now[0] ?? list[0] ?? {}));
    const had = new Set(Object.keys(list[0] ?? {}));
    for (const r of now)
      for (const [k, v] of Object.entries(r)) if (!had.has(k)) assert.equal(v, null, `${table}.${k}`);
    assert.deepEqual(
      now.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => had.has(k)))),
      list.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => columns.has(k)))),
      table,
    );
  }
});

// Revision 4 let a superseded unit outlive its successor. It goes back to candidate, through a state the migration itself writes
test("migrating revision 4 puts a superseded unit whose successor is withdrawn back to candidate, and says so", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  const finding = (key: string) =>
    run(
      "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, ?, 'finding', ?, 'supported', 1, ?, ?)",
      key,
      key,
      now,
      sha256(key),
    );
  const move = (unit: number, from: string | null, to: string) =>
    run(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, ?, ?, ?, 'r', 1)",
      unit,
      from,
      to,
      now,
    );
  const supersedes = (from: number, to: number) =>
    run(
      "insert into unit_link (from_unit, to_unit, kind, run_id, added_at) values (?, ?, 'supersedes', 1, ?)",
      from,
      to,
      now,
    );
  // 2 was replaced by 3, which was withdrawn. 4 was replaced by 5, which is still a candidate: that one stays superseded.
  // 6 points only at 7, a quarantined unit that can never become active: 6 comes back too
  for (const key of ["left", "gone", "kept", "waiting"]) finding(key);
  for (const [old, next] of [
    [2, 3],
    [4, 5],
  ] as const) {
    move(old, null, "candidate");
    move(next, null, "candidate");
    supersedes(next, old);
    move(old, "candidate", "superseded");
  }
  move(3, "candidate", "withdrawn");
  finding("alone");
  run(
    "insert into unit (project_id, key, kind, text, extraction, extraction_reason, run_id, created_at, content_hash) values (1, 'quarantined', 'finding', 'q', 'quarantined', 'quote not found', 1, ?, ?)",
    now,
    sha256("quarantined"),
  );
  move(6, null, "candidate");
  move(7, null, "candidate");
  supersedes(7, 6);
  move(6, "candidate", "superseded");
  const revision = (unit: number) =>
    Number(
      (raw.prepare("select revision from unit where id = ?").get(unit) as { revision: number }).revision,
    );
  const before = revision(2);
  // Runs 2 to 8 were made and removed: the migration's own run takes the next id, not one of theirs
  run("update sqlite_sequence set seq = 8 where name = 'extraction_run'");
  const said = migrate(raw);
  assert.deepEqual(
    raw
      .prepare("select id, origin from extraction_run order by id")
      .all()
      .map((r) => [r.id, r.origin]),
    [
      [1, "trace"],
      [9, "migration"],
      [10, "migration"],
    ],
  );
  assert.deepEqual(
    raw
      .prepare("select id, lifecycle from unit order by id")
      .all()
      .map((u) => [u.id, u.lifecycle]),
    // Revision 5 left 4 replaced by 5, still a candidate; revision 10 replaces a record only with a successor that stands, so 4 is
    // judged again on its own facts (no evidence: a candidate), and the note says so
    [
      [1, "active"],
      [2, "candidate"],
      [3, "withdrawn"],
      [4, "candidate"],
      [5, "candidate"],
      [6, "candidate"],
      [7, "candidate"],
    ],
  );
  assert.equal(revision(2), before + 1);
  assert.deepEqual(
    {
      ...raw
        .prepare(
          "select s.from_state, s.to_state, s.reason, r.origin, r.target, r.status, r.project_id from unit_state s join extraction_run r on r.id = s.run_id where s.unit_id = 2 order by s.id desc limit 1",
        )
        .get(),
    },
    {
      from_state: "superseded",
      to_state: "candidate",
      reason: "schema revision 5: a superseded record whose successors are all withdrawn, or that has none",
      origin: "migration",
      target: "revision:5",
      status: "saved",
      project_id: 1,
    },
  );
  assert.equal(
    Number(
      (
        raw.prepare("select count(*) as n from extraction_run where origin = 'migration'").get() as {
          n: number;
        }
      ).n,
    ),
    2,
    "one run for revision 5's repairs, one for revision 10's judging",
  );
  assert.match(
    said,
    /Changed while migrating to revision 5: 2 rows[^\n]*\n\s*a superseded record whose successors are all withdrawn, or that has none: 2 rows\n\s*unit 2 left \(superseded\) → back to candidate\n\s*unit 6 alone \(superseded\) → back to candidate/,
  );
  assert.match(
    said,
    /judged again by revision 10: 1 row\n\s*kept → superseded → candidate: its successor no longer replaces it/,
  );
  // The unit is judged again like any candidate, and the rules of revision 5 apply to it
  move(2, "candidate", "withdrawn");
  assert.throws(() => move(2, "withdrawn", "candidate"), /not a lifecycle change/);
});

// Revision 4 let an observation or an anchor spell a path two ways, or hold a control character. Revision 5 takes one spelling
test("migrating revision 4 removes observations and anchors with a path revision 5 refuses, and keeps a comment without its path", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  run(
    "insert into edit_observation (session_id, turn_id, path, via, observed_at) values ('s1', 't', 'src//a.ts', 'tool', ?)",
    now,
  );
  run(
    "insert into unit_anchor (unit_id, path, role, edit_observation_id, run_id, added_at) values (1, 'src//a.ts', 'applies_to', 1, 1, ?)",
    now,
  );
  run(
    "insert into unit_anchor (unit_id, path, role, run_id, added_at) values (1, 'src/fine.ts', 'applies_to', 1, ?)",
    now,
  );
  // The code refuses every control character, C1 included
  run(
    "insert into unit_anchor (unit_id, path, role, run_id, added_at) values (1, ?, 'applies_to', 1, ?)",
    "src/a\u0085.ts",
    now,
  );
  const text = "look here";
  run(
    "insert into source (project_id, kind, artifact, external_id, revision, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed, path, line_start, line_end) values (1, 'review_comment', 'pr:1', 'review_comment:1', 1, 'person', ?, ?, ?, ?, ?, 1, ?, 3, 4)",
    now,
    now,
    text,
    Buffer.byteLength(text),
    sha256(text),
    "src/a\u0001.ts",
  );
  const said = migrate(raw);
  assert.equal(
    Number((raw.prepare("select count(*) as n from edit_observation").get() as { n: number }).n),
    0,
  );
  assert.deepEqual(
    raw
      .prepare("select path from unit_anchor")
      .all()
      .map((r) => r.path),
    ["src/fine.ts"],
  );
  assert.deepEqual(
    {
      ...raw
        .prepare("select path, line_start, line_end, text from source where kind = 'review_comment'")
        .get(),
    },
    { path: null, line_start: null, line_end: null, text },
  );
  for (const rule of [
    "an anchor whose path revision 5 refuses: 2 rows",
    "an edit observation whose path revision 5 refuses: 1 row",
    "a source whose path revision 5 refuses: 1 row",
  ])
    assert.ok(said.includes(rule), said);
});

// A file excerpt's path is its identity, and only the owner's forget removes a source: the migration stops and names it
test("migrating revision 4 stops, changing nothing, when a file excerpt has a path revision 5 refuses", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const text = "line";
  raw
    .prepare(
      "insert into source (project_id, kind, artifact, external_id, revision, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed, path, line_start, line_end, commit_sha, blob_sha) values (1, 'file_excerpt', 'file:a', 'file:src\u0001a.ts@x#L1-1', 1, 'person', ?, ?, ?, ?, ?, 1, ?, 1, 1, ?, ?)",
    )
    .run(
      now,
      now,
      text,
      Buffer.byteLength(text),
      sha256(text),
      "src\u0001a.ts",
      "a".repeat(40),
      "b".repeat(40),
    );
  const before = raw.prepare("select count(*) as n from source").get();
  assert.throws(
    () => migrate(raw),
    (e: Error) =>
      /a file excerpt whose path revision 5 refuses \(forget it to go on\): 1 row\n\s*source 2 file:src.?a\.ts@x#L1-1/.test(
        e.message,
      ) && /No migration step was committed: the database is still at revision 4/.test(e.message),
  );
  assert.equal((raw.prepare("pragma user_version").get() as { user_version: number }).user_version, 4);
  assert.deepEqual(raw.prepare("select count(*) as n from source").get(), before);
});

// The repairs run while the migration holds the write lock, with the indexes dropped: they must not slow down faster than the rows grow
test("migrating revision 4 with many anchors, edit observations, and evidence and nothing to repair takes time in proportion to them", () => {
  const timed = (name: string, rows: number): number => {
    const raw = create(name, REV4);
    fill(raw);
    const units = rows / 4;
    raw.exec(
      `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${rows}) insert into edit_observation (session_id, turn_id, path, via, observed_at) select 's1', null, 'p' || i || '.ts', 'tool', '2026-09-20T00:00:00.000Z' from n`,
    );
    // Spread over many records, as a real database is: one record's search text holds all its anchors
    raw.exec(
      `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${units}) insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) select 1, 'k' || i, 'finding', 'f' || i, 'supported', 1, '2026-09-20T00:00:00.000Z', zeroblob(32) from n`,
    );
    raw.exec(
      `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${rows}) insert into unit_anchor (unit_id, path, role, run_id, added_at) select 2 + i % ${units}, 'p' || i || '.ts', 'applies_to', 1, '2026-09-20T00:00:00.000Z' from n`,
    );
    raw.exec(
      `with recursive n(i) as (select 0 union all select i + 1 from n where i < ${rows - 1}) insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at) select 2 + i % ${units}, 1, 0, 3, case i / ${units} when 0 then 'states' when 1 then 'proposes' when 2 then 'rejects' else 'explains' end, 1, '2026-09-20T00:00:00.000Z' from n`,
    );
    const started = performance.now();
    const said = migrate(raw);
    const took = performance.now() - started;
    assert.doesNotMatch(said, /Changed while migrating/);
    return took;
  };
  const [few, many] = [timed("few.db", 2500), timed("many.db", 20000)];
  // A ratio, so a slow machine does not fail it. Measured for 8 times the rows: 5 times as long here; 27 and 50 when each anchor or
  // each edit observation looked for its duplicates alone
  assert.ok(many <= 12 * few, `8 times the rows took ${Math.round(many)} ms against ${Math.round(few)} ms`);
});

// Revision 4 let small values through that revision 5 refuses. Each takes the nearest value revision 5 accepts, and is listed
test("migrating revision 4 repairs the small values revision 5 refuses, and lists each", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  const later = new Date("2026-09-21T00:00:00Z").toISOString();
  const text = "日本語で決めた。";
  run(
    "insert into source (project_id, kind, artifact, external_id, revision, session_id, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed, url) values (1, 'session_message', 'session:s1', 'm2', 1, 's1', 'assistant', ?, ?, ?, ?, ?, 1, 'javascript:alert(1)')",
    now,
    now,
    text,
    Buffer.byteLength(text),
    sha256(text),
  );
  run(
    "insert into source (project_id, kind, artifact, external_id, revision, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed, line_end) values (1, 'pr_comment', 'pr:1', 'c1', 1, 'person', ?, ?, 'x', 1, ?, 1, 4)",
    now,
    now,
    sha256("x"),
  );
  // Unit 1's evidence cuts the first character (bytes 0-2) at byte 1, and its adoption was retracted before it was added
  // A retracted row citing the whole words, then a live one that cut them: widened, they cite the same words, and the live one stays
  run(
    "insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at, retracted_at, retraction_reason, retraction_source_id, retraction_span_start, retraction_span_end) values (1, 2, 0, 6, 'explains', 1, ?, ?, 'r', 1, 0, 3)",
    now,
    later,
  );
  run(
    "insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at) values (1, 2, 1, 6, 'explains', 1, ?)",
    now,
  );
  run(
    "insert into unit_adoption (unit_id, route, source_id, span_start, span_end, run_id, added_at) values (1, 'owner_statement', 1, 0, 3, 1, ?)",
    now,
  );
  run(
    "update unit_adoption set retracted_at = ?, retraction_reason = 'r', retraction_source_id = 1, retraction_span_start = 0, retraction_span_end = 3 where id = 1",
    new Date("2026-01-01T00:00:00Z").toISOString(),
  );
  run(
    "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, 'late', 'finding', 'late', 'supported', 1, ?, ?)",
    now,
    sha256("late"),
  );
  run(
    "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (2, null, 'candidate', ?, 'r', 1)",
    new Date("2026-01-01T00:00:00Z").toISOString(),
  );
  run(
    "update extraction_run set finished_at = ? where id = 1",
    new Date("2026-01-01T00:00:00Z").toISOString(),
  );
  // An anchor written already retired and pointing at itself: revision 4 took it
  run(
    "insert into unit_anchor (id, unit_id, path, role, run_id, added_at, retired_at, replaced_by) values (7, 1, 'a.ts', 'applies_to', 1, ?, ?, 7)",
    now,
    later,
  );
  run(
    "insert into unit_alias (unit_id, terms, content_hash, run_id, added_at) values (1, '[\"x\"]', ?, 1, ?)",
    sha256("other"),
    now,
  );
  // Two adoptions of one unit, one cutting the first character: widened, they are the same, and the adoption table keeps its spans unique
  run(
    "insert into source (project_id, kind, artifact, external_id, revision, session_id, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed) values (1, 'session_message', 'session:s1', 'm3', 1, 's1', 'owner', ?, ?, ?, ?, ?, 1)",
    now,
    now,
    text,
    Buffer.byteLength(text),
    sha256(`${text}3`),
  );
  const said3 = Number(
    (raw.prepare("select id from source where external_id = 'm3'").get() as { id: number }).id,
  );
  for (const start of [0, 1])
    run(
      "insert into unit_adoption (unit_id, route, source_id, span_start, span_end, run_id, added_at) values (1, 'owner_statement', ?, ?, 6, 1, ?)",
      said3,
      start,
      now,
    );
  const said = migrate(raw);
  const one = (sql: string) => ({ ...(raw.prepare(sql).get() as object) });
  assert.deepEqual(
    raw
      .prepare("select span_start, span_end from unit_adoption where source_id = ?")
      .all(said3)
      .map((r) => [r.span_start, r.span_end]),
    [[0, 6]],
  );
  assert.deepEqual(one("select url, indexed from source where id = 2"), { url: null, indexed: 0 });
  assert.deepEqual(one("select line_start, line_end from source where id = 3"), {
    line_start: null,
    line_end: null,
  });
  assert.deepEqual(one("select span_start, span_end, retracted_at from unit_evidence where source_id = 2"), {
    span_start: 0,
    span_end: 6,
    retracted_at: null,
  });
  assert.deepEqual(one("select retracted_at = added_at as same from unit_adoption where id = 1"), {
    same: 1,
  });
  assert.deepEqual(one("select at from unit_state where unit_id = 2"), { at: now });
  assert.deepEqual(one("select finished_at = started_at as same from extraction_run where id = 1"), {
    same: 1,
  });
  assert.deepEqual(one("select replaced_by from unit_anchor"), { replaced_by: null });
  assert.deepEqual(one("select count(*) as n from unit_alias"), { n: 0 });
  for (const rule of [
    "a run that finished before it started: 1 row",
    "an end line without a start line: 1 row",
    "a web address that is not http or https: 1 row",
    "an assistant reply in the search index: 1 row",
    "a state dated before its record was made: 1 row",
    "an anchor replaced by itself or by another record's anchor: 1 row",
    "an alias set bound to other words than its record's: 1 row",
    "a retraction dated before what it retracts: 1 row",
    "adoption citing the same words twice after widening: 1 row",
    "a span that cuts a character (evidence): 1 row",
    "evidence citing the same words twice after widening: 1 row",
  ])
    assert.ok(said.includes(rule), `${rule}\n${said}`);
});

// Rows with values no release of this generation wrote were written outside Sphica: the migration stops, names every one, and changes nothing
test("migrating revision 4 stops on values no release wrote, and lists every row", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  run(
    "insert into source (project_id, kind, artifact, external_id, revision, author_kind, event_kind, created_at, captured_at, text, original_bytes, content_hash, indexed) values (1, 'pr_event', 'pr:1', 'pr:1#closed', 1, 'person', 'closed', ?, ?, 'closed', 6, ?, 0)",
    now,
    now,
    sha256("closed"),
  );
  run(
    "insert into extraction_run (project_id, origin, target, status, reason, started_at) values (1, 'trace', 't', 'failed', 'timeout', ?)",
    now,
  );
  run("insert into source_processing (source_id, run_id, outcome) values (1, 2, 'capped')");
  run(
    "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, 'impl', 'implementation', 'impl', 'supported', 1, ?, ?)",
    now,
    sha256("impl"),
  );
  run(
    "insert into unit_link (from_unit, to_unit, kind, run_id, added_at) values (2, 1, 'implements', 1, ?)",
    now,
  );
  run(
    "insert into external_reference (project_id, url, owner_source_id, span_start, span_end, added_at) values (1, 'https://notes.example/x', 1, 0, 3, ?)",
    now,
  );
  run(
    "update unit_evidence set retracted_at = ?, retraction_reason = 'r', retraction_source_id = 1, retraction_span_start = -1, retraction_span_end = 3 where id = 1",
    now,
  );
  const tables = ["source", "extraction_run", "source_processing", "unit_link", "external_reference"];
  const count = () =>
    tables.map((t) => Number((raw.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n));
  const before = count();
  assert.throws(
    () => migrate(raw),
    (e: Error) =>
      [
        /a pull request event other than a merge: 1 row\n\s*source \d+ \(closed\)/,
        /an extraction run that failed, was capped, or carries a reason: 1 row\n\s*run 2 \(failed\)/,
        /a source processing outcome that failed or was capped: 1 row\n\s*source 1 in run 2 \(capped\)/,
        /an implements link between records: 1 row\n\s*unit 2 implements unit 1/,
        /an unfetched reference \(revision 5 has no table for it\): 1 row\n\s*reference 1 https:\/\/notes\.example\/x/,
        /a retraction span starting before its text: 1 row\n\s*evidence 1 of unit 1/,
      ].every((re) => re.test(e.message)) && /still at revision 4/.test(e.message),
  );
  assert.equal((raw.prepare("pragma user_version").get() as { user_version: number }).user_version, 4);
  assert.deepEqual(count(), before);
});

// Revision 4 counted an edit outside any turn once per send, and let a record hold two live anchors on one place
test("migrating revision 4 removes repeated edit observations and retires repeated live anchors, and says so", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  for (let i = 0; i < 2; i++)
    run(
      "insert into edit_observation (session_id, turn_id, tool_event_id, path, via, observed_at) values ('s1', null, 'e', 'src/a.ts', 'tool', ?)",
      now,
    );
  const anchor = () =>
    Number(
      (
        raw
          .prepare(
            "insert into unit_anchor (unit_id, path, symbol, role, edit_observation_id, run_id, added_at) values (1, 'src/a.ts', 'open', 'applies_to', 2, 1, ?) returning id",
          )
          .get(now) as { id: number }
      ).id,
    );
  const older = anchor();
  const newer = anchor();
  const said = migrate(raw);
  assert.deepEqual(
    raw
      .prepare("select id from edit_observation")
      .all()
      .map((r) => r.id),
    [1],
  );
  assert.deepEqual(
    raw
      .prepare(
        "select id, edit_observation_id, retired_at is not null as retired, replaced_by from unit_anchor order by id",
      )
      .all()
      .map((r) => [r.id, r.edit_observation_id, r.retired, r.replaced_by]),
    [
      [older, 1, 1, newer],
      [newer, 1, 0, null],
    ],
  );
  assert.match(
    said,
    /an edit observation recorded twice: 1 row\n\s*observation 2 of src\/a\.ts in session s1 → removed; observation 1 stays/,
  );
  assert.match(
    said,
    new RegExp(
      `two live anchors of a record on one place: 1 row\\n\\s*anchor ${older} of unit 1 on src/a\\.ts → retired; anchor ${newer} stays`,
    ),
  );
});

// Revision 4 let a record have several live successors, of any kind. Revision 5 keeps one: an active one first, then the newest
test("migrating revision 4 keeps one live successor of a record and removes links between kinds that cannot replace each other", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  const made = (key: string, kind: string, ...states: [string | null, string][]) => {
    run(
      "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (1, ?, ?, ?, ?, 'supported', 1, ?, ?)",
      key,
      kind,
      ["decision", "constraint"].includes(kind) ? "do" : null,
      key,
      now,
      sha256(key),
    );
    const id = Number((raw.prepare("select id from unit where key = ?").get(key) as { id: number }).id);
    for (const [from, to] of states)
      run(
        "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, ?, ?, ?, 'r', 1)",
        id,
        from,
        to,
        now,
      );
    return id;
  };
  const supersedes = (from: number, to: number) =>
    run(
      "insert into unit_link (from_unit, to_unit, kind, run_id, added_at) values (?, ?, 'supersedes', 1, ?)",
      from,
      to,
      now,
    );
  // Unit 1 (a decision) has four successors: a withdrawn one, two candidates, and a finding
  const gone = made("gone", "decision", [null, "candidate"], ["candidate", "withdrawn"]);
  const older = made("older", "decision", [null, "candidate"]);
  const newer = made("newer", "constraint", [null, "candidate"]);
  const finding = made("finding", "finding", [null, "candidate"]);
  for (const u of [gone, older, newer, finding]) supersedes(u, 1);
  // A quarantined successor can never become active: it holds no place and keeps its link
  run(
    "insert into unit (project_id, key, kind, stance, text, extraction, extraction_reason, run_id, created_at, content_hash) values (1, 'quarantined', 'decision', 'do', 'q', 'quarantined', 'quote not found', 1, ?, ?)",
    now,
    sha256("quarantined"),
  );
  const quarantined = Number(
    (raw.prepare("select id from unit where key = 'quarantined'").get() as { id: number }).id,
  );
  supersedes(quarantined, 1);
  const said = migrate(raw);
  assert.deepEqual(
    raw
      .prepare("select from_unit from unit_link where to_unit = 1 and kind = 'supersedes' order by from_unit")
      .all()
      .map((r) => r.from_unit),
    [gone, newer, quarantined],
  );
  assert.match(
    said,
    /a supersedes link between records of kinds that cannot replace each other: 1 row\n\s*unit \d+ finding supersedes unit 1 [^\n]* → link removed/,
  );
  assert.match(
    said,
    /a second successor of a record whose first successor is not withdrawn: 1 row\n\s*unit \d+ older supersedes unit 1 [^\n]* → link removed/,
  );
  // Unit 1 is the owner's decision, so an unadopted candidate successor holds no place: another proposal may wait beside it, and
  // whichever becomes active first takes it
  assert.ok(raw.prepare("select 1 from unit_adoption where unit_id = 1 and retracted_at is null").get());
  const another = made("another", "decision", [null, "candidate"]);
  supersedes(another, 1);
});

// Revision 4 kept a decision active on an option's evidence alone. Revision 5 counts only the unit's own, and the migration applies that once
test("migrating revision 4 puts an active unit without its own support back to candidate, and says so", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  // Unit 1 has evidence of its own and on its option. Retracting its own leaves the option's, which revision 4 accepted
  run(
    "update unit_evidence set retracted_at = ?, retraction_reason = 'wrong', retraction_source_id = 1, retraction_span_start = 0, retraction_span_end = 3 where unit_id = 1 and option_id is null",
    now,
  );
  assert.equal(
    (raw.prepare("select lifecycle from unit where id = 1").get() as { lifecycle: string }).lifecycle,
    "active",
  );
  const said = migrate(raw);
  assert.deepEqual(
    {
      ...raw
        .prepare(
          "select u.lifecycle, s.from_state, s.to_state, s.reason, r.origin from unit u join unit_state s on s.unit_id = u.id join extraction_run r on r.id = s.run_id where u.id = 1 order by s.id desc limit 1",
        )
        .get(),
    },
    {
      lifecycle: "candidate",
      from_state: "active",
      to_state: "candidate",
      reason: "schema revision 5: an active record without the support an active record needs",
      origin: "migration",
    },
  );
  assert.match(
    said,
    /an active record without the support an active record needs: 1 row\n\s*unit 1 trace:session:s1\/k \(active\) → back to candidate/,
  );
  assert.throws(
    () =>
      run(
        "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (1, 'candidate', 'active', ?, 'r', 1)",
        now,
      ),
    /needs unretracted evidence and adoption/,
  );
});

// Rebuilding a table drops its counter with it. A counter can be above every id left: the highest rows were removed, or all of them
test("migrating revision 4 keeps the id counter of every table, so an id once used is never handed out again", () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const counted = (
    raw
      .prepare("select name from sqlite_schema where type = 'table' and sql like '%autoincrement%'")
      .all() as {
      name: string;
    }[]
  ).map((t) => t.name);
  assert.ok(counted.includes("extraction_run") && counted.length > 10, counted.join(" "));
  for (const name of counted) {
    const had = raw.prepare("update sqlite_sequence set seq = seq + 7 where name = ?").run(name).changes;
    if (!had) raw.prepare("insert into sqlite_sequence (name, seq) values (?, 7)").run(name);
  }
  const counters = () =>
    raw
      .prepare("select name, seq from sqlite_sequence order by name")
      .all()
      .map((r) => [r.name, r.seq]);
  const before = counters();
  migrate(raw);
  // A table revision 5 drops takes its counter with it
  const kept = new Set(
    (raw.prepare("select name from sqlite_schema where type = 'table'").all() as { name: string }[]).map(
      (t) => t.name,
    ),
  );
  // Revision 10 adds a run to judge every record, which takes the next id
  const had = new Set(before.map(([name]) => name));
  assert.deepEqual(
    counters().filter(([name]) => had.has(name)),
    before
      .filter(([name]) => kept.has(String(name)))
      .map(([name, seq]) => [name, name === "extraction_run" ? Number(seq) + 1 : seq]),
  );
  const run = raw
    .prepare(
      "insert into extraction_run (project_id, origin, target, status, started_at) values (1, 'trace', 'session:s1', 'running', ?) returning id",
    )
    .get(now) as { id: number };
  assert.equal(run.id, 10, "the run made before was 1, the counter stood at 8, and revision 10's run took 9");
});

test("migrating revision 2 keeps options and evidence with their ids, and a rejected option then takes a reconsider condition", () => {
  const raw = create("old.db", REV2);
  fill(raw);
  const rows = (sql: string) =>
    raw
      .prepare(sql)
      .all()
      .map((r) => ({ ...r }));
  const options = rows("select id, unit_id, position, text, outcome, why from unit_option order by id");
  const evidence = rows("select * from unit_evidence order by id");
  migrate(raw);
  assert.deepEqual(
    rows("select id, unit_id, position, text, outcome, why from unit_option order by id"),
    options,
  );
  assert.deepEqual(rows("select * from unit_evidence order by id"), evidence);
  // The saved decision stays active and searchable, and a new unit's rejected option carries a condition quoted from the owner
  assert.equal(
    (raw.prepare("select lifecycle from unit where id = 1").get() as { lifecycle: string }).lifecycle,
    "active",
  );
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  run(
    "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (1, 'trace:session:s1/k2', 'decision', 'do', 'Use WAL', 'supported', 1, ?, ?)",
    now,
    sha256("Use WAL"),
  );
  run(
    "insert into unit_option (unit_id, position, text, outcome, reconsider_when) values (2, 1, 'rollback journal', 'rejected', 'if WAL breaks on a network drive')",
  );
  run(
    "insert into unit_evidence (unit_id, option_id, source_id, span_start, span_end, role, run_id, added_at) values (2, 2, 1, 0, 10, 'reconsiders', 1, ?)",
    now,
  );
  assert.equal(Number((raw.prepare("select max(id) as n from unit_evidence").get() as { n: number }).n), 3);
});

test("migrating revision 3 keeps the saved unit searchable, and a new unit then takes a field value found by search", () => {
  const raw = create("old.db", REV3);
  fill(raw);
  migrate(raw);
  const hits = (word: string) =>
    raw
      .prepare("select rowid from unit_fts where unit_fts match ? order by rowid")
      .all(`"${word}"`)
      .map((r) => Number(r.rowid));
  assert.deepEqual(hits("sqlite"), [1]);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  run(
    "insert into field_def (project_id, name, type, label, description, source_id, span_start, span_end, run_id, added_at) values (1, 'tenant', 'text', 'Tenant', 'The tenant affected', 1, 0, 10, 1, ?)",
    now,
  );
  run(
    "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (1, 'trace:session:s1/k2', 'decision', 'do', 'Use WAL', 'supported', 1, ?, ?)",
    now,
    sha256("Use WAL"),
  );
  run(
    "insert into unit_field (unit_id, field_def_id, value, source_id, span_start, span_end, run_id, added_at) values (2, 1, 'acme', 1, 0, 10, 1, ?)",
    now,
  );
  assert.deepEqual(hits("acme"), [2]);
});

// One revision 4 database with rows in every table, a row each repair meets, and counters above the highest ids: after the migration the
// same database takes a trace, a glean, and a capture, and finds by search what it held
test("a populated revision 4 database migrates and keeps working: rows, ids, search, the record server, and capture", async () => {
  const raw = create("old.db", REV4);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  const id = (sql: string) => Number((raw.prepare(sql).get() as { id: number }).id);
  run(
    "insert into owner_identity (provider, external_id, login, bound_at) values ('github', '42', 'hana', ?)",
    now,
  );
  run(
    "insert into artifact_link (project_id, from_artifact, to_artifact, kind) values (1, 'pr:7', 'issue:3', 'closes')",
  );
  run("insert into forget_batch (project_id, at) values (1, ?)", now);
  run(
    "insert into source_forgotten (source_id, project_id, artifact, kind, external_id, revision, content_hash, batch_id) values (99, 1, 'session:s1', 'session_message', 'gone', 1, ?, 1)",
    sha256("gone"),
  );
  run(
    "insert into edit_observation (session_id, turn_id, tool_event_id, path, via, observed_at) values ('s1', 't1', 'e1', 'src/db.ts', 'tool', ?)",
    now,
  );
  run("insert into source_processing (source_id, run_id, outcome) values (1, 1, 'units')");
  run(
    "insert into unit_anchor (unit_id, path, symbol, role, edit_observation_id, run_id, added_at) values (1, 'src/db.ts', 'open', 'applies_to', 1, 1, ?)",
    now,
  );
  run(
    "insert into unit_alias (unit_id, terms, content_hash, run_id, added_at) values (1, '[\"storage\"]', (select content_hash from unit where id = 1), 1, ?)",
    now,
  );
  // A second record with a field value, conflicting with the first
  run(
    "insert into field_def (project_id, name, type, label, description, source_id, span_start, span_end, run_id, added_at) values (1, 'tenant', 'text', 'Tenant', 'Who it affects', 1, 0, 3, 1, ?)",
    now,
  );
  run(
    "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, 'trace:session:s1/k2', 'finding', 'Decided', 'supported', 1, ?, ?)",
    now,
    sha256("Decided"),
  );
  run(
    "insert into unit_field (unit_id, field_def_id, value, source_id, span_start, span_end, run_id, added_at) values (2, 1, 'acme', 1, 0, 3, 1, ?)",
    now,
  );
  run(
    "insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at) values (2, 1, 12, 20, 'states', 1, ?)",
    now,
  );
  run(
    "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (2, null, 'candidate', ?, 'r', 1)",
    now,
  );
  run(
    "insert into unit_link (from_unit, to_unit, kind, run_id, added_at) values (2, 1, 'conflicts', 1, ?)",
    now,
  );
  run(
    "insert into work (project_id, key, title, goal, current, next, status, run_id, updated_at) values (1, 'w', 'Work', 'Goal', 'Now', '[]', 'active', 1, ?)",
    now,
  );
  run(
    "insert into delivery (session_id, event, outcome, eligible, at) values ('s1', 'prompt', 'emitted', 1, ?)",
    now,
  );
  run("insert into delivery_unit (delivery_id, unit_id) values (1, 1)");
  // One row a repair meets: a superseded record whose successor was withdrawn
  run(
    "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, 'trace:session:s1/old', 'finding', 'Older', 'supported', 1, ?, ?)",
    now,
    sha256("Older"),
  );
  const old = id("select id from unit where key = 'trace:session:s1/old'");
  run(
    "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, null, 'candidate', ?, 'r', 1)",
    old,
    now,
  );
  run(
    "insert into unit_link (from_unit, to_unit, kind, run_id, added_at) values (2, ?, 'supersedes', 1, ?)",
    old,
    now,
  );
  run(
    "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, 'candidate', 'superseded', ?, 'r', 1)",
    old,
    now,
  );
  run(
    "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (2, 'candidate', 'withdrawn', ?, 'r', 1)",
    now,
  );
  // Every table holds a row, and every counter stands above its highest id
  const tables = (
    raw
      .prepare(
        "select name from sqlite_schema where type = 'table' and sql not like 'CREATE VIRTUAL%' and name not glob '*_fts_*' and name not glob 'sqlite_*' and name <> 'external_reference'",
      )
      .all() as { name: string }[]
  ).map((t) => t.name);
  const count = (t: string) =>
    Number((raw.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n);
  assert.deepEqual(
    tables.filter((t) => count(t) === 0),
    [],
    "every table holds a row",
  );
  run("update sqlite_sequence set seq = seq + 5");
  const counters = new Map(
    (raw.prepare("select name, seq from sqlite_sequence").all() as { name: string; seq: number }[]).map(
      (r) => [r.name, r.seq],
    ),
  );
  const before = new Map(tables.map((t) => [t, count(t)]));
  const said = migrate(raw);
  // Only the repair changed anything: the withdrawn successor's record is a candidate again, through a state the migration wrote
  assert.match(said, /a superseded record whose successors are all withdrawn, or that has none: 1 row/);
  const after = new Map(tables.map((t) => [t, count(t)]));
  const grew = [...after].filter(([t, n]) => n !== before.get(t));
  // Revision 5's repair run, and revision 10's run for judging every record
  assert.deepEqual(grew, [
    ["extraction_run", (before.get("extraction_run") ?? 0) + 2],
    ["unit_state", (before.get("unit_state") ?? 0) + 1],
  ]);
  for (const [name, seq] of counters)
    if (name !== "external_reference")
      assert.ok(
        Number(
          (raw.prepare("select seq from sqlite_sequence where name = ?").get(name) as { seq: number }).seq,
        ) >= seq,
        name,
      );
  assert.equal(
    Number(
      (raw.prepare("select id from extraction_run where origin = 'migration'").get() as { id: number }).id,
    ),
    (counters.get("extraction_run") ?? 0) + 1,
  );
  // Search finds what the database held
  const hits = (table: string, word: string) =>
    (
      raw.prepare(`select rowid from ${table} where ${table} match ?`).all(`"${word}"`) as { rowid: number }[]
    ).map((r) => Number(r.rowid));
  assert.deepEqual(hits("unit_fts", "acme"), [2]);
  assert.deepEqual(hits("unit_fts", "storage"), [1]);
  assert.deepEqual(hits("source_fts", "sqlite"), [1]);
  // The record server writes into it through its own connection, and so does capture
  const saved = {
    HOME: process.env.HOME,
    SPHICA_DB: process.env.SPHICA_DB,
    SPHICA_HOME: process.env.SPHICA_HOME,
  };
  process.env.HOME = dir;
  process.env.SPHICA_DB = path.join(dir, "none.db");
  delete process.env.SPHICA_HOME;
  const ingest = openWriter("ingest", path.join(dir, "old.db"));
  try {
    const out = await saveText(ingest, await beginTrace(ingest, 1, "s1"), 1, null, {
      units: [
        {
          key: "wal",
          kind: "finding",
          text: "SQLite",
          evidence: [{ source: "s1", quote: "Use SQLite.", role: "states" }],
        },
      ],
    });
    assert.match(out, /wal active/);
    const key = /(\S+\/wal) active/.exec(out)?.[1] ?? "";
    const revision = Number(
      (raw.prepare("select revision from unit where key = ?").get(key) as { revision: number } | undefined)
        ?.revision,
    );
    const glean = await saveText(ingest, await beginGlean(ingest, 1, "s1"), 1, null, {
      ops: [{ op: "withdraw", unit: key, revision, reason_source: "s1", reason_quote: "Decided." }],
    });
    assert.match(glean, new RegExp(`${key.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}: withdrawn`));
    assert.equal(
      (raw.prepare("select lifecycle from unit where key = ?").get(key) as { lifecycle: string }).lifecycle,
      "withdrawn",
    );
  } finally {
    await ingest.destroy();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  const capture = connectWriter("capture", path.join(dir, "old.db"));
  open.push(capture);
  const text = "and use WAL";
  capture
    .prepare(
      "insert into capture_message (external_id, session_id, turn_id, speaker, created_at, captured_at, text, truncated, redacted, original_bytes, content_hash) values ('m9', 's1', 't', 'owner', ?, ?, ?, 0, 0, ?, ?)",
    )
    .run(now, now, text, Buffer.byteLength(text), sha256(text));
  assert.deepEqual(hits("source_fts", "wal"), [id("select id from source where external_id = 'm9'")]);
});

const projects = (raw: DatabaseSync) =>
  raw
    .prepare("select id, key, name, created_at from project order by id")
    .all()
    .map((r) => ({ ...r }));
const addProject = (raw: DatabaseSync, key: string, name: string) =>
  raw.prepare("insert into project (key, name, created_at) values (?, ?, ?)").run(key, name, now);
const addSession = (raw: DatabaseSync, projectId: number, id: string) =>
  raw
    .prepare(
      "insert into session (id, project_id, host, external_id, started_at) values (?, ?, 'claude-code', ?, ?)",
    )
    .run(id, projectId, id, now);
const sequence = (raw: DatabaseSync) =>
  (raw.prepare("select seq from sqlite_sequence where name = 'project'").get() as { seq: number }).seq;

test("migrating revision 7 normalizes a project key and keeps its id, creation time, and the id counter", () => {
  const raw = create("old.db", REV7);
  addProject(raw, "git:GitHub.COM/O/R", "O/R");
  addProject(raw, "git:GitLab.Example/Team/Repo", "Team/Repo");
  addProject(raw, "local:notes", "notes");
  addSession(raw, 1, "s1");
  const said = migrate(raw);
  assert.deepEqual(projects(raw), [
    { id: 1, key: "git:github.com/o/r", name: "o/r", created_at: now },
    { id: 2, key: "git:gitlab.example/Team/Repo", name: "Team/Repo", created_at: now },
    { id: 3, key: "local:notes", name: "notes", created_at: now },
  ]);
  assert.equal(sequence(raw), 3);
  assert.match(said, /a project key that was not normalized: 2 rows/);
  assert.match(said, /project 1 git:GitHub\.COM\/O\/R → now git:github\.com\/o\/r \(o\/r\)/);
});

test("migrating revision 7 removes an empty project whose key another takes, even when it holds the normalized key", () => {
  const raw = create("old.db", REV7);
  addProject(raw, "git:github.com/o/r", "o/r");
  addProject(raw, "git:github.com/O/R", "O/R");
  addProject(raw, "git:GITHUB.com/o/R", "o/R");
  addSession(raw, 2, "s1");
  const said = migrate(raw);
  assert.deepEqual(projects(raw), [{ id: 2, key: "git:github.com/o/r", name: "o/r", created_at: now }]);
  assert.equal(sequence(raw), 3);
  assert.deepEqual({ ...raw.prepare("select project_id from session").get() }, { project_id: 2 });
  assert.match(said, /an empty project whose key another project takes once normalized: 2 rows/);
  assert.match(said, /project 1 git:github\.com\/o\/r → removed; project 2 takes git:github\.com\/o\/r/);
  assert.equal(raw.prepare("pragma foreign_key_check").all().length, 0);
});

test("migrating revision 7 keeps the oldest of empty projects whose keys become one", () => {
  const raw = create("old.db", REV7);
  addProject(raw, "git:github.com/O/R", "O/R");
  addProject(raw, "git:github.com/o/r", "o/r");
  migrate(raw);
  assert.deepEqual(projects(raw), [{ id: 1, key: "git:github.com/o/r", name: "o/r", created_at: now }]);
});

test("migrating revision 7 stops, changing nothing of revision 8, when two projects with records become one, and says how to go on", () => {
  const raw = create("old.db", REV7);
  addProject(raw, "git:github.com/o/r", "o/r");
  addProject(raw, "git:github.com/O/R", "O/R");
  addProject(raw, "git:github.com/x/y", "x/y");
  addSession(raw, 1, "s1");
  addSession(raw, 2, "s2");
  const before = projects(raw);
  assert.throws(
    () => migrate(raw),
    (e: Error) =>
      /projects with records whose keys become one once normalized: 2 rows/.test(e.message) &&
      /project 1 git:github\.com\/o\/r \(becomes git:github\.com\/o\/r\): 1 sessions, 0 sources/.test(
        e.message,
      ) &&
      /project 2 git:github\.com\/O\/R \(becomes git:github\.com\/o\/r\): 1 sessions/.test(e.message) &&
      e.message.startsWith("Revision 8 was not applied: 2 projects with records") &&
      /cannot merge them/.test(e.message) &&
      /capture keeps recording a session whose remote is written as one of the listed keys; a session whose remote is written otherwise is held, and held records are dropped after 30 days or past 1000/.test(
        e.message,
      ) &&
      !/sphica@0\.6\.20|plugin of the same version/.test(e.message) &&
      /Forgetting sources does not resolve it/.test(e.message) &&
      !/Sphica writes no such row/.test(e.message) &&
      /No migration step was committed: the database is still at revision 7/.test(e.message),
  );
  assert.equal((raw.prepare("pragma user_version").get() as { user_version: number }).user_version, 7);
  assert.deepEqual(projects(raw), before);
});

// A key the schema takes but whose path is empty keeps a name, as identify names a remote with no path after its host
test("migrating revision 7 names a project whose key has an empty path after its host by the host", () => {
  const raw = create("old.db", REV7);
  addProject(raw, "git:HOST/", "HOST/");
  migrate(raw);
  assert.deepEqual(projects(raw), [{ id: 1, key: "git:host/", name: "host/", created_at: now }]);
});

test("a canonical key trigger refuses a project key that is not normalized, on insert and on update", () => {
  const raw = create("fresh.db", CURRENT);
  for (const key of ["git:GitHub.com/o/r", "git:github.com/O/r", "git:Host/o/r", "git:HOST"])
    assert.throws(() => addProject(raw, key, "x"), /the project key is not normalized/, key);
  for (const key of ["git:github.com/o/r", "git:host/O/R", "git:host", "git:bÜcher.example/X", "local:notes"])
    addProject(raw, key, "x");
  assert.throws(
    () => raw.prepare("update project set key = 'git:github.com/O/R' where key = 'git:github.com/o/r'").run(),
    /the project key is not normalized/,
  );
});

test("migrating revision 8 rebuilds both search indexes, so identifier parts find rows indexed before, as in a fresh database", () => {
  const add = (raw: DatabaseSync) => {
    fill(raw);
    const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
    const text = "connectReader opens the reader_pool";
    run(
      "insert into source (project_id, kind, artifact, external_id, revision, session_id, author_kind, created_at, available_at, captured_at, text, original_bytes, content_hash, indexed) values (1, 'session_message', 'session:s1', 'm2', 1, 's1', 'owner', ?, ?, ?, ?, ?, ?, 1)",
      now,
      now,
      now,
      text,
      Buffer.byteLength(text),
      sha256(text),
    );
    run(
      "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (1, 'trace:session:s1/k2', 'decision', 'do', ?, 'supported', 1, ?, ?)",
      text,
      now,
      sha256(text),
    );
  };
  const old = create("old.db", REV8);
  add(old);
  // Rows indexed by revision 8's rules held each identifier whole only
  old.exec("insert into unit_fts (unit_fts) values ('delete-all')");
  old.exec(
    "insert into unit_fts (rowid, body, ident, alias) values (1, 'use sqlite postgre server', '', ''), (2, 'connectreader open reader_pool', '', '')",
  );
  old.exec("insert into source_fts (source_fts) values ('delete-all')");
  old.exec(
    "insert into source_fts (rowid, lexemes) values (1, 'use sqlite decided'), (2, 'connectreader open reader_pool')",
  );
  const hits = (raw: DatabaseSync, table: string, word: string) =>
    raw
      .prepare(`select rowid from ${table} where ${table} match ? order by rowid`)
      .all(`"${word}"`)
      .map((r) => Number(r.rowid));
  assert.deepEqual(hits(old, "unit_fts", "connect"), []);
  migrate(old);
  const fresh = create("fresh.db", CURRENT);
  add(fresh);
  for (const table of ["unit_fts", "source_fts"])
    for (const word of ["connect", "reader", "pool", "connectreader", "sqlite"]) {
      assert.deepEqual(hits(old, table, word), hits(fresh, table, word), `${table} ${word}`);
      assert.ok(hits(old, table, word).length > 0, `${table} ${word}`);
    }
});

// Revision 9 history built through its own triggers: owner decisions on the first source, moved through states at given times
const rev9 = () => {
  const raw = create("old.db", REV9);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  const decided = (key: string) => {
    run(
      "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (1, ?, 'decision', 'do', ?, 'supported', 1, ?, ?)",
      key,
      key,
      now,
      sha256(key),
    );
    const id = Number((raw.prepare("select id from unit where key = ?").get(key) as { id: number }).id);
    run(
      "insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at) values (?, 1, 0, 3, 'states', 1, ?)",
      id,
      now,
    );
    run(
      "insert into unit_adoption (unit_id, route, source_id, span_start, span_end, run_id, added_at) values (?, 'owner_statement', 1, 0, 3, 1, ?)",
      id,
      now,
    );
    run(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, null, 'candidate', ?, 'r', 1)",
      id,
      now,
    );
    return id;
  };
  const move = (unit: number, from: string, to: string, at: string) =>
    run(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, ?, ?, ?, 'r', 1)",
      unit,
      from,
      to,
      at,
    );
  const link = (from: number, to: number) =>
    run(
      "insert into unit_link (from_unit, to_unit, kind, run_id, added_at) values (?, ?, 'supersedes', 1, ?)",
      from,
      to,
      now,
    );
  return { raw, decided, move, link };
};
const T1 = new Date("2026-09-21T00:00:00Z").toISOString();
const T2 = new Date("2026-09-22T00:00:00Z").toISOString();
const T3 = new Date("2026-09-23T00:00:00Z").toISOString();

test("migrating revision 9 restores the replacements history proves, dates them, marks what it cannot date, and judges every record", () => {
  const { raw, decided, move, link } = rev9();
  // In effect, through a chain: v3 replaced v2 at T2, which had replaced v1 at T1
  const v1 = decided("v1");
  const v2 = decided("v2");
  const v3 = decided("v3");
  move(v1, "candidate", "active", now);
  link(v2, v1);
  move(v2, "candidate", "active", T1);
  move(v1, "active", "superseded", T1);
  link(v3, v2);
  move(v3, "candidate", "active", T2);
  move(v2, "active", "superseded", T2);
  // Ended in the past: s replaced o at T1 and was withdrawn at T3, which brought o back at that moment (judged active again: its
  // evidence and the owner's adoption still stand)
  const o = decided("o");
  const s = decided("s");
  move(o, "candidate", "active", now);
  link(s, o);
  move(s, "candidate", "active", T1);
  move(o, "active", "superseded", T1);
  move(s, "active", "withdrawn", T3);
  // Undated: q was active before it meant to replace p, so no history says when its replacement took effect
  const p = decided("p");
  const q = decided("q");
  move(p, "candidate", "active", now);
  move(q, "candidate", "active", now);
  link(q, p);
  const said = migrate(raw);
  const rows = raw
    .prepare("select from_unit, to_unit, started_at, ended_at from unit_replacement order by from_unit")
    .all()
    .map((r) => ({ ...r }));
  const at = (id: number) => rows.find((r) => r.from_unit === id) as Record<string, unknown>;
  assert.deepEqual([at(v2).to_unit, at(v2).started_at, at(v2).ended_at], [v1, T1, null]);
  assert.deepEqual([at(v3).to_unit, at(v3).started_at, at(v3).ended_at], [v2, T2, null]);
  assert.deepEqual([at(s).to_unit, at(s).started_at, at(s).ended_at], [o, T1, T3]);
  // q now holds p's place, from this update; and its earlier history is marked as not recorded
  assert.equal(at(q).to_unit, p);
  assert.ok(String(at(q).started_at) > T3);
  assert.deepEqual(
    raw
      .prepare("select from_unit, to_unit from unit_replacement_gap")
      .all()
      .map((r) => [r.from_unit, r.to_unit]),
    [[q, p]],
  );
  const life = (id: number) =>
    (raw.prepare("select lifecycle from unit where id = ?").get(id) as { lifecycle: string }).lifecycle;
  assert.deepEqual([v1, v2, v3, o, s, p, q].map(life), [
    "superseded",
    "superseded",
    "active",
    "active",
    "withdrawn",
    "superseded",
    "active",
  ]);
  assert.match(said, /a replacement in effect, dated from when the record was last superseded: 2 rows/);
  assert.match(said, /a past replacement, proven by the withdrawal that ended it: 1 row/);
  assert.match(said, /an intent whose earlier effect is not recorded: 1 row/);
  assert.match(
    said,
    /judged again by revision 10: [^\n]*\n[\s\S]*q → p[^\n]*in effect from this update \(earlier history not recorded\)/,
  );
  assert.match(said, /p[^\n]*active → superseded: superseded by q/);
});

test("migrating revision 9 ends a replacement whose successor lost its adoption, and brings the replaced decision back", () => {
  const { raw, decided, move, link } = rev9();
  const old = decided("old");
  move(old, "candidate", "active", now);
  // The successor was replaced in turn, and then lost the words that adopted it: revision 9 left all three states as they were
  const found = decided("found");
  link(found, old);
  move(found, "candidate", "active", T1);
  move(old, "active", "superseded", T1);
  const last = decided("last");
  link(last, found);
  move(last, "candidate", "active", T2);
  move(found, "active", "superseded", T2);
  raw
    .prepare(
      "update unit_adoption set retracted_at = ?, retraction_reason = 'taken back', retraction_source_id = 1, retraction_span_start = 0, retraction_span_end = 3 where unit_id = ?",
    )
    .run(T3, found);
  const said = migrate(raw);
  assert.match(said, /found → old → replacement ended: /);
  assert.deepEqual(
    raw
      .prepare("select started_at, ended_at is not null as ended from unit_replacement where from_unit = ?")
      .all(found)
      .map((r) => ({ ...r })),
    [{ started_at: T1, ended: 1 }],
  );
  assert.equal(
    (raw.prepare("select lifecycle from unit where id = ?").get(old) as { lifecycle: string }).lifecycle,
    "active",
  );
});

test("migrating revision 9 stops, changing nothing, when a record means to replace more than one other", () => {
  const { raw, decided, link } = rev9();
  const a = decided("a");
  const b = decided("b");
  const c = decided("both");
  link(c, a);
  link(c, b);
  assert.throws(
    () => migrate(raw),
    (e: Error) =>
      /a record that means to replace more than one other: 1 row/.test(e.message) &&
      /both supersedes a, b|both supersedes b, a/.test(e.message) &&
      /still at revision 9/.test(e.message),
  );
  assert.equal((raw.prepare("pragma user_version").get() as { user_version: number }).user_version, 9);
});

test("migrating revision 9 dates a past replacement only from the successor that was in effect, not one withdrawn with it", () => {
  const { raw, decided, move, link } = rev9();
  const o = decided("o");
  const s = decided("s");
  raw
    .prepare(
      "insert into unit (project_id, key, kind, stance, text, extraction, unsourced, run_id, created_at, content_hash) values (1, 'q', 'decision', 'do', 'q', 'supported', 1, 1, ?, ?)",
    )
    .run(now, sha256("q"));
  const q = Number((raw.prepare("select id from unit where key = 'q'").get() as { id: number }).id);
  raw
    .prepare(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, null, 'candidate', ?, 'r', 1)",
    )
    .run(q, now);
  move(o, "candidate", "active", now);
  link(q, o);
  link(s, o);
  move(s, "candidate", "active", T1);
  move(o, "active", "superseded", T1);
  // One save withdraws both: q, never active, waited beside the place s held
  move(q, "candidate", "withdrawn", T2);
  move(s, "active", "withdrawn", T2);
  migrate(raw);
  assert.deepEqual(
    raw
      .prepare(
        "select from_unit, started_at, ended_at from unit_replacement where to_unit = ? order by from_unit",
      )
      .all(o)
      .map((r) => [r.from_unit, r.started_at, r.ended_at]),
    [[s, T1, T2]],
  );
});

test("migrating revision 9 pairs each restoration with the successor whose withdrawal caused it, even within one millisecond", () => {
  const { raw, decided, move, link } = rev9();
  const a = decided("a");
  const b = decided("b");
  const c = decided("c");
  move(a, "candidate", "active", now);
  link(b, a);
  move(b, "candidate", "active", T1);
  move(a, "active", "superseded", T1);
  // At one millisecond: b is withdrawn (bringing a back), then c replaces a and is withdrawn too
  move(b, "active", "withdrawn", T2);
  link(c, a);
  move(c, "candidate", "active", T2);
  move(a, "candidate", "superseded", T2);
  move(c, "active", "withdrawn", T2);
  migrate(raw);
  assert.deepEqual(
    raw
      .prepare(
        "select from_unit, started_at, ended_at from unit_replacement where to_unit = ? order by from_unit",
      )
      .all(a)
      .map((r) => [r.from_unit, r.started_at, r.ended_at]),
    [
      [b, T1, T2],
      [c, T2, T2],
    ],
  );
});

test("migrating revision 9 raises the revision of records whose replacement history it writes", () => {
  const { raw, decided, move, link } = rev9();
  const a = decided("ra");
  const b = decided("rb");
  move(a, "candidate", "active", now);
  link(b, a);
  move(b, "candidate", "active", T1);
  move(a, "active", "superseded", T1);
  const before = (id: number) =>
    Number((raw.prepare("select revision from unit where id = ?").get(id) as { revision: number }).revision);
  const [ra, rb] = [before(a), before(b)];
  migrate(raw);
  assert.ok(before(a) > ra && before(b) > rb, `${ra}→${before(a)}, ${rb}→${before(b)}`);
});

test("migrating revision 10 removes only harvest runs still running, says so, and keeps every other run, source, and call", () => {
  const raw = create("old.db", REV10);
  fill(raw);
  const run = (sql: string, ...args: (string | number | Buffer | null)[]) => raw.prepare(sql).run(...args);
  run(
    "insert into source (project_id, kind, artifact, external_id, revision, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed) values (1, 'pr_comment', 'pr:7', 'comment:1', 1, 'person', ?, ?, 'x', 1, ?, 1)",
    now,
    now,
    sha256("x"),
  );
  run(
    "insert into record_call (project_id, tool, host, caller_session, mode, called_at) values (1, 'harvest_begin', 'claude-code', 'e1', 'interactive', ?)",
    now,
  );
  const begun = (origin: string, target: string, status: string, draft: string) =>
    run(
      `insert into extraction_run (project_id, origin, target, status, draft_id, begin_call_id, started_at, finished_at) values (1, ?, ?, ?, ?, 1, ?, ${status === "saved" ? "?" : "null"})`,
      origin,
      target,
      status,
      draft,
      now,
      ...(status === "saved" ? [now] : []),
    );
  begun("harvest", "pr:7", "running", "h-running");
  begun("harvest", "pr:8", "running", "h-running-2");
  begun("harvest", "pr:7", "saved", "h-saved");
  begun("trace", "session:s1", "running", "t-running");
  begun("glean", "glean", "running", "g-running");
  const said = migrate(raw);
  const drafts = raw
    .prepare("select draft_id from extraction_run where draft_id is not null order by id")
    .all()
    .map((r) => r.draft_id);
  assert.deepEqual(drafts, ["h-saved", "t-running", "g-running"]);
  assert.equal(Number((raw.prepare("select count(*) as n from source").get() as { n: number }).n), 2);
  assert.equal(Number((raw.prepare("select count(*) as n from record_call").get() as { n: number }).n), 1);
  assert.match(said, /a harvest run still running, begun before its sources were kept: 2 rows/);
  assert.match(said, /run \d+ pr:7 begun [^\n]*removed; begin the harvest again/);
  assert.match(said, /run \d+ pr:8 begun /);
});

test("migrating revision 12 copies each withdrawal an answer caused to the one record of its save the reason names, and lists the rest", () => {
  const raw = create("old.db", REV12);
  const write = (sql: string, ...args: (string | number | Buffer | null)[]) =>
    Number(raw.prepare(sql).run(...args).lastInsertRowid);
  write("insert into project (key, name) values ('git:github.com/o/r', 'o/r')");
  const saved = (origin = "trace") =>
    write(
      "insert into extraction_run (project_id, origin, target, status, started_at) values (1, ?, 'session:s1', 'running', ?)",
      origin,
      now,
    );
  const record = (key: string, kind: string, by: number) => {
    const id = write(
      "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (1, ?, ?, ?, ?, 'supported', ?, ?, ?)",
      `trace:s1/${key}`,
      kind,
      kind === "decision" ? "do" : null,
      key,
      by,
      now,
      sha256(key),
    );
    write(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, null, 'candidate', ?, 'extracted', ?)",
      id,
      now,
      by,
    );
    return id;
  };
  const withdrawn = (unit: number, reason: string, by: number) =>
    write(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (?, 'candidate', 'withdrawn', ?, ?, ?)",
      unit,
      now,
      reason,
      by,
    );
  const earlier = saved();
  const closing = saved();
  const later = saved();
  const glean = saved("glean");
  const question = (key: string) => record(key, "question", earlier);
  const a = record("a", "decision", closing);
  // Keys that share a start, and one that reads as a pattern for another: neither is taken for the other
  const under = record("a_b", "finding", closing);
  const letter = record("axb", "finding", closing);
  const named = withdrawn(question("named"), "answered by trace:s1/a", closing);
  const older = withdrawn(question("older"), "answered by trace:s1/a (through trace:s1/named)", closing);
  const underscore = withdrawn(question("underscore"), "answered by trace:s1/a_b", closing);
  const plain = withdrawn(question("plain"), "answered by trace:s1/axb", closing);
  // The owner's withdrawal names no answer, and says so in its own words
  withdrawn(record("dropped", "finding", earlier), "withdrawn: answered by trace:s1/a", glean);
  // No row for these, and each is listed: no such record, a question as the answer, a record another run saved, a record that is no question
  withdrawn(question("unknown"), "answered by trace:s1/gone", closing);
  record("asking", "question", closing);
  withdrawn(question("by-question"), "answered by trace:s1/asking", closing);
  withdrawn(question("other-run"), "answered by trace:s1/a", later);
  withdrawn(record("not-asked", "finding", earlier), "answered by trace:s1/a", closing);
  // Two records of the save fit one reason (a key no save writes, since it holds a space): neither is picked
  record("a (through x)", "finding", closing);
  withdrawn(question("two-fit"), "answered by trace:s1/a (through x)", closing);
  const states = () =>
    raw
      .prepare(
        "select id, unit_id, from_state, to_state, at, reason, source_id, run_id, forget_id from unit_state order by id",
      )
      .all();
  const before = states();
  const revisions = () =>
    Object.fromEntries(
      (
        raw.prepare("select key, revision from unit order by id").all() as { key: string; revision: number }[]
      ).map((r) => [r.key.replace("trace:s1/", ""), Number(r.revision)]),
    );
  const revised = revisions();
  const said = migrate(raw);
  assert.deepEqual(
    raw
      .prepare("select state_id, answer_unit from unit_answer order by state_id")
      .all()
      .map((r) => ({ ...r })),
    [
      { state_id: named, answer_unit: a },
      { state_id: older, answer_unit: a },
      { state_id: underscore, answer_unit: under },
      { state_id: plain, answer_unit: letter },
    ],
  );
  assert.deepEqual(states(), before);
  // A copied row is a new relation of the question and of its answer: both revisions rise, once per row, and no other record's does
  const rose = Object.entries(revisions()).flatMap(([key, now]) =>
    now === revised[key] ? [] : [[key, now - (revised[key] ?? 0)]],
  );
  assert.deepEqual(rose.sort(), [
    ["a", 2],
    ["a_b", 1],
    ["axb", 1],
    ["named", 1],
    ["older", 1],
    ["plain", 1],
    ["underscore", 1],
  ]);
  assert.match(said, /Changed while migrating to revision 13: 5 rows/);
  for (const key of ["unknown", "by-question", "other-run", "not-asked", "two-fit"])
    assert.match(said, new RegExp(`trace:s1/${key} \\(state \\d+\\)`), key);
  for (const key of ["named", "older", "underscore", "plain", "dropped"])
    assert.doesNotMatch(said, new RegExp(`trace:s1/${key} `), key);
  assert.deepEqual(raw.prepare("pragma foreign_key_check").all(), []);
});

const HTTPS_KEY = "git:dev.azure.com/org/proj/_git/repo";
const SSH_KEY = "git:ssh.dev.azure.com/v3/Org/Proj/Repo";
const sql = (raw: DatabaseSync, text: string, ...args: (string | number | Buffer | null)[]) =>
  Number(raw.prepare(text).run(...args).lastInsertRowid);
const rows = (raw: DatabaseSync, text: string, ...args: (string | number)[]) =>
  raw
    .prepare(text)
    .all(...args)
    .map((r) => ({ ...r }));

/** One message of a session of the project, stored as capture stores it */
function say(raw: DatabaseSync, project: number, external: string, id: string, text: string): number {
  const session = sessionId(project, "claude-code", external);
  sql(
    raw,
    "insert into session (id, project_id, host, external_id, started_at) values (?, ?, 'claude-code', ?, ?) on conflict do nothing",
    session,
    project,
    external,
    now,
  );
  return sql(
    raw,
    "insert into source (project_id, kind, artifact, external_id, revision, session_id, turn_id, author_kind, created_at, available_at, captured_at, text, original_bytes, content_hash, indexed) values (?, 'session_message', ?, ?, 1, ?, 't1', 'owner', ?, ?, ?, ?, ?, ?, 1)",
    project,
    `session:${session}`,
    id,
    session,
    now,
    now,
    now,
    text,
    Buffer.byteLength(text),
    sha256(text),
  );
}

/** An active decision quoting and adopted by the source, saved by a trace of its session */
function decide(raw: DatabaseSync, project: number, external: string, source: number, key: string): number {
  const session = sessionId(project, "claude-code", external);
  const run = sql(
    raw,
    "insert into extraction_run (project_id, origin, target, session_id, status, started_at) values (?, 'trace', ?, ?, 'saved', ?)",
    project,
    `session:${session}`,
    session,
    now,
  );
  sql(raw, "insert into source_processing (source_id, run_id, outcome) values (?, ?, 'units')", source, run);
  const unit = sql(
    raw,
    "insert into unit (project_id, key, kind, stance, text, extraction, run_id, created_at, content_hash) values (?, ?, 'decision', 'do', 'Use SQLite', 'supported', ?, ?, ?)",
    project,
    key,
    run,
    now,
    sha256("Use SQLite"),
  );
  sql(
    raw,
    "insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at) values (?, ?, 0, 3, 'states', ?, ?)",
    unit,
    source,
    run,
    now,
  );
  sql(
    raw,
    "insert into unit_adoption (unit_id, route, source_id, span_start, span_end, run_id, added_at) values (?, 'owner_statement', ?, 0, 3, ?, ?)",
    unit,
    source,
    run,
    now,
  );
  for (const [from, to] of [
    [null, "candidate"],
    ["candidate", "active"],
  ] as const)
    sql(
      raw,
      "insert into unit_state (unit_id, from_state, to_state, at, reason, source_id, run_id) values (?, ?, ?, ?, 'found', ?, ?)",
      unit,
      from,
      to,
      now,
      source,
      run,
    );
  return unit;
}

const MERGE_TABLES = [
  "session",
  "source",
  "source_processing",
  "extraction_run",
  "unit",
  "unit_evidence",
  "unit_adoption",
  "unit_state",
  "edit_observation",
  "delivery",
  "source_forgotten",
  "work",
];
const tally = (raw: DatabaseSync) =>
  Object.fromEntries(MERGE_TABLES.map((t) => [t, rows(raw, `select count(*) as n from ${t}`)[0]?.n]));

test("migrating revision 14 merges two projects of one repository that both hold records, keeping every row", () => {
  const raw = create("old.db", REV14);
  addProject(raw, HTTPS_KEY, "org/proj/_git/repo");
  addProject(raw, SSH_KEY, "Org/Proj/Repo");
  addProject(raw, "git:github.com/o/r", "o/r");
  const a = say(raw, 1, "e1", "m1", "use apples");
  decide(raw, 1, "e1", a, "trace:e1/fruit");
  const b = say(raw, 2, "e2", "m2", "use bananas");
  const moved = decide(raw, 2, "e2", b, "trace:e2/fruit");
  say(raw, 2, "e3", "m3", "use cherries");
  say(raw, 3, "e4", "m4", "elsewhere");
  const old = sessionId(2, "claude-code", "e2");
  const moving = sessionId(1, "claude-code", "e1");
  sql(
    raw,
    "insert into edit_observation (session_id, path, via, observed_at) values (?, 'a.ts', 'tool', ?)",
    old,
    now,
  );
  sql(
    raw,
    "insert into delivery (session_id, event, outcome, at) values (?, 'prompt', 'nothing', ?)",
    old,
    now,
  );
  const batch = sql(raw, "insert into forget_batch (project_id, at) values (1, ?)", now);
  sql(
    raw,
    "insert into source_forgotten (source_id, project_id, artifact, kind, external_id, revision, content_hash, batch_id) values (900, 1, ?, 'session_message', 'gone', 1, ?, ?)",
    `session:${moving}`,
    sha256("gone"),
    batch,
  );
  const before = tally(raw);
  const said = migrate(raw);

  // Project 2 has more sessions, so it stays and takes the key
  assert.deepEqual(projects(raw), [
    { id: 2, key: HTTPS_KEY, name: "org/proj/repo", created_at: now },
    { id: 3, key: "git:github.com/o/r", name: "o/r", created_at: now },
  ]);
  assert.deepEqual(tally(raw), before);
  assert.deepEqual(raw.prepare("pragma foreign_key_check").all(), []);
  assert.deepEqual(
    rows(raw, "select id, external_id from session where project_id = 2 order by external_id"),
    ["e1", "e2", "e3"].map((e) => ({ id: sessionId(2, "claude-code", e), external_id: e })),
  );
  assert.deepEqual(rows(raw, "select distinct project_id from unit"), [{ project_id: 2 }]);
  assert.deepEqual(rows(raw, "select project_id, artifact from source_forgotten"), [
    { project_id: 2, artifact: `session:${sessionId(2, "claude-code", "e1")}` },
  ]);
  assert.deepEqual(rows(raw, "select lifecycle from unit where id = ?", moved), [{ lifecycle: "active" }]);
  assert.deepEqual(rows(raw, "select artifact from source where external_id = 'm1'"), [
    { artifact: `session:${sessionId(2, "claude-code", "e1")}` },
  ]);
  assert.deepEqual(rows(raw, "select rowid from source_fts where source_fts match 'apple'"), [{ rowid: a }]);
  assert.match(
    said,
    /project 1 git:dev\.azure\.com\/org\/proj\/_git\/repo \(1 session, 1 record\) → merged into project 2/,
  );
  assert.match(said, /project 2 git:ssh\.dev\.azure\.com\/v3\/Org\/Proj\/Repo → now git:dev\.azure\.com/);
  assert.deepEqual(definitions(raw), definitions(create("fresh.db", CURRENT)));

  // The same conversation sent again by capture finds its rows
  const capture = connectWriter("capture", path.join(dir, "old.db"));
  open.push(capture);
  capture
    .prepare(
      "insert into capture_session (id, project_id, host, external_id, started_at) values (?, 2, 'claude-code', 'e1', ?)",
    )
    .run(sessionId(2, "claude-code", "e1"), now);
  capture
    .prepare(
      "insert into capture_message (external_id, session_id, turn_id, speaker, created_at, captured_at, text, truncated, redacted, original_bytes, content_hash) values ('m1', ?, 't1', 'owner', ?, ?, 'use apples', 0, 0, 10, ?)",
    )
    .run(sessionId(2, "claude-code", "e1"), now, now, sha256("use apples"));
  assert.deepEqual(tally(raw), before);
});

test("migrating revision 14 joins a session two projects hold, and keeps both rows of a key they share", () => {
  const raw = create("old.db", REV14);
  addProject(raw, "git:gitlab.com/Team/Repo", "Team/Repo");
  addProject(raw, "git:altssh.gitlab.com/team/repo", "team/repo");
  const kept = say(raw, 1, "e1", "m1", "use apples");
  decide(raw, 1, "e1", kept, "glean:fruit");
  const copy = say(raw, 2, "e1", "m1", "use apples");
  const other = decide(raw, 2, "e1", copy, "glean:fruit");
  say(raw, 2, "e1", "m2", "use bananas");
  const ids = [1, 2].map((p) => sessionId(p, "claude-code", "e1")) as [string, string];
  raw.exec(
    `update session set started_at = '2026-01-01T00:00:00.000Z', branch = 'late' where id = '${ids[1]}'`,
  );
  for (const id of ids)
    sql(
      raw,
      "insert into edit_observation (session_id, turn_id, path, via, observed_at) values (?, 't1', 'a.ts', 'tool', ?)",
      id,
      now,
    );
  for (const [project, title, at] of [
    [1, "older", "2026-01-01T00:00:00.000Z"],
    [2, "newer", "2026-02-01T00:00:00.000Z"],
  ] as const)
    sql(
      raw,
      "insert into work (project_id, key, title, goal, current, status, updated_at) values (?, 'w', ?, 'g', 'c', 'active', ?)",
      project,
      title,
      at,
    );
  const excerpt = (project: number, text: string) =>
    sql(
      raw,
      "insert into source (project_id, kind, artifact, external_id, revision, author_kind, created_at, available_at, captured_at, text, original_bytes, content_hash, path, line_start, line_end, commit_sha, blob_sha, indexed) values (?, 'file_excerpt', 'file:a.ts', ?, 1, 'person', ?, ?, ?, ?, ?, ?, 'a.ts', 1, 1, ?, ?, 1)",
      project,
      `file:a.ts@b#${text.slice(0, 1)}`,
      now,
      now,
      now,
      text,
      Buffer.byteLength(text),
      sha256(text),
      "c".repeat(40),
      "b".repeat(40),
    );
  excerpt(1, "same");
  excerpt(2, "same");
  excerpt(1, "first");
  excerpt(2, "fresh");
  const said = migrate(raw);

  assert.deepEqual(projects(raw), [
    { id: 1, key: "git:gitlab.com/team/repo", name: "team/repo", created_at: now },
  ]);
  assert.deepEqual(rows(raw, "select id, started_at, branch from session"), [
    { id: ids[0], started_at: "2026-01-01T00:00:00.000Z", branch: "late" },
  ]);
  assert.deepEqual(rows(raw, "select external_id from source where session_id = ? order by id", ids[0]), [
    { external_id: "m1" },
    { external_id: "m2" },
  ]);
  // The record that quoted the second copy quotes the one that stays, and is still active
  assert.deepEqual(rows(raw, "select distinct source_id from unit_evidence where unit_id = ?", other), [
    { source_id: kept },
  ]);
  assert.deepEqual(rows(raw, "select key, lifecycle from unit order by id"), [
    { key: "glean:fruit", lifecycle: "active" },
    { key: "glean:fruit-2", lifecycle: "active" },
  ]);
  assert.deepEqual(rows(raw, "select count(*) as n from edit_observation"), [{ n: 1 }]);
  assert.deepEqual(rows(raw, "select key, title from work order by key"), [
    { key: "w", title: "newer" },
    { key: "w-2", title: "older" },
  ]);
  assert.deepEqual(rows(raw, "select text, revision from source where kind = 'file_excerpt' order by id"), [
    { text: "same", revision: 1 },
    { text: "first", revision: 1 },
    { text: "fresh", revision: 2 },
  ]);
  assert.deepEqual(rows(raw, "select rowid from source_fts where source_fts match 'apple'"), [
    { rowid: kept },
  ]);
  assert.deepEqual(raw.prepare("pragma foreign_key_check").all(), []);
  assert.match(said, /1 session, 1 message, 1 file excerpt, 1 edit of project 2 → kept once, in project 1/);
  assert.match(said, /source \d+ of project 2 → now a later revision/);
  assert.match(said, /record glean:fruit of project 2 → now glean:fruit-2/);
  assert.match(said, /work item w of project 1 → now w-2/);
});

test("migrating revision 14 names once the words forgotten in one of three projects that another still held", () => {
  const raw = create("old.db", REV14);
  addProject(raw, HTTPS_KEY, "org/proj/_git/repo");
  addProject(raw, SSH_KEY, "Org/Proj/Repo");
  const gone = say(raw, 1, "e1", "m1", "use apples");
  const left = say(raw, 2, "e1", "m1", "use apples");
  addProject(raw, "git:org.visualstudio.com/Proj/_git/Repo", "Proj/_git/Repo");
  say(raw, 3, "e2", "m2", "use bananas");
  const batch = sql(raw, "insert into forget_batch (project_id, at) values (1, ?)", now);
  sql(
    raw,
    "insert into source_forgotten (source_id, project_id, artifact, kind, external_id, revision, content_hash, batch_id) select id, project_id, artifact, kind, external_id, revision, content_hash, ? from source where id = ?",
    batch,
    gone,
  );
  sql(raw, "delete from source where id = ?", gone);
  const said = migrate(raw);
  assert.equal(
    said.match(new RegExp(`s${left} → still in project 1; forget it with .*forget`, "g"))?.length,
    1,
  );
  assert.deepEqual(rows(raw, "select id from source where external_id = 'm1'"), [{ id: left }]);
});

test("migrating revision 14 finds a record by the new name of a field both projects defined, and keeps a long work key usable", () => {
  const raw = create("old.db", REV14);
  addProject(raw, HTTPS_KEY, "org/proj/_git/repo");
  addProject(raw, SSH_KEY, "Org/Proj/Repo");
  const long = "w".repeat(64);
  const units = [1, 2].map((project) => {
    const source = say(raw, project, `e${project}`, `m${project}`, "use apples");
    const session = sessionId(project, "claude-code", `e${project}`);
    const run = sql(
      raw,
      "insert into extraction_run (project_id, origin, target, session_id, status, started_at) values (?, 'trace', ?, ?, 'saved', ?)",
      project,
      `session:${session}`,
      session,
      now,
    );
    const field = sql(
      raw,
      "insert into field_def (project_id, name, type, label, description, source_id, span_start, span_end, run_id, added_at) values (?, 'risk', 'text', 'Risk', 'd', ?, 0, 3, ?, ?)",
      project,
      source,
      run,
      now,
    );
    const unit = sql(
      raw,
      "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (?, ?, 'finding', 't', 'supported', ?, ?, ?)",
      project,
      `glean:u${project}`,
      run,
      now,
      sha256("t"),
    );
    sql(
      raw,
      "insert into unit_field (unit_id, field_def_id, value, source_id, span_start, span_end, run_id, added_at) values (?, ?, 'high', ?, 0, 3, ?, ?)",
      unit,
      field,
      source,
      run,
      now,
    );
    sql(
      raw,
      "insert into work (project_id, key, title, goal, current, status, updated_at) values (?, ?, 't', 'g', 'c', 'active', ?)",
      project,
      long,
      now,
    );
    return unit;
  });
  migrate(raw);
  assert.deepEqual(rows(raw, "select name from field_def order by id"), [
    { name: "risk" },
    { name: "risk_2" },
  ]);
  assert.deepEqual(rows(raw, `select rowid from unit_fts where unit_fts match '"risk_2"'`), [
    { rowid: units[1] },
  ]);
  assert.deepEqual(rows(raw, "select key from work order by id"), [
    { key: long },
    { key: `${"w".repeat(60)}-2` },
  ]);
});

test("migrating revision 14 stops, changing nothing, when two projects hold one message with different text", () => {
  const raw = create("old.db", REV14);
  addProject(raw, HTTPS_KEY, "org/proj/_git/repo");
  addProject(raw, SSH_KEY, "Org/Proj/Repo");
  say(raw, 1, "e1", "m1", "use apples");
  say(raw, 2, "e1", "m1", "use bananas");
  const before = [definitions(raw), projects(raw), tally(raw)];
  assert.throws(
    () => migrate(raw),
    (e: Error) =>
      /session e1: source 1 in project 1, source 2 in project 2/.test(e.message) &&
      /still at revision 14/.test(e.message),
  );
  assert.deepEqual([definitions(raw), projects(raw), tally(raw)], before);
  assert.deepEqual(rows(raw, "pragma user_version"), [{ user_version: 14 }]);
});
