// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { bindOwner, dbInit, inspect, migrate, reindex } from "../src/admin.ts";
import { connectWriter } from "../src/db-write.ts";
import { SCHEMA_REVISION } from "../src/db.ts";
import { packageVersionAt, ROOT } from "../src/plugin.ts";
import { fakeGhPath } from "./fake-gh.ts";
import { type Child, childEnv, runUntilSignal } from "./race.ts";
import { at, hash } from "./temp-db.ts";
import { tempDir, tmpEnv } from "./temp-dir.ts";

const signedOut = fakeGhPath();

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");
const tmp = () => tempDir("sphica-admin-");

/** Runs fn with admin output (console.log) silenced. */
async function quiet<T>(fn: () => T | Promise<T>): Promise<T> {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

test("sphica init creates the database in WAL mode with a version and leaves it alone the second time", async () => {
  const file = path.join(tmp(), "nested", "sphica.db");
  await quiet(() => dbInit(file));
  const raw = new DatabaseSync(file, { readOnly: true });
  assert.equal((raw.prepare("pragma journal_mode").get() as { journal_mode: string }).journal_mode, "wal");
  assert.equal(
    (raw.prepare("pragma user_version").get() as { user_version: number }).user_version,
    SCHEMA_REVISION,
  );
  raw.close();
  const w = connectWriter("owner", file);
  w.prepare("insert into project (key, name) values ('git:x/y', 'x/y')").run();
  w.close();
  await quiet(() => dbInit(file));
  const again = new DatabaseSync(file, { readOnly: true });
  assert.equal(
    (again.prepare("select count(*) as n from project").get() as { n: number }).n,
    1,
    "not recreated",
  );
  again.close();
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)).filter((f) => f.includes(".tmp")),
    [],
    "no temp file left",
  );
});

const INIT_CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "db-init-child.ts");

// Without hard links the database is placed by rename, which replaces whatever another init placed after this one looked
test("two inits creating the database at once without hard links: one creates it and its rows survive (race)", async (t) => {
  const home = fs.realpathSync(tmp());
  const file = path.join(home, "sphica.db");
  const signals = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-signals-"));
  t.mock.method(fs, "linkSync", () => {
    throw Object.assign(new Error("hard links are not supported"), { code: "EPERM" });
  });
  let child: Child | null = null;
  const rename = fs.renameSync;
  // Right before this init places its database, the other one runs to its own placing (or to the held lock)
  t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
    if (!child && String(to) === file) child = runUntilSignal(INIT_CHILD, [file], childEnv(home), signals);
    rename(from, to);
  });
  const log = console.log;
  console.log = () => {};
  let mine: string;
  try {
    dbInit(file);
    mine = "Created";
    const w = connectWriter("owner", file);
    w.prepare("insert into project (key, name) values ('git:example/parent', 'parent')").run();
    w.close();
  } catch (e) {
    mine = (e as Error).message;
  } finally {
    console.log = log;
    t.mock.restoreAll();
  }
  assert.ok(child, "this init never placed its database");
  const r = await (child as Child);
  assert.equal(r.code, 0, r.out);
  const theirs = /Created:/.test(r.out) ? "Created" : r.out;
  const outcomes = [mine, theirs];
  assert.equal(
    outcomes.filter((x) => x === "Created").length,
    1,
    `both or neither created it: ${outcomes.join(" / ")}`,
  );
  assert.match(outcomes.find((x) => x !== "Created") ?? "", /already exists/);
  const winner = outcomes[0] === "Created" ? "git:example/parent" : "git:example/child";
  const raw = new DatabaseSync(file, { readOnly: true });
  const keys = (raw.prepare("select key from project order by key").all() as { key: string }[]).map(
    (x) => x.key,
  );
  raw.close();
  assert.deepEqual(keys, [winner]);
  fs.rmSync(signals, { recursive: true, force: true });
});

// Even if two sphica init runs both see no database, the later one does not replace the first one's database, with its records, by an empty one.
test("sphica init does not replace a database placed just before it", async (t) => {
  const file = path.join(tmp(), "sphica.db");
  await quiet(() => dbInit(file));
  const w = connectWriter("owner", file);
  w.prepare("insert into project (key, name) values ('git:x/y', 'x/y')").run();
  w.close();
  // Reproduces the side that slipped past the existence check.
  t.mock.method(fs, "existsSync", (f: fs.PathLike) =>
    String(f) === file ? false : fs.statSync(f, { throwIfNoEntry: false }) !== undefined,
  );
  await assert.rejects(async () => quiet(() => dbInit(file)), /already exists/);
  t.mock.restoreAll();
  const raw = new DatabaseSync(file, { readOnly: true });
  assert.equal((raw.prepare("select count(*) as n from project").get() as { n: number }).n, 1);
  raw.close();
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)).filter((f) => f.includes(".tmp")),
    [],
  );
});

test("uses rename on file systems without hard links", async (t) => {
  const file = path.join(tmp(), "sphica.db");
  t.mock.method(fs, "linkSync", () => {
    throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
  });
  await quiet(() => dbInit(file));
  const raw = new DatabaseSync(file, { readOnly: true });
  assert.equal(
    (raw.prepare("pragma user_version").get() as { user_version: number }).user_version,
    SCHEMA_REVISION,
  );
  raw.close();
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)).filter((f) => f.includes(".tmp")),
    [],
  );
});

// If another app's database sits under the same name, do not break it by applying the schema on top.
test("sphica init does not overwrite a file that is not a Sphica database", async () => {
  const file = path.join(tmp(), "sphica.db");
  const raw = new DatabaseSync(file);
  raw.exec("create table mine (a)");
  raw.close();
  await assert.rejects(
    quiet(() => dbInit(file)),
    /is not a Sphica database/,
  );
});

test("sphica init leaves a database made by Sphica 0.4 or earlier unchanged and says to move it aside", async () => {
  const file = path.join(tmp(), "sphica.db");
  const raw = new DatabaseSync(file);
  raw.exec("create table project (id integer primary key); pragma user_version = 7");
  raw.close();
  const before = fs.readFileSync(file);
  await assert.rejects(
    quiet(() => dbInit(file)),
    /Sphica 0.4 or earlier.*Move it aside/,
  );
  assert.deepEqual(fs.readFileSync(file), before);
});

test("reindex rebuilds the full-text index and passes the doctor check", async () => {
  const file = path.join(tmp(), "sphica.db");
  await quiet(() => dbInit(file));
  const w = connectWriter("owner", file);
  w.exec("insert into project (key, name) values ('git:x/y', 'x/y')");
  w.prepare(
    "insert into session (id, project_id, host, external_id, started_at) values ('s', 1, 'codex', 's', ?)",
  ).run(at("2026-09-01T00:00:00Z"));
  w.prepare(
    "insert into source (project_id, kind, artifact, external_id, revision, session_id, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed) values (1, 'session_message', 'session:s', 'm', 1, 's', 'owner', ?, ?, '索引を作り直す', ?, ?, 1)",
  ).run(at("2026-09-01T00:00:00Z"), at("2026-09-01T00:00:00Z"), Buffer.byteLength("索引を作り直す"), hash());
  w.exec("insert into source_fts (source_fts) values ('delete-all')");
  const count = () =>
    (
      w.prepare("select count(*) as n from source_fts where source_fts match '\"索引\"'").get() as {
        n: number;
      }
    ).n;
  assert.equal(count(), 0);
  await quiet(() => reindex(file));
  assert.equal(count(), 1);
  w.close();
  const x = inspect(file);
  assert.equal(x.revision, SCHEMA_REVISION);
  assert.deepEqual(x.fts, { unit: null, source: null });
  assert.ok(x.bytes > 0);
});

// A copy of a deleted row in the file, which no table holds
test("reindex clears copies of deleted text from the file, and says so when another connection keeps it from finishing", async () => {
  const file = path.join(tmp(), "sphica.db");
  await quiet(() => dbInit(file));
  const secret = "zq-secret-7d41c9e2";
  const raw = new DatabaseSync(file);
  raw.exec("pragma secure_delete = off");
  raw.exec(`create table leftover (t); insert into leftover values ('${secret}'); drop table leftover`);
  raw.exec("pragma wal_checkpoint(TRUNCATE)");
  const inFiles = () =>
    [file, `${file}-wal`].some((f) => fs.existsSync(f) && fs.readFileSync(f).includes(secret));
  assert.equal(inFiles(), true);
  const said: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => said.push(a.join(" "));
  try {
    raw.exec("begin");
    raw.prepare("select count(*) from source").get();
    reindex(file);
    raw.exec("commit");
    assert.match(said.join("\n"), /Rebuilt the index/);
    assert.match(said.join("\n"), /another session.*deleted text may still be in the database file/);
    said.length = 0;
    reindex(file);
    assert.doesNotMatch(said.join("\n"), /may still be/);
  } finally {
    console.log = log;
    raw.close();
  }
  assert.equal(inFiles(), false);
  assert.deepEqual(inspect(file).fts, { unit: null, source: null });
});

// A reindex that fails midway leaves the index as it was instead of half rebuilt
test("reindex that fails rolls back and rethrows", async () => {
  const dir = tmp();
  const file = path.join(dir, "sphica.db");
  await quiet(() => dbInit(file));
  const raw = new DatabaseSync(file);
  raw.exec("drop table source_fts");
  raw.close();
  await assert.rejects(
    quiet(() => reindex(file)),
    /source_fts/,
  );
});

test("sphica init creates the database in .sphica under HOME", () => {
  const home = tmp();
  execFileSync(process.execPath, [CLI, "init"], {
    env: { ...tmpEnv(), PATH: signedOut, HOME: home, USERPROFILE: home },
    stdio: "ignore",
    timeout: 30_000,
  });
  assert.equal(inspect(path.join(home, ".sphica", "sphica.db")).revision, SCHEMA_REVISION);
});

// No aliases for old names. The old `sphica db init` and `sphica check` fail. (`sphica init --cwd <dir>` is valid again: it registers dir.)
test("old command forms are rejected and create no database", () => {
  for (const args of [
    ["db", "init"],
    ["check"],
    ["trace", "pending"],
    ["capture", "flush"],
    ["project", "list"],
  ]) {
    const home = tmp();
    const r = spawnSync(process.execPath, [CLI, ...args], {
      env: { ...tmpEnv(), PATH: signedOut, HOME: home, USERPROFILE: home },
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.notEqual(r.status, 0, `${args.join(" ")}: ${r.stdout}${r.stderr}`);
    assert.equal(fs.existsSync(path.join(home, ".sphica", "sphica.db")), false, args.join(" "));
  }
});

// A failure midway must not leave the first half committed without a version bump (running again would apply it twice).
test("a boxed command that fails prints its heading once and closes with Stopped", () => {
  const home = tmp();
  const r = spawnSync(process.execPath, [CLI, "doctor", "--reindex"], {
    env: { ...tmpEnv(), PATH: signedOut, HOME: home, USERPROFILE: home },
    encoding: "utf8",
    timeout: 30_000,
  });
  const out = `${r.stdout}${r.stderr}`;
  assert.notEqual(r.status, 0, out);
  assert.equal(out.split("\n").filter((l) => l === "sphica doctor --reindex").length, 1, out);
  assert.match(out, /^✗ Stopped$/m, out);
});

/** Runs the CLI with HOME set to home; the repo helpers below make the places init looks at. */
function cli(home: string, ...args: string[]) {
  return cliWith(signedOut, home, ...args);
}
function cliWith(PATH: string, home: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...tmpEnv(), PATH, HOME: home, USERPROFILE: home },
    encoding: "utf8",
    timeout: 60_000,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

/** A git repository with one commit, and an origin remote when given one */
function repoAt(dir: string, origin?: string): string {
  const repo = path.join(dir, "repo");
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "ignore" });
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  fs.writeFileSync(path.join(repo, "README.md"), "# Design\n\nWe keep one SQLite file.\n");
  git("add", ".");
  git("commit", "-qm", "first");
  if (origin) git("remote", "add", "origin", origin);
  return repo;
}

const projectKeys = (home: string): string[] =>
  (
    new DatabaseSync(path.join(home, ".sphica", "sphica.db"), { readOnly: true })
      .prepare("select key from project order by key")
      .all() as { key: string }[]
  ).map((r) => r.key);

test("sphica init in a repository with a remote creates the database and registers it once", () => {
  const home = tmp();
  const repo = repoAt(tmp(), "https://github.com/example/proj.git");
  const first = cli(home, "init", "--cwd", repo);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /registered/, first.out);
  assert.deepEqual(projectKeys(home), ["git:github.com/example/proj"]);
  const again = cli(home, "init", "--cwd", repo);
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /already registered/, again.out);
  assert.deepEqual(projectKeys(home), ["git:github.com/example/proj"]);
});

// A remote differing only in case names the same repository, so it registers one project
test("sphica init registers the normalized key for a mixed-case remote, and the same repository written otherwise is already registered", () => {
  const home = tmp();
  const mixed = repoAt(tmp(), "git@GitHub.com:Example/Proj.git");
  const first = cli(home, "init", "--cwd", mixed);
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /example\/proj registered \(git:github\.com\/example\/proj,/, first.out);
  const lower = repoAt(tmp(), "https://github.com/example/proj.git");
  const again = cli(home, "init", "--cwd", lower);
  assert.match(again.out, /already registered/, again.out);
  assert.deepEqual(projectKeys(home), ["git:github.com/example/proj"]);
});

// Without gh, or signed out, init still sets up; with gh it binds that account once and never adds a second one
test("sphica init binds the account gh is signed in to, and says why when it cannot", () => {
  const home = tmp();
  const out = cli(home, "init", "--cwd", tmp());
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /GitHub account not bound: gh api user failed/, out.out);
  const bound = cliWith(fakeGhPath({ id: 42, login: "hana" }), home, "init", "--cwd", tmp());
  assert.equal(bound.code, 0, bound.out);
  assert.match(bound.out, /GitHub account hana \(id 42\) bound as the owner/, bound.out);
  const again = cliWith(fakeGhPath({ id: 42, login: "hana" }), home, "init", "--cwd", tmp());
  assert.match(again.out, /hana \(id 42\) already bound/, again.out);
  const other = cliWith(fakeGhPath({ id: 7, login: "someone" }), home, "init", "--cwd", tmp());
  assert.equal(other.code, 0, other.out);
  assert.match(
    other.out,
    /signed in as someone \(id 7\), but hana \(id 42\) is bound as the owner; not added/,
    other.out,
  );
});

test("sphica init outside a repository only creates the database", () => {
  const home = tmp();
  const r = cli(home, "init", "--cwd", tmp());
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(projectKeys(home), []);
});

test("sphica init in a repository without a remote asks for --name and registers nothing", () => {
  const home = tmp();
  const repo = repoAt(tmp());
  const r = cli(home, "init", "--cwd", repo);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /sphica init --name <name>/, r.out);
  assert.deepEqual(projectKeys(home), []);
  const named = cli(home, "init", "--cwd", repo, "--name", "notes");
  assert.equal(named.code, 0, named.out);
  assert.deepEqual(projectKeys(home), ["local:notes"]);
  // A different name for the same place is refused, not silently swapped (records stay under the first key)
  const renamed = cli(home, "init", "--cwd", repo, "--name", "other");
  assert.notEqual(renamed.code, 0, renamed.out);
  assert.match(renamed.out, /notes/, renamed.out);
  assert.deepEqual(projectKeys(home), ["local:notes"]);
});

// A subdirectory of a named place belongs to it already. Writing the name again for the subdirectory would give the key two places,
// and harvest skips a project with two places on one machine
test("sphica init --name in a subdirectory of the named place changes nothing", () => {
  const home = tmp();
  const place = fs.realpathSync(tmp());
  fs.mkdirSync(path.join(place, "sub"));
  assert.equal(cli(home, "init", "--cwd", place, "--name", "notes").code, 0);
  const table = path.join(home, ".sphica", "projects.json");
  const before = fs.readFileSync(table, "utf8");
  const r = cli(home, "init", "--cwd", path.join(place, "sub"), "--name", "notes");
  assert.equal(r.code, 0, r.out);
  assert.equal(fs.readFileSync(table, "utf8"), before);
  assert.deepEqual(projectKeys(home), ["local:notes"]);
});

test("sphica init refuses a bad --name before creating anything", () => {
  for (const args of [["--name", "Bad Name"]]) {
    const home = tmp();
    const r = cli(home, "init", "--cwd", tmp(), ...args);
    assert.notEqual(r.code, 0, `${args.join(" ")}: ${r.out}`);
    assert.equal(fs.existsSync(path.join(home, ".sphica", "sphica.db")), false, args.join(" "));
  }
});

// A mistyped --cwd must not pass for a finished setup, and with --name it would register a directory that does not exist
test("sphica init refuses a --cwd that is not a directory before creating anything", () => {
  const file = path.join(tmp(), "file.txt");
  fs.writeFileSync(file, "");
  for (const cwd of [path.join(tmp(), "missing"), file]) {
    const home = tmp();
    const r = cli(home, "init", "--cwd", cwd, "--name", "notes");
    assert.notEqual(r.code, 0, `${cwd}: ${r.out}`);
    assert.match(r.out, /is not a directory/, r.out);
    assert.equal(fs.existsSync(path.join(home, ".sphica", "sphica.db")), false, cwd);
  }
});

test("doctor says stuck recordings are sent again after the next turn", () => {
  const home = tmp();
  cli(home, "init");
  fs.mkdirSync(path.join(home, ".sphica", "spool"), { recursive: true });
  fs.writeFileSync(path.join(home, ".sphica", "spool", "1.json"), "{}");
  fs.writeFileSync(
    path.join(home, ".sphica", "capture.json"),
    JSON.stringify({ error: "database is locked" }),
  );
  const r = cli(home, "doctor");
  assert.match(r.out, /sent again after the next turn/, r.out);
});

test("doctor counts live records that hold the same words", () => {
  const home = tmp();
  cli(home, "init");
  const raw = connectWriter("owner", path.join(home, ".sphica", "sphica.db"));
  raw.prepare("insert into project (key, name) values ('git:x/y', 'x/y')").run();
  raw
    .prepare(
      "insert into extraction_run (project_id, origin, target, status, started_at) values (1, 'trace', 'session:s', 'running', ?)",
    )
    .run(at("2026-09-01T00:00:00Z"));
  const unit = (key: string, words: number) =>
    raw
      .prepare(
        "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, ?, 'finding', ?, 'supported', 1, ?, ?)",
      )
      .run(key, key, at("2026-09-01T00:00:00Z"), hash(words));
  unit("a", 1);
  unit("b", 2);
  assert.doesNotMatch(cli(home, "doctor").out, /hold the same words/);
  unit("c", 1);
  raw.close();
  assert.match(cli(home, "doctor").out, /1 set of live records hold the same words/);
});

test("doctor does not count a migration's own run as an extraction", () => {
  const home = tmp();
  cli(home, "init");
  const file = path.join(home, ".sphica", "sphica.db");
  const raw = connectWriter("owner", file);
  raw.prepare("insert into project (key, name) values ('git:x/y', 'x/y')").run();
  const saved = (origin: string, target: string) =>
    raw
      .prepare(
        "insert into extraction_run (project_id, origin, target, status, started_at, finished_at) values (1, ?, ?, 'saved', ?, ?)",
      )
      .run(origin, target, at("2026-09-01T00:00:00Z"), at("2026-09-01T00:00:00Z"));
  saved("migration", "revision:5");
  assert.doesNotMatch(cli(home, "doctor").out, /last extraction/);
  saved("trace", "session:s");
  raw.close();
  assert.match(cli(home, "doctor").out, /last extraction/);
});

test("the owner's GitHub account is bound once; the same id again is kept, another is reported and not added", async () => {
  const file = path.join(tmp(), "sphica.db");
  await quiet(() => dbInit(file));
  const rows = () => {
    const raw = new DatabaseSync(file, { readOnly: true });
    try {
      return raw.prepare("select provider, external_id, login from owner_identity").all();
    } finally {
      raw.close();
    }
  };
  assert.deepEqual(bindOwner({ id: 42, login: "hana" }, file), { kind: "bound" });
  assert.deepEqual(bindOwner({ id: 42, login: "hana-renamed" }, file), { kind: "already" });
  assert.deepEqual(bindOwner({ id: 7, login: "someone" }, file), { kind: "other", id: "42", login: "hana" });
  assert.deepEqual(
    rows().map((r) => ({ ...r })),
    [{ provider: "github", external_id: "42", login: "hana" }],
  );
});

// storeItems treats every bound row as the owner, so any of them is already bound, not another account
test("an id bound in any row counts as already bound", async () => {
  const file = path.join(tmp(), "sphica.db");
  await quiet(() => dbInit(file));
  const raw = new DatabaseSync(file);
  const bind = raw.prepare(
    "insert into owner_identity (provider, external_id, login, bound_at) values ('github', ?, 'x', ?)",
  );
  bind.run("42", at("2026-01-01T00:00:00Z"));
  bind.run("7", at("2026-02-01T00:00:00Z"));
  raw.close();
  assert.deepEqual(bindOwner({ id: 7, login: "x" }, file), { kind: "already" });
  assert.deepEqual(bindOwner({ id: 9, login: "y" }, file), { kind: "other", id: "42", login: "x" });
});

test("a database of another revision is not bound", async () => {
  const file = path.join(tmp(), "sphica.db");
  await quiet(() => dbInit(file));
  const raw = new DatabaseSync(file);
  raw.exec(`pragma user_version = ${SCHEMA_REVISION + 1}`);
  raw.close();
  assert.deepEqual(bindOwner({ id: 42, login: "hana" }, file), {
    kind: "skipped",
    revision: SCHEMA_REVISION + 1,
  });
  const look = new DatabaseSync(file, { readOnly: true });
  assert.equal((look.prepare("select count(*) as n from owner_identity").get() as { n: number }).n, 0);
  look.close();
});

const REV1 = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "schema-rev1.sql"),
  "utf8",
);

/** A revision 1 database with one project, as 0.5.7 made it. */
function revision1(file: string): void {
  const raw = connectWriter("owner", file, true);
  raw.exec("pragma journal_mode = wal");
  raw.exec(REV1);
  const t = at("2026-09-01T00:00:00Z");
  raw.prepare("insert into project (key, name) values ('git:x/y', 'x/y')").run();
  raw
    .prepare(
      "insert into session (id, project_id, host, external_id, started_at) values ('s', 1, 'codex', 'e', ?)",
    )
    .run(t);
  raw
    .prepare(
      "insert into source (project_id, kind, artifact, external_id, revision, session_id, author_kind, created_at, captured_at, text, original_bytes, content_hash, indexed) values (1, 'session_message', 'session:s', 'm', 1, 's', 'owner', ?, ?, 'found it', 8, ?, 1)",
    )
    .run(t, t, hash());
  raw
    .prepare(
      "insert into extraction_run (project_id, origin, target, status, started_at) values (1, 'trace', 'session:s', 'saved', ?)",
    )
    .run(t);
  raw
    .prepare(
      "insert into unit (project_id, key, kind, text, extraction, run_id, created_at, content_hash) values (1, 'k', 'finding', 'found', 'supported', 1, ?, ?)",
    )
    .run(t, hash(1));
  raw
    .prepare(
      "insert into unit_evidence (unit_id, source_id, span_start, span_end, role, run_id, added_at) values (1, 1, 0, 5, 'states', 1, ?)",
    )
    .run(t);
  raw
    .prepare(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, run_id) values (1, null, 'candidate', ?, 'r', 1)",
    )
    .run(t);
  raw
    .prepare(
      "insert into unit_state (unit_id, from_state, to_state, at, reason, source_id, run_id) values (1, 'candidate', 'active', ?, 'r', 1, 1)",
    )
    .run(t);
  raw.close();
}
const RECORDS = ["project", "session", "source", "unit", "unit_evidence", "unit_state"];
const revisionOf = (file: string) => {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    return (raw.prepare("pragma user_version").get() as { user_version: number }).user_version;
  } finally {
    raw.close();
  }
};

test("sphica init migrates a revision 1 database in place and keeps its records", async () => {
  const file = path.join(tmp(), "sphica.db");
  revision1(file);
  assert.throws(
    () => connectWriter("ingest", file),
    new RegExp(
      `Run \`npm i -g sphica@${packageVersionAt(ROOT)?.replaceAll(".", "\\.")}\`, then \`sphica init\` to migrate it`,
    ),
  );
  const said: string[] = [];
  const log = console.log;
  console.log = (t: string) => said.push(t);
  try {
    dbInit(file);
  } finally {
    console.log = log;
  }
  assert.match(said.join("\n"), new RegExp(`Migrated: .* \\(revision 1 → ${SCHEMA_REVISION}\\)`));
  assert.equal(revisionOf(file), SCHEMA_REVISION);
  const raw = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual(
    RECORDS.map((t) => Number((raw.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n)),
    [1, 1, 1, 1, 1, 2],
  );
  assert.equal(
    (raw.prepare("select lifecycle from unit").get() as { lifecycle: string }).lifecycle,
    "active",
  );
  raw.close();
  // Running it again changes nothing
  assert.equal(migrate(file), SCHEMA_REVISION);
});

test("a migration that would leave a broken reference changes nothing", () => {
  const file = path.join(tmp(), "sphica.db");
  revision1(file);
  const raw = connectWriter("owner", file);
  raw.exec("pragma foreign_keys = off");
  raw
    .prepare(
      "insert into session (id, project_id, host, external_id, started_at) values ('orphan', 99, 'codex', 'orphan', ?)",
    )
    .run(at("2026-09-01T00:00:00Z"));
  raw.close();
  assert.throws(() => migrate(file), /left 1 broken reference; nothing was changed/);
  assert.equal(revisionOf(file), 1);
  const look = new DatabaseSync(file, { readOnly: true });
  assert.equal(look.prepare("select 1 from sqlite_schema where name = 'forget_batch'").get(), undefined);
  look.close();
});

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "db", "migrations");
/** Completed backups in the database's backups/ directory, oldest first. */
const backups = (file: string) => {
  const dir = path.join(path.dirname(file), "backups");
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};

// A migration can commit its first steps and then fail. The copy made before the first step is what the owner restores.
test("a migration that fails after committing a step leaves a backup at the old revision that restores every row", async () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  // A row still only in the WAL (a session holds the database open and nothing has checkpointed) belongs in the backup too
  const held = connectWriter("owner", file);
  held.exec("pragma wal_autocheckpoint = 0");
  held.prepare("insert into project (key, name) values ('git:a/b', 'a/b')").run();
  const migrations = path.join(home, "migrations");
  fs.mkdirSync(migrations);
  fs.copyFileSync(path.join(MIGRATIONS, "0002.sql"), path.join(migrations, "0002.sql"));
  fs.writeFileSync(path.join(migrations, "0003.sql"), "select * from no_such_table;\n");
  const said: string[] = [];
  const log = console.log;
  console.log = (t: string) => said.push(t);
  let error: Error | null = null;
  try {
    migrate(file, migrations);
  } catch (e) {
    error = e as Error;
  } finally {
    console.log = log;
  }
  held.close();
  assert.ok(error, "the broken migration fails");
  assert.equal(revisionOf(file), 2, "the first step was committed");
  const [backup, ...rest] = backups(file);
  assert.deepEqual(rest, []);
  assert.match(backup ?? "", /^sphica\.rev1\.\d{8}T\d{9}Z\.\d+\.db$/);
  const copy = path.join(home, "backups", backup ?? "");
  assert.match(said.join("\n"), new RegExp(`Backed up: .*${backup?.replaceAll(".", "\\.")}`));
  assert.ok(error.message.includes(copy), error.message);
  assert.match(error.message, /is now at revision 2 /);
  assert.match(error.message, /sphica\.db-wal/);
  // Restore as the message says: move the database and its WAL files aside, then copy the backup into place
  for (const f of [file, `${file}-wal`, `${file}-shm`]) if (fs.existsSync(f)) fs.renameSync(f, `${f}.broken`);
  fs.copyFileSync(copy, file);
  assert.equal(revisionOf(file), 1);
  const raw = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual(
    RECORDS.map((t) => Number((raw.prepare(`select count(*) as n from ${t}`).get() as { n: number }).n)),
    [2, 1, 1, 1, 1, 2],
  );
  // Restored, it is in WAL mode like the original, so readers do not block writers
  assert.equal((raw.prepare("pragma journal_mode").get() as { journal_mode: string }).journal_mode, "wal");
  raw.close();
});

// SPHICA_DB can put two databases in one directory: each one's backups carry its own name, and pruning one never touches the other's
test("backups are named after their database, and pruning leaves another database's backups alone", async () => {
  const home = tmp();
  const file = path.join(home, "work.db");
  revision1(file);
  const dir = path.join(home, "backups");
  fs.mkdirSync(dir);
  const others = [1, 2, 3].map((d) => `sphica.rev1.2099010${d}T000000000Z.${d}.db`);
  for (const name of others) fs.writeFileSync(path.join(dir, name), "");
  await quiet(() => migrate(file));
  const left = backups(file);
  for (const name of others) assert.ok(left.includes(name), name);
  assert.equal(left.filter((f) => /^work\.rev1\.\d{8}T\d{9}Z\.\d+\.db$/.test(f)).length, 1);
});

test("a successful migration keeps the three newest backups and leaves another run's partial file alone", async () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const dir = path.join(home, "backups");
  fs.mkdirSync(dir);
  const old = [
    "sphica.rev1.20260901T000000000Z.10.db",
    "sphica.rev3.20260902T000000000Z.11.db",
    "sphica.rev2.20260903T000000000Z.12.db",
  ];
  for (const name of old) fs.writeFileSync(path.join(dir, name), "");
  const partial = "sphica.rev1.20260904T000000000Z.13.db.partial";
  fs.writeFileSync(path.join(dir, partial), "");
  fs.writeFileSync(path.join(dir, "notes.txt"), "");
  await quiet(() => migrate(file));
  const left = backups(file);
  const made = left.filter((f) => !old.includes(f) && f !== partial && f !== "notes.txt");
  assert.equal(made.length, 1);
  assert.deepEqual(
    left.filter((f) => f !== made[0]),
    ["notes.txt", partial, old[1], old[2]].sort(),
  );
  // Nothing to migrate makes no backup
  await quiet(() => migrate(file));
  assert.deepEqual(backups(file), left);
  assert.equal(revisionOf(path.join(dir, made[0] ?? "")), 1);
});

// The backup was made and every step committed: a backups/ directory that cannot even be listed leaves pruning for later, not a failed init
test("a backups directory that cannot be listed does not fail a finished migration", async () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const dir = path.join(home, "backups");
  fs.mkdirSync(dir);
  fs.chmodSync(dir, 0o300);
  try {
    await quiet(() => migrate(file));
    assert.equal(revisionOf(file), SCHEMA_REVISION);
  } finally {
    fs.chmodSync(dir, 0o700);
  }
  assert.equal(backups(file).length, 1);
});

test("pruning keeps this run's backup even when older ones carry later times, and a backup it cannot remove does not fail init", async () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const dir = path.join(home, "backups");
  fs.mkdirSync(dir);
  // A clock that moved back: three completed backups look newer than the one this run makes
  const later = [1, 2, 3].map((d) => `sphica.rev1.2099010${d}T000000000Z.${d}.db`);
  for (const name of later) fs.writeFileSync(path.join(dir, name), "");
  // One that cannot be removed (a directory stands in for a file another process holds open on Windows)
  const stuck = "sphica.rev1.20200101T000000000Z.9.db";
  fs.mkdirSync(path.join(dir, stuck));
  await quiet(() => migrate(file));
  assert.equal(revisionOf(file), SCHEMA_REVISION);
  const left = backups(file);
  const made = left.filter((f) => ![...later, stuck].includes(f));
  assert.equal(made.length, 1, "this run's backup is kept");
  assert.equal(revisionOf(path.join(dir, made[0] ?? "")), 1);
  assert.ok(left.includes(stuck));
});

// Another connection holds the write lock past the busy timeout: the first step never starts, so there is nothing to go back to
test("sphica init that cannot take the write lock says no step was committed and removes the backup it made", () => {
  const home = tmp();
  const file = path.join(home, ".sphica", "sphica.db");
  fs.mkdirSync(path.join(home, ".sphica", "backups"), { recursive: true });
  revision1(file);
  const old = [1, 2, 3].map((d) => `sphica.rev1.2026090${d}T000000000Z.${d}.db`);
  for (const name of old) fs.writeFileSync(path.join(home, ".sphica", "backups", name), "");
  const held = connectWriter("owner", file);
  held.exec("begin immediate");
  let r: ReturnType<typeof cli>;
  try {
    r = cli(home, "init");
  } finally {
    held.exec("rollback");
    held.close();
  }
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /Backed up: [\s\S]*No migration step was committed/, r.out);
  assert.match(r.out, /still at revision 1,/, r.out);
  assert.match(r.out, /the backup made for this run was removed/, r.out);
  assert.match(r.out, /Run `sphica init` again when it has finished/, r.out);
  assert.doesNotMatch(r.out, /To go back to it/, r.out);
  assert.equal(revisionOf(file), 1);
  assert.deepEqual(backups(file), old, "failing again and again adds no backup and removes no older one");
  const again = cli(home, "init");
  assert.equal(again.code, 0, again.out);
  assert.equal(revisionOf(file), SCHEMA_REVISION);
});

test("a missing migration script says to reinstall, not to move the database or restore a backup", () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const empty = path.join(home, "migrations");
  fs.mkdirSync(empty);
  let error: Error | null = null;
  const log = console.log;
  console.log = () => {};
  try {
    migrate(file, empty);
  } catch (e) {
    error = e as Error;
  } finally {
    console.log = log;
  }
  assert.ok(error);
  assert.match(error.message, /no migration script for revision 2 /);
  assert.ok(error.message.includes(path.join(empty, "0002.sql")), error.message);
  assert.match(error.message, /Reinstall sphica \(`npm i -g sphica@\d+\.\d+\.\d+`\)/);
  assert.match(error.message, /No migration step was committed/);
  assert.doesNotMatch(error.message, /Move the database aside|To go back to it|when it has finished/);
  assert.equal(revisionOf(file), 1);
  assert.deepEqual(backups(file), []);
});

/** The shipped migrations copied into dir, so a test can add a check script or extend a step. */
function copiedMigrations(dir: string): string {
  fs.mkdirSync(dir);
  for (const f of fs.readdirSync(MIGRATIONS)) fs.copyFileSync(path.join(MIGRATIONS, f), path.join(dir, f));
  return dir;
}

test("a migration's check script that lists rows stops the migration, names every row, and changes nothing", () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const migrations = copiedMigrations(path.join(home, "migrations"));
  fs.writeFileSync(
    path.join(migrations, "0002.check.sql"),
    `create temp table sphica_migration_stop (rule text, item text);
     insert into sphica_migration_stop select 'a project Sphica did not register', 'project ' || id || char(10) || 'forged line' from project;
     insert into sphica_migration_stop values ('a second rule', 'unit 1'), ('a second rule', 'unit 2');`,
  );
  let error: Error | null = null;
  const log = console.log;
  console.log = () => {};
  try {
    migrate(file, migrations);
  } catch (e) {
    error = e as Error;
  } finally {
    console.log = log;
  }
  assert.ok(error, "the migration stops");
  assert.match(error.message, /has 3 rows that revision 2 cannot take/);
  assert.match(error.message, /No migration step was committed: the database is still at revision 1/);
  assert.deepEqual(error.message.split("\n").slice(1), [
    "a project Sphica did not register: 1 row",
    "  project 1 forged line",
    "a second rule: 2 rows",
    "  unit 1",
    "  unit 2",
  ]);
  assert.equal(revisionOf(file), 1);
  assert.deepEqual(backups(file), [], "the backup made for this run is removed");
  const look = new DatabaseSync(file, { readOnly: true });
  assert.equal(look.prepare("select 1 from sqlite_schema where name = 'forget_batch'").get(), undefined);
  look.close();
});

test("rows a migration repairs are all printed after it commits, one line each", () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const migrations = copiedMigrations(path.join(home, "migrations"));
  fs.appendFileSync(
    path.join(migrations, "0002.sql"),
    `create temp table sphica_migration_note (rule text, item text, action text);
     insert into sphica_migration_note values ('end before start', 'run 1', 'finished_at set to started_at'),
       ('end before start', 'run 2' || char(10) || 'forged', 'finished_at set to started_at'), ('a duplicate', 'anchor 7', 'removed');`,
  );
  // The check runs before its step: one that ran after would see the table the step creates, and stop
  fs.writeFileSync(
    path.join(migrations, "0002.check.sql"),
    `create temp table sphica_migration_stop (rule text, item text);
     insert into sphica_migration_stop select 'the check ran after the step', name from sqlite_schema where name = 'forget_batch';`,
  );
  const said: string[] = [];
  const log = console.log;
  console.log = (t: string) => said.push(t);
  try {
    assert.equal(migrate(file, migrations), 1);
  } finally {
    console.log = log;
  }
  assert.equal(revisionOf(file), SCHEMA_REVISION);
  const after = new DatabaseSync(file, { readOnly: true });
  assert.ok(after.prepare("select 1 from sqlite_schema where name = 'forget_batch'").get());
  assert.ok(
    after.prepare("select 1 from sqlite_schema where name = 'sqlite_stat1'").get(),
    "a finished migration refreshes the planner's statistics",
  );
  after.close();
  const note = said.find((s) => s.includes("Changed while migrating")) ?? "";
  assert.deepEqual(
    note.split("\n").map((l) => l.trim()),
    [
      "Changed while migrating to revision 2: 3 rows (the backup keeps them as they were)",
      "a duplicate: 1 row",
      "anchor 7 → removed",
      "end before start: 2 rows",
      "run 1 → finished_at set to started_at",
      "run 2 forged → finished_at set to started_at",
    ],
  );
  // The note table is read and dropped inside the step, so a later step starts without it
  assert.equal(said.filter((s) => s.includes("Changed while migrating")).length, 1);
});

test("a check that stops after an earlier step committed lists its rows and says how to go back", () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const migrations = copiedMigrations(path.join(home, "migrations"));
  fs.writeFileSync(
    path.join(migrations, "0003.check.sql"),
    `create temp table sphica_migration_stop (rule text, item text);
     insert into sphica_migration_stop values ('a row revision 3 cannot take', 'unit 1');`,
  );
  let error: Error | null = null;
  const log = console.log;
  console.log = () => {};
  try {
    migrate(file, migrations);
  } catch (e) {
    error = e as Error;
  } finally {
    console.log = log;
  }
  assert.ok(error, "the migration stops");
  assert.equal(revisionOf(file), 2, "the first step stays committed");
  const [backup] = backups(file);
  assert.ok(backup, "the backup is kept");
  assert.match(error.message, /is now at revision 2 /);
  assert.ok(error.message.includes(path.join(home, "backups", backup)), error.message);
  assert.deepEqual(error.message.split("\n").slice(1), ["a row revision 3 cannot take: 1 row", "  unit 1"]);
});

// The list is built while the write lock is held, so it must not slow down faster than the rows grow
test("a check that stops on many rows of one rule lists them all without holding the lock for seconds", () => {
  const home = tmp();
  const file = path.join(home, "sphica.db");
  revision1(file);
  const migrations = copiedMigrations(path.join(home, "migrations"));
  fs.writeFileSync(
    path.join(migrations, "0002.check.sql"),
    `create temp table sphica_migration_stop (rule text, item text);
     with recursive n(i) as (select 1 union all select i + 1 from n where i < 100000)
     insert into sphica_migration_stop select 'one rule', 'row ' || i from n;`,
  );
  let error: Error | null = null;
  const log = console.log;
  console.log = () => {};
  const started = performance.now();
  try {
    migrate(file, migrations);
  } catch (e) {
    error = e as Error;
  } finally {
    console.log = log;
  }
  const took = performance.now() - started;
  assert.ok(error, "the migration stops");
  const lines = error.message.split("\n");
  assert.equal(lines.length, 100002);
  assert.equal(lines[1], "one rule: 100000 rows");
  assert.equal(lines.at(-1), "  row 100000");
  assert.ok(took < 3000, `took ${Math.round(took)} ms`);
});
