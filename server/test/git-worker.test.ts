// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The git worker's own guards: where its isolated directory may be, which files it reads and how, the config it writes, and the deadline
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isolatedConfig, isolatedHome, sweep } from "../src/git-worker.ts";
import {
  configGet,
  configValues,
  gitPlaces,
  inIsolation,
  refusalText,
  renamesSince,
  repoFiles,
  SAFE_KEYS,
  unreadOf,
  workerPlace,
} from "../src/git.ts";
import { readLimited } from "../src/read-limited.ts";
import { tempDir } from "./temp-dir.ts";

/** One word for a POSIX shell (git runs config commands and hooks through one), quoted so nothing in it is expanded */
const shellWord = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const FIXTURE_ENV: NodeJS.ProcessEnv = (() => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  delete env.SPHICA_DB;
  delete env.SPHICA_HOME;
  // Git for Windows opens /dev/null as nul but cannot open \\.\nul, what os.devNull gives there
  return { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
})();

/** Runs fn with HOME and the temp directory moved to fresh directories apart from each other, as the worker requires */
async function withHome<T>(fn: (home: string, tmp: string) => T | Promise<T>): Promise<T> {
  const home = fs.realpathSync(tempDir("git-worker-home-"));
  const tmp = fs.realpathSync(tempDir("git-worker-tmp-"));
  const keys = ["HOME", "USERPROFILE", "TMPDIR", "TMP", "TEMP", "XDG_CONFIG_HOME"] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    // git reads its global ignore file and config under XDG_CONFIG_HOME before HOME (runners set it)
    XDG_CONFIG_HOME: path.join(home, ".config"),
  });
  try {
    return await fn(home, tmp);
  } finally {
    for (const k of keys)
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
  }
}

function repo(): { root: string; git: (...a: string[]) => string } {
  const root = fs.realpathSync(tempDir("git-worker-repo-"));
  const git = (...a: string[]) =>
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
      encoding: "utf8",
      env: FIXTURE_ENV,
    });
  git("init", "-q");
  return { root, git };
}

/** The worker's outputs for a status of root, or none when it could not read */
async function statusOf(root: string, max = 1024 * 1024): Promise<string[]> {
  const out = await inIsolation(root, [{ kind: "status" }], { deadline: 10_000, max });
  return Array.isArray(out) ? out : [];
}

test("the isolated directory sits under HOME's real path, in plain directories, apart from the work tree and the temp directory", async () => {
  const { root } = repo();
  await withHome((home) => {
    const { iso, hooks } = isolatedHome(root);
    assert.equal(path.dirname(iso), path.join(home, ".sphica", "git"));
    assert.equal(hooks, path.join(home, ".sphica", "git", "hooks"));
    // A work tree that holds HOME's .sphica, or is the temp directory's neighbor inside it, is refused
    assert.throws(() => isolatedHome(home), /^Error: overlaps_worktree$/);
  });
  await withHome((home) => {
    // .sphica leading elsewhere through a link
    const elsewhere = fs.realpathSync(tempDir("git-worker-elsewhere-"));
    fs.symlinkSync(elsewhere, path.join(home, ".sphica"));
    assert.throws(() => isolatedHome(root), /^Error: not_plain_dir$/);
  });
  await withHome((home) => {
    // A link that leads nowhere is refused as a link, not taken for a git that failed
    fs.symlinkSync(path.join(home, "nowhere"), path.join(home, ".sphica"));
    assert.throws(() => isolatedHome(root), /^Error: not_plain_dir$/);
    fs.rmSync(path.join(home, ".sphica"));
    fs.mkdirSync(path.join(home, ".sphica", "git"), { recursive: true });
    fs.symlinkSync(path.join(home, "nowhere"), path.join(home, ".sphica", "git", "hooks"));
    assert.throws(() => isolatedHome(root), /^Error: not_plain_dir$/);
  });
  await withHome((home) => {
    fs.mkdirSync(path.join(home, ".sphica", "git", "hooks"), { recursive: true });
    fs.writeFileSync(path.join(home, ".sphica", "git", "hooks", "post-index-change"), "");
    assert.throws(() => isolatedHome(root), /^Error: hooks_not_empty$/);
  });
  await withHome((home) => {
    process.env.TMPDIR = home;
    process.env.TMP = home;
    process.env.TEMP = home;
    assert.throws(() => isolatedHome(root), /^Error: overlaps_tmp$/);
    // A directory made for a run that is then refused is not left behind
    assert.deepEqual(fs.readdirSync(path.join(home, ".sphica", "git")), ["hooks"]);
  });
});

test("the worker reads only regular files, never through a link, and never more than its limit", () => {
  const dir = fs.realpathSync(tempDir("git-worker-read-"));
  const file = path.join(dir, "f");
  fs.writeFileSync(file, "abc");
  assert.equal(readLimited(file, 3)?.toString(), "abc");
  assert.equal(readLimited(path.join(dir, "missing"), 3), null);
  assert.throws(() => readLimited(file, 2), /over 2 bytes/);
  fs.symlinkSync(file, path.join(dir, "link"));
  assert.throws(() => readLimited(path.join(dir, "link"), 3), /regular file/);
  fs.mkdirSync(path.join(dir, "d"));
  assert.throws(() => readLimited(path.join(dir, "d"), 3), /regular file/);
  // A FIFO with no writer would block an ordinary read for ever; here it is refused at once
  if (process.platform !== "win32") {
    execFileSync("mkfifo", [path.join(dir, "fifo")]);
    assert.throws(() => readLimited(path.join(dir, "fifo"), 3), /regular file/);
  }
});

test("the isolated config holds only checked values in one fixed form", () => {
  assert.equal(
    isolatedConfig({ "core.ignorecase": "true", "core.autocrlf": "input", "core.excludesFile": "/x" }),
    "[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tquotePath = false\n\tignorecase = true\n\tautocrlf = input\n",
  );
  assert.match(
    isolatedConfig({ "extensions.objectFormat": "sha256", "index.sparse": "false" }),
    /repositoryformatversion = 1[\s\S]*\[index\]\n\tsparse = false\n\[extensions\]\n\tobjectFormat = sha256\n$/,
  );
  // Words git reads in any letter case are written in one form
  assert.equal(
    isolatedConfig({ "core.autocrlf": "Input", "core.eol": "LF", "core.checkStat": "MINIMAL" }),
    "[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tquotePath = false\n\tautocrlf = input\n\teol = lf\n\tcheckStat = minimal\n",
  );
  // A value carrying a new section is refused, not written
  assert.throws(() => isolatedConfig({ "core.eol": 'lf\n[filter "evil"]\n\tclean = x' }), /does not copy/);
  assert.throws(() => isolatedConfig({ "core.filemode": "yes" }), /does not copy/);
});

test("a repository with no commit or no index still shows its files, and a missed deadline is named", async () => {
  const { root, git } = repo();
  await withHome(async (home) => {
    fs.writeFileSync(path.join(root, "u.txt"), "u");
    const [none] = await statusOf(root);
    assert.equal(none, "? u.txt\0");
    git("add", "u.txt");
    const [staged] = await statusOf(root);
    assert.match(staged ?? "", /^1 A\. N\.\.\. 000000 100644 100644 0{40} [0-9a-f]{40} u\.txt\0$/);
    // The isolated directory is gone after each call
    assert.deepEqual(fs.readdirSync(path.join(home, ".sphica", "git")), ["hooks"]);
    assert.deepEqual(await inIsolation(root, [{ kind: "status" }], { deadline: 1, max: 1024 * 1024 }), {
      unread: "timeout",
    });
  });
});

test("isolated directories left by a cut-off worker are removed once they are an hour old", async () => {
  await withHome((home) => {
    const git = path.join(home, ".sphica", "git");
    fs.mkdirSync(path.join(git, "iso-old"), { recursive: true });
    fs.mkdirSync(path.join(git, "iso-new"));
    const hour = 60 * 60 * 1000;
    const old = new Date(Date.now() - 2 * hour);
    fs.utimesSync(path.join(git, "iso-old"), old, old);
    sweep(git);
    assert.deepEqual(fs.readdirSync(git).sort(), ["iso-new"]);
  });
});

test("git and the worker start in HOME, not in the caller's directory, where Windows would look for git.exe first", async () => {
  // A git first on PATH that records where it started, then runs git
  const bin = fs.realpathSync(tempDir("git-worker-bin-"));
  const log = path.join(bin, "cwd.log");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/sh\npwd >> ${shellWord(log)}\nexec ${shellWord(real)} "$@"\n`,
    {
      mode: 0o755,
    },
  );
  const { root } = repo();
  const saved = { PATH: process.env.PATH, cwd: process.cwd() };
  await withHome(async (home) => {
    process.env.PATH = `${bin}${path.delimiter}${saved.PATH ?? ""}`;
    process.chdir(root);
    try {
      assert.ok(repoFiles(root));
      assert.ok(
        Array.isArray(await inIsolation(root, [{ kind: "status" }], { deadline: 10_000, max: 1024 * 1024 })),
      );
    } finally {
      process.chdir(saved.cwd);
      process.env.PATH = saved.PATH;
    }
    const dirs = fs.readFileSync(log, "utf8").trim().split("\n");
    assert.ok(dirs.length > 2);
    assert.deepEqual([...new Set(dirs.map((d) => fs.realpathSync(d)))], [home]);
  });
});

test("a cut-off worker's leftovers are swept only from a checked directory, never through a link", async () => {
  const { root } = repo();
  await withHome(async (home) => {
    const elsewhere = fs.realpathSync(tempDir("git-worker-elsewhere-"));
    const owned = path.join(elsewhere, "git", "iso-owner-data");
    fs.mkdirSync(owned, { recursive: true });
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(owned, old, old);
    fs.symlinkSync(elsewhere, path.join(home, ".sphica"));
    assert.deepEqual(await inIsolation(root, [{ kind: "status" }], { deadline: 10_000, max: 1024 * 1024 }), {
      unread: "refused",
      code: "not_plain_dir",
    });
    assert.ok(fs.existsSync(owned), "the directory behind the link is left alone");
  });
});

test("a HEAD that names a missing commit fails instead of passing for a new repository", async () => {
  const { root, git } = repo();
  fs.writeFileSync(path.join(root, "a.txt"), "a");
  git("add", "a.txt");
  git("commit", "-qm", "one");
  const head = git("rev-parse", "HEAD").trim();
  fs.rmSync(path.join(root, ".git", "objects", head.slice(0, 2), head.slice(2)));
  await withHome(async () => {
    assert.deepEqual(await inIsolation(root, [{ kind: "status" }], { deadline: 10_000, max: 1024 * 1024 }), {
      unread: "failed",
    });
  });
});

test("core.excludesFile set empty reads no global ignore file, as git does", async () => {
  const { root, git } = repo();
  fs.writeFileSync(path.join(root, "u.txt"), "u");
  await withHome(async (home) => {
    fs.mkdirSync(path.join(home, ".config", "git"), { recursive: true });
    fs.writeFileSync(path.join(home, ".config", "git", "ignore"), "u.txt\n");
    const status = async () => (await statusOf(root))[0];
    assert.equal(await status(), "", "the default global ignore file hides u.txt");
    git("config", "core.excludesFile", "");
    assert.equal(await status(), "? u.txt\0");
  });
});

test("names whose control characters JSON writes six times longer still come back within the output limit", async () => {
  const { root } = repo();
  // 400 names of 100 bytes, each control character six bytes once written as JSON: about 40 KB raw, far more as JSON
  for (let i = 0; i < 400; i++)
    fs.writeFileSync(path.join(root, `${String(i).padStart(4, "0")}${"\u0001".repeat(96)}`), "");
  await withHome(async () => {
    const out = await statusOf(root, 64 * 1024);
    assert.equal(out[0]?.split("\0").filter(Boolean).length, 400);
  });
});

test("a git that stalls is killed with the worker at the deadline, and nothing of the call is left running", async () => {
  // A git first on PATH that never answers status, under a name ps can find
  const bin = fs.realpathSync(tempDir("git-worker-stall-"));
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const marker = `sphica-stall-${process.pid}`;
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/sh\ncase " $* " in *" status "*) exec ${shellWord(process.execPath)} -e "setTimeout(() => {}, 30000)" ${marker};; esac\nexec ${shellWord(real)} "$@"\n`,
    { mode: 0o755 },
  );
  const { root } = repo();
  const saved = process.env.PATH;
  await withHome(async () => {
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
    try {
      const started = Date.now();
      assert.deepEqual(await inIsolation(root, [{ kind: "status" }], { deadline: 1_500, max: 1024 * 1024 }), {
        unread: "timeout",
      });
      assert.ok(Date.now() - started < 3_000);
    } finally {
      process.env.PATH = saved;
    }
    await new Promise((r) => setTimeout(r, 1_000));
    const left = execFileSync("ps", ["-A", "-o", "args="], { encoding: "utf8" })
      .split("\n")
      .filter((l) => l.includes(marker));
    assert.deepEqual(left, []);
  });
});

test("core.autocrlf in any of git's spellings, a bare key included, is read as git reads it", async () => {
  const { root, git } = repo();
  fs.writeFileSync(path.join(root, "u.txt"), "u");
  await withHome(async () => {
    for (const spelling of ["YES", "2", "00", "Input"]) {
      git("config", "core.autocrlf", spelling);
      assert.equal((await statusOf(root))[0], "? u.txt\0", spelling);
    }
    // A key with no value is true to git
    git("config", "--unset", "core.autocrlf");
    fs.appendFileSync(path.join(root, ".git", "config"), "[core]\n\tautocrlf\n");
    assert.equal(configGet(root, "core.autocrlf"), "true");
    assert.equal((await statusOf(root))[0], "? u.txt\0");
  });
});

test("the config read together is what git gives for each key alone, in every spelling", async () => {
  const { root, git } = repo();
  const keys = Object.keys(SAFE_KEYS) as (keyof typeof SAFE_KEYS)[];
  const alone = () => Object.fromEntries(keys.map((k) => [k, configGet(root, k)]));
  const limits = () => ({ timeout: 10_000 });
  const config = path.join(root, ".git", "config");
  const base = fs.readFileSync(config, "utf8");
  await withHome((home) => {
    for (const [name, lines, want] of [
      ["as init leaves it", "", {}],
      ["spelled out", "[core]\n\tignoreCase = YES\n\tsymlinks = 0\n", { "core.ignorecase": "true" }],
      [
        "keys with no value",
        "[core]\n\ttrustctime\n\tautocrlf\n",
        { "core.trustctime": "true", "core.autocrlf": "true" },
      ],
      [
        "set twice",
        "[core]\n\tautocrlf = true\n\tautocrlf = Input\n\teol = lf\n\teol = crlf\n",
        { "core.eol": "crlf" },
      ],
      ["a number", "[core]\n\tautocrlf = 2\n", { "core.autocrlf": "true" }],
      [
        "one boolean git refuses",
        "[core]\n\ttrustctime = perhaps\n\tsparseCheckout = on\n",
        { "core.trustctime": null, "core.sparseCheckout": "true" },
      ],
      [
        "a path under HOME",
        "[core]\n\texcludesFile = ~/ignore\n",
        { "core.excludesFile": path.join(home, "ignore") },
      ],
      [
        "an empty path",
        "[core]\n\texcludesFile =\n[index]\n\tsparse = true\n",
        { "core.excludesFile": "", "index.sparse": "true" },
      ],
    ] as const) {
      fs.writeFileSync(config, `${base}${lines}`);
      const got = configValues(root, limits);
      assert.deepEqual(got, alone(), name);
      for (const [k, v] of Object.entries(want)) {
        const value = got[k as keyof typeof SAFE_KEYS];
        assert.equal(k === "core.excludesFile" && value ? path.normalize(value) : value, v, `${name}: ${k}`);
      }
    }
    fs.writeFileSync(config, base);
    assert.throws(() => configValues(root, () => ({ timeout: 1 })), { code: "ETIMEDOUT" });
  });
  assert.equal(git("rev-parse", "--is-inside-work-tree").trim(), "true");
});

test("the places git keeps its files are found together, also when git prints a path with a newline in it", () => {
  const { root, git } = repo();
  // From a linked work tree git prints the whole path of the main one, so the newline reaches the output
  const odd = path.join(root, "a\nb");
  const linked = path.join(root, "linked");
  git("init", "-q", odd);
  git("-C", odd, "commit", "-q", "--allow-empty", "-m", "one");
  git("-C", odd, "worktree", "add", "-q", linked);
  for (const [at, common, own] of [
    [root, path.join(root, ".git"), path.join(root, ".git")],
    [linked, path.join(odd, ".git"), path.join(odd, ".git", "worktrees", "linked")],
  ] as const) {
    const got = gitPlaces(at, () => ({ timeout: 10_000 }));
    assert.equal(got.common, common);
    assert.equal(got.paths.index, path.join(own, "index"));
    assert.equal(got.paths["info/exclude"], path.join(common, "info", "exclude"));
  }
});

test("a git read with no time left starts nothing and says it is out of time", async () => {
  const { root } = repo();
  assert.throws(() => configValues(root, () => ({ timeout: 0 })), { code: "ETIMEDOUT" });
  assert.deepEqual(await inIsolation(root, [{ kind: "status" }], { deadline: 0, max: 1024 }), {
    unread: "timeout",
  });
});

// Starting a process is slow on Windows, so what one status reads is asked of as few gits as can answer it
test("one status of the work tree starts git five times", async () => {
  const bin = fs.realpathSync(tempDir("git-worker-count-"));
  const log = path.join(bin, "log");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/sh\necho run >> ${shellWord(log)}\nexec ${shellWord(real)} "$@"\n`,
    { mode: 0o755 },
  );
  const { root, git } = repo();
  fs.writeFileSync(path.join(root, "a.txt"), "a");
  git("add", "a.txt");
  git("commit", "-qm", "one");
  const saved = process.env.PATH;
  await withHome(async () => {
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
    try {
      assert.equal((await statusOf(root))[0], "");
    } finally {
      process.env.PATH = saved;
    }
  });
  assert.equal(fs.readFileSync(log, "utf8").trim().split("\n").length, 5);
});

test("a refusal reaches the callers of the worker with its code, and each code has its own words", async () => {
  const { root, git } = repo();
  fs.writeFileSync(path.join(root, "a.txt"), "a");
  git("add", "a.txt");
  git("commit", "-qm", "one");
  const head = git("rev-parse", "HEAD").trim();
  await withHome(async (home) => {
    assert.ok((await renamesSince(root, head)) instanceof Map);
    process.env.TMPDIR = home;
    process.env.TMP = home;
    process.env.TEMP = home;
    assert.deepEqual(await renamesSince(root, head), { unread: "refused", code: "overlaps_tmp" });
  });
  const folder = "Sphica's git folder (.sphica/git under your home directory)";
  assert.deepEqual(
    (["hooks_not_empty", "not_plain_dir", "outside_home", "overlaps_worktree", "overlaps_tmp"] as const).map(
      refusalText,
    ),
    [
      `the hooks folder inside ${folder}, which Sphica keeps empty, holds files`,
      "one of Sphica's folders under your home directory (.sphica, .sphica/git, or .sphica/git/hooks) is a link or not a directory",
      `${folder} leads out of your home directory`,
      `${folder} overlaps this work tree, which an agent can write`,
      `${folder} overlaps the temp directory, which an agent can write`,
    ],
  );
});

test("a git run Node cut off is told apart by why: the deadline, the output limit, or anything else", () => {
  assert.deepEqual(unreadOf(Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" })), {
    unread: "timeout",
  });
  assert.deepEqual(unreadOf(Object.assign(new Error("spawnSync git ENOBUFS"), { code: "ENOBUFS" })), {
    unread: "too_large",
  });
  assert.deepEqual(unreadOf(new Error("Command failed: git")), { unread: "failed" });
  assert.deepEqual(unreadOf(null), { unread: "failed" });
});

test("trying the worker's directory runs no git and leaves nothing, and a refusal comes back with its code", async () => {
  const { root } = repo();
  // A git that would leave a mark if the worker started it
  const bin = fs.realpathSync(tempDir("git-worker-nogit-"));
  const mark = path.join(bin, "ran");
  fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho ran > ${shellWord(mark)}\nexit 1\n`, {
    mode: 0o755,
  });
  const saved = process.env.PATH;
  await withHome(async (home) => {
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
    try {
      assert.equal(await workerPlace(root), "ready");
      assert.ok(!fs.existsSync(mark), "git was not started");
      assert.deepEqual(fs.readdirSync(path.join(home, ".sphica", "git")), ["hooks"]);
      fs.writeFileSync(path.join(home, ".sphica", "git", "hooks", "post-index-change"), "");
      assert.deepEqual(await workerPlace(root), { unread: "refused", code: "hooks_not_empty" });
      assert.ok(!fs.existsSync(mark));
    } finally {
      process.env.PATH = saved;
    }
  });
});
