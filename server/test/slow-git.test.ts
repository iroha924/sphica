// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// A git that does not answer in time is told apart from one that answers "none": the project, and what a turn changed
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { HookRun } from "../src/hook-log.ts";
import { identify, nameLocal } from "../src/project.ts";
import { sphicaHome } from "../src/sqlite.ts";
import { changed, snapshot } from "../src/worktree.ts";
import { tempDir } from "./temp-dir.ts";

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};
const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

function repo(at = tempDir("slow-git-repo-")) {
  const root = fs.realpathSync(at);
  const git = (...a: string[]) =>
    execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
      encoding: "utf8",
      env,
    });
  git("init", "-q");
  git("remote", "add", "origin", "https://dev.azure.com/o/p/_git/r");
  git("commit", "-q", "--allow-empty", "-m", "one");
  return { root, git };
}

/** Runs fn with every git whose arguments match the shell pattern held for some seconds */
async function held<T>(pattern: string, fn: () => T | Promise<T>, seconds = 3): Promise<T> {
  const bin = fs.realpathSync(tempDir("slow-git-bin-"));
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/sh\ncase "$*" in ${pattern}) exec sleep ${seconds};; esac\nexec '${real.replaceAll("'", "'\\''")}' "$@"\n`,
    { mode: 0o755 },
  );
  const saved = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
  try {
    return await fn();
  } finally {
    process.env.PATH = saved;
  }
}

/** A run whose git reads have ms from now, and what it notes */
function run(ms: number): HookRun & { missed: string[] } {
  const missed: string[] = [];
  return {
    until: { project: Date.now() + ms, tree: Date.now() + ms },
    step() {},
    miss: (step, why) => missed.push(`${step} ${why}`),
    end() {},
    missed,
  };
}

test("a repository git is slow to name is no project, never the named folder it sits in", async () => {
  const outer = fs.realpathSync(tempDir("slow-git-outer-"));
  nameLocal(outer, "outer");
  const inner = path.join(outer, "inner");
  fs.mkdirSync(inner);
  repo(inner);
  assert.equal(identify(inner)?.key, "git:dev.azure.com/o/p/_git/r");
  for (const slow of ['*"--show-toplevel"*', '*"get-url"*']) {
    const r = run(700);
    assert.equal(await held(slow, () => identify(inner, r)), null, slow);
    assert.deepEqual(r.missed, ["project timeout"], slow);
  }
});

test("a repository git cannot read is not the named folder it sits in either, and a plain folder there is", () => {
  const outer = fs.realpathSync(tempDir("slow-git-broken-"));
  nameLocal(outer, "outer");
  const plain = path.join(outer, "plain", "deep");
  const inner = path.join(outer, "inner");
  fs.mkdirSync(plain, { recursive: true });
  fs.mkdirSync(inner);
  repo(inner);
  fs.appendFileSync(path.join(inner, ".git", "config"), "[broken");
  assert.equal(identify(inner), null);
  assert.equal(identify(plain)?.key, "local:outer");
});

test("a repository is not given a local name while git is too slow to say whether it has a remote", async () => {
  const { root } = repo();
  const table = () => JSON.stringify(fs.readFileSync(path.join(sphicaHome(), "projects.json"), "utf8"));
  nameLocal(fs.realpathSync(tempDir("slow-git-named-")), "other");
  const before = table();
  await held('*"get-url"*', () => assert.throws(() => nameLocal(root, "wrong"), /did not answer in time/), 6);
  assert.equal(table(), before);
});

test("a HEAD git is slow to read gives no snapshot, while a repository with no commit gives one", async () => {
  const { root } = repo();
  const r = run(2_000);
  assert.equal(await held('*"-q HEAD^{commit}"', () => snapshot(root, r)), null);
  assert.deepEqual(r.missed, ["worktree timeout"]);
  const bare = fs.realpathSync(tempDir("slow-git-unborn-"));
  execFileSync("git", ["init", "-q", bare], { env });
  const first = run(10_000);
  assert.deepEqual(await snapshot(bare, first), { head: null, entries: {} });
  assert.deepEqual(first.missed, []);
});

test("a turn's commits that cannot be read in time are noted as missed, and a rewritten history is not", async () => {
  const { root, git } = repo();
  const at = () => ({ head: git("rev-parse", "HEAD").trim(), entries: {} });
  const before = at();
  fs.writeFileSync(path.join(root, "a.txt"), "a");
  git("add", "a.txt");
  git("commit", "-qm", "two");
  const after = at();
  const fine = run(10_000);
  assert.deepEqual([changed(root, before, after, fine), fine.missed], [["a.txt"], []]);
  for (const slow of ['*"--is-ancestor"*', '*"--name-only"*']) {
    const r = run(700);
    assert.deepEqual(await held(slow, () => changed(root, before, after, r)), [], slow);
    assert.deepEqual(r.missed, ["changes timeout"], slow);
  }
  const back = run(10_000);
  assert.deepEqual([changed(root, after, before, back), back.missed], [[], []], "not an ancestor");
});
