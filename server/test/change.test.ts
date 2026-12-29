// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The records behind a branch, on real SQLite and a real git repository: which files the branch changed, which records are tied to them,
// and pages that neither lose nor repeat a record.
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { branchChange, CHANGE_LIMITS, type Change, changeCursor, changeOverview } from "../src/change.ts";
import { inTransaction } from "../src/db.ts";
import { checkRecord, saveRecord, type Target } from "../src/record.ts";
import { READ_BUDGET } from "../src/reply-budget.ts";
import { bytes } from "../src/text.ts";
import { openRun } from "../src/trace.ts";
import {
  aiDecided,
  manyAdopted,
  message,
  plan,
  project,
  statements,
  type TempDb,
  tempDb,
} from "./temp-db.ts";
import { tmpEnv } from "./temp-dir.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" },
  }).trim();
const put = (root: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const commit = (root: string, message: string) => {
  git(root, "add", "-A");
  git(root, "commit", "-qm", message);
  return git(root, "rev-parse", "HEAD");
};

/** A clone on a branch of its own, with origin/HEAD set as a clone sets it */
function clone(run: (repo: string, origin: string) => void | Promise<void>) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-change-"));
  const origin = path.join(base, "origin");
  const repo = path.join(base, "repo");
  fs.mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  put(origin, "src/a.ts", "export const a = 1;\n".repeat(20));
  put(origin, "src/b.ts", "b\n");
  commit(origin, "first");
  git(base, "clone", "-q", origin, repo);
  git(repo, "switch", "-qc", "feat");
  const clean = () => fs.rmSync(base, { recursive: true, force: true });
  return Promise.resolve()
    .then(() => run(repo, origin))
    .finally(clean);
}
const changed = (repo: string): Change => {
  const c = branchChange(repo);
  assert.ok(!("error" in c), JSON.stringify(c));
  return c;
};

test("the branch's files are those its commits changed, a renamed one under both names, and nothing uncommitted", () =>
  clone((repo) => {
    assert.deepEqual(changed(repo).paths, []);
    fs.renameSync(path.join(repo, "src/a.ts"), path.join(repo, "src/new name.ts"));
    put(repo, "src/図.ts", "x\n");
    commit(repo, "work");
    put(repo, "src/b.ts", "not committed\n");
    assert.deepEqual(changed(repo).paths.toSorted(), ["src/a.ts", "src/new name.ts", "src/図.ts"].toSorted());
  }));

test("after main is merged in, only the branch's own files count", () =>
  clone((repo, origin) => {
    put(repo, "src/mine.ts", "x\n");
    commit(repo, "mine");
    put(origin, "src/theirs.ts", "y\n");
    commit(origin, "theirs");
    git(repo, "fetch", "-q");
    git(repo, "merge", "-q", "--no-edit", "origin/main");
    assert.deepEqual(changed(repo).paths, ["src/mine.ts"]);
  }));

test("a branch that cannot be compared says why instead of showing no records", () =>
  clone((repo) => {
    const why = (dir: string) => {
      const c = branchChange(dir);
      return "error" in c ? c.error : JSON.stringify(c);
    };
    git(repo, "remote", "set-head", "origin", "--delete");
    // A local branch of that name is not the remote's
    git(repo, "update-ref", "refs/heads/origin/HEAD", "HEAD");
    assert.match(why(repo), /could not be read: origin\/HEAD is not set here/);
    git(repo, "remote", "set-head", "origin", "main");
    git(repo, "switch", "-q", "--orphan", "alone");
    assert.match(why(repo), /could not be read: no commit is checked out/);
    put(repo, "z", "z\n");
    commit(repo, "alone");
    assert.match(why(repo), /shares no commit with origin\/HEAD/);
  }));

const change = (paths: string[], head = "b".repeat(40)): Change => ({
  base: "a".repeat(40),
  head,
  paths,
});
async function save(db: TempDb, p: number, units: unknown[]) {
  const t: Target = {
    projectId: p,
    origin: "trace",
    prefix: "trace:ext-s1/",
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
const on = (file: string, role = "applies_to") => ({ path: file, role });
const unit = (key: string, source: number, anchors: object[], extra: object = {}) => ({
  key,
  kind: "decision",
  stance: "do",
  text: `Record ${key}`,
  evidence: [{ source: `s${source}`, quote: "Yes.", role: "states" }],
  adoption: [{ source: `s${source}`, quote: "Yes." }],
  anchors,
  ...extra,
});
const deadEnd = (key: string, source: number, anchors: object[]) =>
  unit(key, source, anchors, { kind: "dead_end", stance: undefined, adoption: [] });
async function page(db: TempDb, p: number, c: Change, after?: string) {
  const r = await changeOverview(db.reader, p, c, after);
  assert.ok("text" in r, JSON.stringify(r));
  assert.ok(bytes(r.text) <= READ_BUDGET, `${bytes(r.text)} bytes`);
  return r.text;
}
const keys = (text: string) => [...text.matchAll(/^### trace:ext-s1\/(\S+) /gm)].map((m) => m[1]);

test("candidates are what is in effect at a changed file, what only cites one is apart, and the rest is counted", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    const s = message(db, p, { id: "a", text: "Yes." });
    await save(db, p, [
      unit("made", s, [on("src/a.ts"), on("src/b.ts"), on("src/c.ts", "evidence")]),
      unit("cites", s, [on("src/a.ts", "evidence"), on("src/other.ts")]),
      unit("elsewhere", s, [on("src/other.ts")]),
      unit("rule", s, [on("src/a.ts")], { kind: "constraint", stance: "dont" }),
      unit("idea", s, [on("src/a.ts")], { adoption: [] }),
      unit("anywhere", s, []),
      deadEnd("tried", s, [on("src/b.ts", "evidence")]),
      deadEnd("tried-anywhere", s, []),
    ]);
    await save(db, p, [unit("newer", s, [on("src/a.ts")], { supersedes: "trace:ext-s1/rule" })]);
    aiDecided(db, p, "by-ai", "An AI chose this", "src/a.ts");
    const text = await page(db, p, change(["src/a.ts", "src/b.ts", "src/c.ts"]));
    assert.deepEqual(keys(text), ["by-ai", "newer", "made", "tried", "cites"]);
    assert.match(text, /^## Decisions and constraints made for a changed file \(3\)$/m);
    assert.match(
      text,
      /### trace:ext-s1\/made \(u\d+\): decision do, the owner's decision, saved \d{4}-\d\d-\d\d\nText: Record made\nFiles: "src\/a\.ts", "src\/b\.ts"\n/,
    );
    assert.match(
      text,
      /### trace:ext-s1\/tried \(u\d+\): dead_end, saved [\d-]+\nText: Record tried\nFiles: "src\/b\.ts"\n/,
    );
    assert.match(text, /Tied to no file, so not listed: 1 decision, 1 dead end\./);
    assert.match(
      text,
      /by-ai \(u\d+\): decision do, decided by an AI[\s\S]*A record marked decided by an AI/,
    );
    assert.match(text, /\nComplete\.$/);
    // Another project's records and a file no record names
    assert.match(await page(db, project(db, "git:x/y", "x/y"), change(["src/a.ts"])), /No active decision/);
    assert.match(await page(db, p, change(["src/none.ts"])), /No active decision.*\nComplete\.$/);
  } finally {
    await db.done();
  }
});

test("pages follow one another without losing or repeating a record, and a moved branch refuses an old cursor", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    manyAdopted(db, p, 400, (i) => ({
      key: `trace:ext-s1/${"k".repeat(i % 180)}${i}`,
      kind: "decision",
      stance: "do",
      anchor: { path: `src/${i}.ts` },
    }));
    // More paths than one statement asks for
    const c = change(Array.from({ length: 2500 }, (_, i) => `src/${i}.ts`));
    const seen: number[] = [];
    let after: string | undefined;
    let pages = 0;
    do {
      const text = await page(db, p, c, after);
      seen.push(...[...text.matchAll(/^### .*?\(u(\d+)\): /gm)].map((m) => Number(m[1])));
      const next = /and after "(c1\.[^"]+)"/.exec(text)?.[1];
      assert.equal(next === undefined, text.endsWith("\nComplete."));
      after = next;
      pages++;
      if (next) {
        const moved = await changeOverview(db.reader, p, change(c.paths, "c".repeat(40)), next);
        assert.match("error" in moved ? moved.error : "", /not a cursor of this branch as it is now/);
      }
    } while (after);
    assert.ok(pages > 1);
    assert.equal(seen.length, 400);
    assert.deepEqual(
      seen,
      [...new Set(seen)].sort((a, b) => b - a),
    );
  } finally {
    await db.done();
  }
});

test("a record as long as one can be still leaves room for the next, and the anchors are found by their path", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    const s = message(db, p, { id: "a", text: "Yes." });
    const long = (n: number) => "長".repeat(n);
    const paths = Array.from({ length: 10 }, (_, i) => `src/${i}/${long(300)}.ts`);
    await save(db, p, [
      unit(
        "k".repeat(64),
        s,
        paths.map((f) => on(f)),
        { text: long(1900) },
      ),
      unit("short", s, [on(paths[0] as string)]),
    ]);
    const text = await page(db, p, change(paths));
    assert.match(text, new RegExp(`, and ${10 - CHANGE_LIMITS.paths} more\n`));
    assert.match(text, /\nComplete\.$/);
    const run = await statements(() => page(db, p, change(paths)));
    const anchors = run.find((q) => q.includes('"a"."path" in'));
    assert.ok(anchors, run.join("\n"));
    assert.match(plan(db, anchors), /^SEARCH a USING .*INDEX unit_anchor_path/);
  } finally {
    await db.done();
  }
});

test("only a cursor of this view is one", () => {
  assert.deepEqual(changeCursor("c1.0123456789ab.2.5"), { target: "0123456789ab", section: 1, id: 5 });
  for (const bad of [
    "",
    "w1.0123456789ab.2.5",
    "c1.0123456789ab.4.5",
    "c1.0123456789ab.1.0",
    "c1.x.1.1",
    "5",
  ])
    assert.equal(changeCursor(bad), null, bad);
});

test("the read server answers view change from the caller's work tree, and refuses what does not belong to it", () =>
  clone(async (repo) => {
    git(repo, "remote", "set-url", "origin", "https://github.com/o/r.git");
    const db = tempDb();
    const home = path.join(path.dirname(repo), "home");
    fs.mkdirSync(home);
    const client = new Client({ name: "t", version: "0" });
    try {
      const p = project(db);
      const s = message(db, p, { id: "a", text: "Yes." });
      await save(db, p, [unit("made", s, [on("src/b.ts")])]);
      put(repo, "src/b.ts", "changed\n");
      commit(repo, "work");
      const tree = path.join(path.dirname(repo), "tree");
      git(repo, "worktree", "add", "-q", tree, "-b", "other", "origin/main");
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [path.join(import.meta.dirname, "..", "src", "mcp.ts")],
          env: {
            ...tmpEnv(),
            PATH: process.env.PATH ?? "",
            HOME: home,
            USERPROFILE: home,
            SPHICA_DB: db.file,
          },
          stderr: "ignore",
        }),
      );
      const call = async (args: Record<string, unknown>, cwd = repo) => {
        const r = await client.callTool({ name: "overview", arguments: { view: "change", cwd, ...args } });
        return { error: r.isError === true, text: (r.content as { text: string }[])[0]?.text ?? "" };
      };
      const got = await call({});
      assert.equal(got.error, false, got.text);
      assert.deepEqual(keys(got.text), ["made"]);
      // Another work tree of the same repository is on its own branch, which changed nothing
      assert.match((await call({}, tree)).text, /Records behind the 0 files/);
      for (const [args, said] of [
        [{ after: 5 }, /^after: not a cursor a change page gave/],
        [{ after: "w1.0123456789ab.1.5" }, /^after: not a cursor a change page gave/],
        [{ after: "c1.0123456789ab.1.5" }, /^after: not a cursor of this branch as it is now/],
        [{ path: "src/b.ts" }, /^path and symbol: only with view why$/],
        [{ days: 3 }, /^days: only with view delivery$/],
      ] as const) {
        const r = await call(args);
        assert.equal(r.error, true, JSON.stringify(args));
        assert.match(r.text, said);
      }
      git(repo, "remote", "set-head", "origin", "--delete");
      const lost = await call({});
      assert.equal(lost.error, true);
      assert.match(lost.text, /origin\/HEAD is not set here/);
    } finally {
      await client.close();
      await db.done();
    }
  }));

test("a candidate in an unresolved conflict says with which record", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    const s = message(db, p, { id: "a", text: "Yes." });
    await save(db, p, [unit("one", s, [on("src/a.ts")])]);
    assert.doesNotMatch(await page(db, p, change(["src/a.ts"])), /conflict/);
    await save(db, p, [unit("two", s, [], { conflicts: ["trace:ext-s1/one"] })]);
    assert.match(await page(db, p, change(["src/a.ts"])), /^Unresolved conflict with u2$/m);
  } finally {
    await db.done();
  }
});
