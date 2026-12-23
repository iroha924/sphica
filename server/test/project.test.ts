// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { migrate } from "../src/admin.ts";
import { connectWriter } from "../src/db-write.ts";
import {
  hostWorkspace,
  identify,
  nameLocal,
  normalizeKey,
  normalizeRemote,
  patchPaths,
  projectId,
  relativeTo,
  writePlace,
} from "../src/project.ts";
import { type Child, childEnv, runUntilSignal } from "./race.ts";
import { tempDb } from "./temp-db.ts";

// These tests swap HOME to keep the name map apart; SPHICA_HOME would win over it and point at the shell's directory
delete process.env.SPHICA_HOME;

// These tests swap HOME to protect the real name map. Bun's os.homedir() ignores the swap and would rewrite the real map.
if (process.versions.bun) throw new Error("run these tests with node --test (bun run test)");

test("ssh and https remotes map to the same key", () => {
  const want = "github.com/iroha924/sphica";
  assert.equal(normalizeRemote("git@github.com:iroha924/sphica.git"), want);
  assert.equal(normalizeRemote("https://github.com/iroha924/sphica.git"), want);
  assert.equal(normalizeRemote("https://github.com/iroha924/sphica"), want);
  assert.equal(normalizeRemote("ssh://git@github.com/iroha924/sphica.git"), want);
});

// A host differing only in case, or a github.com owner or repository differing only in case, is the same repository
test("remotes differing only in case map to one key", () => {
  for (const url of [
    "git@GitHub.COM:O/R.git",
    "ssh://git@GitHub.COM/O/R.git",
    "git://GitHub.COM/O/R.git",
    "https://GitHub.COM/O/R.git",
    "https://github.com/o/r",
  ])
    assert.equal(normalizeRemote(url), "github.com/o/r", url);
  // Other hosts may tell paths apart by case, so only their host is folded
  assert.equal(normalizeRemote("git@GitLab.Example:Team/Repo.git"), "gitlab.example/Team/Repo");
  assert.equal(normalizeRemote("ssh://git@HOST"), "host");
});

// The forms Microsoft's docs, REST API, and Source Link give for one repository
test("every Azure DevOps remote form maps to one key, and another project or repository does not", () => {
  const want = "dev.azure.com/org/my%20proj/_git/repo";
  for (const url of [
    "https://dev.azure.com/org/My%20Proj/_git/Repo",
    "https://org@dev.azure.com/Org/my%20proj/_git/repo",
    "https://user:token@dev.azure.com/org/my%20proj/_git/repo",
    "https://dev.azure.com/org/my%20proj/_git/_full/repo",
    "https://dev.azure.com/org/my%20proj/_git/_optimized/repo",
    "https://org.visualstudio.com/my%20proj/_git/repo",
    "https://Org.VisualStudio.com/DefaultCollection/my%20proj/_git/repo",
    "git@ssh.dev.azure.com:v3/org/My%20Proj/Repo",
    "git@ssh.dev.azure.com:v3/org/My Proj/Repo",
    "ssh://git@ssh.dev.azure.com:22/v3/org/my%20proj/repo",
    "org@vs-ssh.visualstudio.com:v3/org/my%20proj/repo",
    "ssh://org@vs-ssh.visualstudio.com:22/v3/org/my%20proj/_full/repo",
  ])
    assert.equal(normalizeRemote(url), want, url);
  for (const url of [
    "https://dev.azure.com/org/_git/repo",
    "https://org.visualstudio.com/_git/repo",
    "https://org.visualstudio.com/DefaultCollection/_git/Repo",
    "git@ssh.dev.azure.com:v3/org/repo/repo",
  ])
    assert.equal(normalizeRemote(url), "dev.azure.com/org/repo/_git/repo", url);
  const others = [
    "https://dev.azure.com/org/my%20proj/_git/repo2",
    "https://dev.azure.com/org/other/_git/repo",
    "https://dev.azure.com/org2/my%20proj/_git/repo",
    "https://azure.example/org/my%20proj/_git/repo",
  ].map(normalizeRemote);
  assert.equal(new Set([want, ...others]).size, 5);
  // Names outside ASCII are the same encoded or as typed
  const name = "dev.azure.com/org/%e4%bc%9a%e8%a8%88/_git/%e4%bc%9a%e8%a8%88";
  assert.equal(normalizeRemote("https://dev.azure.com/org/\u4f1a\u8a08/_git/\u4f1a\u8a08"), name);
  assert.equal(normalizeRemote("git@ssh.dev.azure.com:v3/org/\u4f1a\u8a08/%E4%BC%9A%E8%A8%88"), name);
});

test("an Azure DevOps address of no known form keeps its host and path", () => {
  for (const [url, want] of [
    ["ssh://org@vs-ssh.visualstudio.com:22/_ssh/Repo", "vs-ssh.visualstudio.com/_ssh/Repo"],
    ["git@ssh.dev.azure.com:v3/org/repo", "ssh.dev.azure.com/v3/org/repo"],
    ["https://org.visualstudio.com/a/b/_git/Repo", "org.visualstudio.com/a/b/_git/Repo"],
    ["https://server.example/tfs/Coll/P/_git/R", "server.example/tfs/Coll/P/_git/R"],
    ["https://dev.azure.com/Org", "dev.azure.com/org"],
  ] as const)
    assert.equal(normalizeRemote(url), want, url);
});

test("GitLab.com remotes map to one key whatever their case, also over its SSH host for port 443", () => {
  for (const url of [
    "git@gitlab.com:Group/Sub/Repo.git",
    "https://gitlab.com/group/sub/repo",
    "ssh://git@altssh.gitlab.com:443/group/sub/Repo.git",
  ])
    assert.equal(normalizeRemote(url), "gitlab.com/group/sub/repo", url);
});

test("normalizeKey folds ASCII only, is idempotent, and leaves local keys alone", () => {
  const cases: [string, string][] = [
    ["git:GitHub.COM/O/R", "git:github.com/o/r"],
    ["git:github.com/o/r", "git:github.com/o/r"],
    ["git:GitLab.Example/Team/Repo", "git:gitlab.example/Team/Repo"],
    ["git:HOST", "git:host"],
    ["git:altssh.gitlab.com/G/R", "git:gitlab.com/g/r"],
    ["git:ssh.dev.azure.com/v3/O/My P/R", "git:dev.azure.com/o/my%20p/_git/r"],
    ["git:dev.azure.com/o/100%/_git/r", "git:dev.azure.com/o/100%/_git/r"],
    // Non-ASCII letters keep their case, as SQLite's lower() does
    ["git:BÜCHER.example/X", "git:bÜcher.example/X"],
    ["local:my-notes", "local:my-notes"],
  ];
  for (const [key, want] of cases) {
    assert.equal(normalizeKey(key), want, key);
    assert.equal(normalizeKey(want), want, `${want} again`);
  }
});

// The key is stored in plain text. Cutting at the first @ leaves a fragment when the password contains @.
test("credentials embedded in a remote never reach the key", () => {
  for (const url of [
    "https://user:ghp_secret@github.com/o/r.git",
    "https://user:tok@en@github.com/o/r",
    "https://user:p@ss@github.com/o/r.git",
    "https://x-access-token:AKIAsecret/withslash@github.com/o/r.git",
    "https://user:pass@host:2222/o/r.git",
  ]) {
    const got = normalizeRemote(url) ?? "";
    for (const leak of ["ghp_secret", "AKIAsecret", "tok", "p@ss", "pass", "@"]) {
      assert.ok(!got.includes(leak), `${url} → ${got} still contains ${leak}`);
    }
  }
  // A port is not part of the identity. Keeping it would split one repository into two projects.
  assert.equal(normalizeRemote("https://user:pass@host:2222/o/r.git"), "host/o/r");
  assert.equal(normalizeRemote("git@gitlab.com:org/team/repo.git"), "gitlab.com/org/team/repo");
  assert.equal(normalizeRemote(""), null);
});

function repo(remote: string | null): { dir: string; done: () => void } {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-project-")));
  const dir = path.join(tmp, "repo");
  fs.mkdirSync(path.join(dir, "a", "b"), { recursive: true });
  execFileSync("git", ["init", "-q", dir], { stdio: "ignore" });
  if (remote) execFileSync("git", ["-C", dir, "remote", "add", "origin", remote], { stdio: "ignore" });
  return { dir, done: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

// If relative paths were based on a subdirectory, the same file would be recorded under different paths.
test("the root and key are the same from any subdirectory", () => {
  const r = repo("https://github.com/o/r.git");
  try {
    for (const d of [r.dir, path.join(r.dir, "a"), path.join(r.dir, "a", "b")]) {
      const got = identify(d);
      assert.equal(got?.key, "git:github.com/o/r");
      assert.equal(got?.root, r.dir, d);
      assert.equal(got?.name, "o/r");
    }
  } finally {
    r.done();
  }
});

// Capture spools the key as the remote is written, so a database whose keys are not normalized yet still finds its project
test("identify returns the key as the remote is written beside the normalized one", () => {
  const r = repo("git@GitHub.COM:O/R.git");
  try {
    const got = identify(r.dir);
    assert.equal(got?.key, "git:github.com/o/r");
    assert.equal(got?.legacyKey, "git:GitHub.COM/O/R");
    assert.equal(got?.name, "o/r");
  } finally {
    r.done();
  }
});

test("an Azure DevOps project is named by its organization, project, and repository", () => {
  const r = repo("git@ssh.dev.azure.com:v3/Org/Proj/Repo");
  try {
    const got = identify(r.dir);
    assert.equal(got?.key, "git:dev.azure.com/org/proj/_git/repo");
    assert.equal(got?.legacyKey, "git:ssh.dev.azure.com/v3/Org/Proj/Repo");
    assert.equal(got?.name, "org/proj/repo");
  } finally {
    r.done();
  }
});

// Conversations from a place with no remote or name are not guessed into some project.
test("a place with no remote or name is not a project", () => {
  const r = repo(null);
  try {
    assert.equal(identify(r.dir), null);
    assert.equal(identify(os.tmpdir()), null);
  } finally {
    r.done();
  }
});

test("relative paths are from the root, and paths outside it are null", () => {
  assert.equal(relativeTo("/w/repo", "/w/repo/server/src/db.ts"), "server/src/db.ts");
  assert.equal(relativeTo("/w/repo", "src/db.ts", "/w/repo/server"), "server/src/db.ts");
  assert.equal(relativeTo("/w/repo", "/w/other/x.ts"), null);
  // The database refuses a path with a control character, so an edit of such a file is not recorded
  assert.equal(relativeTo("/w/repo", "/w/repo/src/a\u0007b.ts"), null);
  assert.equal(relativeTo("/w/repo", "../x.ts"), null);
  assert.equal(relativeTo("/w/repo", "/w/repo"), null);
  // A name starting with `..` is inside the root.
  assert.equal(relativeTo("/w/repo", "/w/repo/..config/a.ts"), "..config/a.ts");
  assert.equal(relativeTo("/w/repo", "/w/repo/..."), "...");
});

// Treating it as empty and writing back would erase every other project name.
test("a broken name map stops instead of being skipped, and places with a remote get no name", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-map-")));
  const realHome = process.env.HOME;
  process.env.HOME = home;
  const r = repo(null);
  try {
    fs.mkdirSync(path.join(home, ".sphica"));
    fs.writeFileSync(path.join(home, ".sphica", "projects.json"), '{"/x": "a",');
    assert.throws(() => nameLocal(r.dir, "notes"), /is not a valid JSON project table/);
    assert.throws(() => identify(r.dir), /is not a valid JSON project table/);
    for (const invalid of [{ relative: "notes" }, { "/x": 123 }, { "/x": null }, { "/x": "INVALID" }]) {
      fs.writeFileSync(path.join(home, ".sphica", "projects.json"), JSON.stringify(invalid));
      assert.throws(() => identify(r.dir), /is not a valid JSON project table/);
    }
    fs.rmSync(path.join(home, ".sphica", "projects.json"));
    const remote = repo("git@github.com:o/r.git");
    try {
      assert.throws(() => nameLocal(remote.dir, "notes"), /has a git remote/);
    } finally {
      remote.done();
    }
    assert.equal(nameLocal(r.dir, "notes").key, "local:notes");
  } finally {
    r.done();
    process.env.HOME = realHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// Taking paths from the patch body (file contents) would let written text claim any path.
test("reads edited files of a Codex patch only from the 4 header forms", () => {
  const patch = [
    "*** Begin Patch",
    "*** Update File: server/src/db.ts",
    "@@",
    "-*** Update File: not/a/header.ts",
    "+x",
    "*** Add File: docs/new.md",
    "+*** Delete File: also/not.ts",
    "*** Delete File: old.ts",
    "*** Update File: a.ts",
    "*** Move to: b.ts",
    "*** End Patch",
  ].join("\n");
  assert.deepEqual(patchPaths(patch), ["server/src/db.ts", "docs/new.md", "old.ts", "a.ts", "b.ts"]);
});

// The record server writes only into the host's workspace: Claude Code names it in the environment, Codex in each call
test("a write's project is the workspace; a cwd argument naming another project is refused", () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-bound-")));
  try {
    const repo = (name: string) => {
      const dir = path.join(base, name);
      fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
      execFileSync("git", ["init", "-q", dir]);
      execFileSync("git", ["-C", dir, "remote", "add", "origin", `https://github.com/o/${name}.git`]);
      return dir;
    };
    const a = repo("a");
    const b = repo("b");
    assert.equal(writePlace(a, undefined)?.key, "git:github.com/o/a");
    assert.equal(writePlace(a, path.join(a, "sub"))?.key, "git:github.com/o/a");
    assert.throws(() => writePlace(a, b), /o\/b is not the workspace this session writes to \(o\/a\)/);
    assert.equal(writePlace(path.join(base, "none"), undefined), null);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("the workspace Codex names in a call is read only from a file URL in its sandbox state", () => {
  const dir = path.join(os.tmpdir(), "a b");
  const named = (sandboxCwd: unknown) => hostWorkspace({ "codex/sandbox-state-meta": { sandboxCwd } });
  assert.equal(named(pathToFileURL(dir).href), dir);
  assert.equal(named(dir), null);
  assert.equal(named("https://example.test/x"), null);
  assert.equal(named(1), null);
  assert.equal(hostWorkspace(undefined), null);
  assert.equal(hostWorkspace({ sandboxCwd: pathToFileURL(dir).href }), null);
});

// The migration and the key triggers fold keys in SQL; a key either side folds differently would be refused, or split one project in two
test("normalizeKey and the database's key rules agree (parity)", () => {
  const keys = [
    "git:GitHub.COM/O/R",
    "git:github.com/O/r/Sub",
    "git:GitLab.Example/Team/Repo",
    "git:HOST",
    "git:Host.Example",
    "git:BÜCHER.example/X",
    "git:bücher.example/Ä",
    "git:github.com/Ä/B",
    "git:example.com:2222/O",
  ];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-parity-"));
  try {
    const old = connectWriter("owner", path.join(tmp, "old.db"), true);
    const fresh = connectWriter("owner", path.join(tmp, "fresh.db"), true);
    try {
      const root = path.join(import.meta.dirname, "..", "..");
      old.exec(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "schema-rev7.sql"), "utf8"));
      fresh.exec(fs.readFileSync(path.join(root, "db", "schema.sql"), "utf8"));
      keys.forEach((k, i) => {
        // Distinct names keep the keys from colliding: a suffix that folds to itself
        const key = `${k}-${i}`;
        old.prepare("insert into project (key, name) values (?, 'x')").run(key);
        const canonical = normalizeKey(key);
        fresh.prepare("insert into project (key, name) values (?, 'x')").run(canonical);
        if (canonical !== key)
          assert.throws(
            () => fresh.prepare("insert into project (key, name) values (?, 'x')").run(key),
            /the project key is not normalized/,
            key,
          );
      });
      const log = console.log;
      console.log = () => {};
      try {
        migrate(path.join(tmp, "old.db"));
      } finally {
        console.log = log;
      }
      const migrated = old
        .prepare("select key from project order by id")
        .all()
        .map((r) => r.key);
      assert.deepEqual(
        migrated,
        keys.map((k, i) => normalizeKey(`${k}-${i}`)),
      );
    } finally {
      old.close();
      fresh.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// A form normalizeKey leaves as it is must stay registrable, and the usual ones it rewrites are refused
test("the database takes every key normalizeKey gives and refuses the usual other Azure DevOps and GitLab.com forms", async () => {
  const db = tempDb();
  const add = (key: string) => db.owner.prepare("insert into project (key, name) values (?, 'x')").run(key);
  try {
    for (const key of [
      "git:altssh.gitlab.com/g/r",
      "git:gitlab.com/G/r9",
      "git:dev.azure.com/O/p/_git/r",
      "git:ssh.dev.azure.com/v3/o/p/r1",
      "git:vs-ssh.visualstudio.com/v3/o/p/r2",
      "git:o.visualstudio.com/_git/r3",
      "git:o.visualstudio.com/p/_git/r4",
      "git:o.visualstudio.com/DefaultCollection/_Git/r5",
      "git:o.visualstudio.com/DefaultCollection/p/_git/r6",
    ]) {
      assert.throws(() => add(key), /the project key is not normalized/, key);
      add(normalizeKey(key));
    }
    for (const key of [
      "git:ssh.dev.azure.com/v3/o/r",
      "git:ssh.dev.azure.com/v3/o/_full/r",
      "git:ssh.dev.azure.com/v3/o/p/r/x",
      "git:ssh.dev.azure.com/v3/o//r",
      "git:vs-ssh.visualstudio.com/_ssh/R",
      "git:o.visualstudio.com/a/b/_git/R",
      "git:o.visualstudio.com/p/_git/",
      "git:a.b.visualstudio.com/p/_git/R",
      "git:server.example/tfs/C/P/_git/R",
    ]) {
      assert.equal(normalizeKey(key), key);
      add(key);
    }
    // Every address of up to five names, from the ones that mean something and one that does not
    const names = ["v3", "_git", "_full", "DefaultCollection", "", "x"];
    let paths = [""];
    const every = new Set<string>();
    for (let depth = 0; depth < 5; depth++) {
      paths = paths.flatMap((p) => names.map((n) => `${p}/${n}`));
      for (const host of [
        "dev.azure.com",
        "ssh.dev.azure.com",
        "vs-ssh.visualstudio.com",
        "q.visualstudio.com",
        "altssh.gitlab.com",
      ])
        for (const p of paths) every.add(normalizeKey(`git:${host}${p}`));
    }
    const insert = db.owner.prepare("insert into project (key, name) values (?, 'x') on conflict do nothing");
    db.owner.exec("begin");
    const refused = [...every].filter((key) => {
      assert.equal(normalizeKey(key), key);
      try {
        insert.run(key);
        return false;
      } catch {
        return true;
      }
    });
    db.owner.exec("rollback");
    assert.ok(every.size > 10_000, `${every.size} keys`);
    assert.deepEqual(refused, []);
  } finally {
    await db.done();
  }
});

// The read and record servers look a session's project up by identify's key: a mixed-case remote finds the project init registered
test("a mixed-case remote finds the project registered under the normalized key", async () => {
  const r = repo("ssh://git@GitHub.COM/O/R.git");
  const db = tempDb();
  try {
    db.owner.exec("insert into project (key, name) values ('git:github.com/o/r', 'o/r')");
    const place = identify(r.dir);
    assert.equal(await projectId(db.reader, place?.key ?? ""), 1);
  } finally {
    await db.done();
    r.done();
  }
});

const NAME_CHILD = path.join(import.meta.dirname, "fixtures", "name-local-child.ts");

/** A home with a name map holding one entry, and two plain directories to name */
function nameHome(): { home: string; map: string; first: string; a: string; b: string; done: () => void } {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-names-")));
  const [first, a, b] = ["first", "a", "b"].map((n) => path.join(home, n)) as [string, string, string];
  for (const d of [first, a, b]) fs.mkdirSync(d);
  fs.mkdirSync(path.join(home, ".sphica"));
  const map = path.join(home, ".sphica", "projects.json");
  fs.writeFileSync(map, JSON.stringify({ [first]: "first" }));
  // Windows reads the home from USERPROFILE, so both are swapped (the child gets both too)
  const real = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  return {
    home,
    map,
    first,
    a,
    b,
    done: () => {
      for (const [k, v] of Object.entries(real)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

// Two inits read the same map; whichever published last would drop the other's name
test("two inits naming different directories at once both keep their names (race)", async (t) => {
  const h = nameHome();
  const signals = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-signals-"));
  try {
    let child: Child | null = null;
    // Right before this process publishes the map it built, the other init runs to its own publish (or to the held lock)
    const hold = (target: unknown) => {
      if (child || String(target) !== h.map) return;
      child = runUntilSignal(NAME_CHILD, ["race", h.b, "beta"], childEnv(h.home), signals);
    };
    const write = fs.writeFileSync;
    const rename = fs.renameSync;
    t.mock.method(fs, "writeFileSync", (target: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      hold(target);
      return (write as (...a: unknown[]) => void)(target, ...rest);
    });
    t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
      hold(to);
      rename(from, to);
    });
    nameLocal(h.a, "alpha");
    t.mock.restoreAll();
    assert.ok(child, "this process never published the name map");
    const r = await (child as Child);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(JSON.parse(fs.readFileSync(h.map, "utf8")), {
      [h.first]: "first",
      [h.a]: "alpha",
      [h.b]: "beta",
    });
  } finally {
    h.done();
    fs.rmSync(signals, { recursive: true, force: true });
  }
});

test("an init killed as it publishes leaves the old map whole, and its lock names itself to the next init", () => {
  const h = nameHome();
  const signals = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-signals-"));
  try {
    const r = spawnSync(process.execPath, [NAME_CHILD, "die", h.a, "alpha", signals], {
      env: childEnv(h.home),
      timeout: 30_000,
    });
    assert.equal(r.status, 1, String(r.stderr));
    assert.deepEqual(JSON.parse(fs.readFileSync(h.map, "utf8")), { [h.first]: "first" });
    assert.equal(identify(h.first)?.key, "local:first");
    const lock = `${h.map}.lock`;
    assert.throws(
      () => nameLocal(h.b, "beta"),
      (e: Error) => e.message.includes(lock) && e.message.includes("not running"),
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(h.map, "utf8")), { [h.first]: "first" });
  } finally {
    h.done();
    fs.rmSync(signals, { recursive: true, force: true });
  }
});

test("a publish that fails leaves the old map, no temporary file, and no lock", (t) => {
  const h = nameHome();
  try {
    t.mock.method(fs, "renameSync", () => {
      throw Object.assign(new Error("cross-device"), { code: "EXDEV" });
    });
    assert.throws(() => nameLocal(h.a, "alpha"), /cross-device/);
    t.mock.restoreAll();
    assert.deepEqual(fs.readdirSync(path.dirname(h.map)), ["projects.json"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(h.map, "utf8")), { [h.first]: "first" });
  } finally {
    h.done();
  }
});
