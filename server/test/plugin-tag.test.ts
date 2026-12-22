// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// plugin-tag as release.yml runs it, with real git and a throwaway bare origin (no network), and what an install takes from the tag.

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fetchPluginTag, gitIn, pluginTags, treeOf } from "../../scripts/lib/plugin-tag.mjs";
import { tempDir } from "./temp-dir.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "..", "scripts/plugin-tag.mjs");

function tarball(version: string, body = "lf\ncrlf\r\n") {
  const dir = tempDir("plugin-tag-src-");
  fs.mkdirSync(path.join(dir, "package/dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "package/package.json"), JSON.stringify({ version }));
  fs.writeFileSync(path.join(dir, "package/dist/cli.js"), body);
  const out = path.join(dir, `sphica-${version}.tgz`);
  // Run in dir with relative names: a tar that is not bsdtar reads C: in a Windows path as a host
  execFileSync("tar", ["czf", path.basename(out), "package"], { cwd: dir });
  return out;
}

function setup() {
  const work = tempDir("plugin-tag-test-");
  const env: NodeJS.ProcessEnv = { ...process.env };
  // Set by a hook that runs the tests, these would point git at the real repository
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  const origin = path.join(work, "origin.git");
  const clone = path.join(work, "clone");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, env, encoding: "utf8" }).trim();
  git("init", "--quiet", "--bare", origin);
  git("init", "--quiet", clone);
  git("-C", clone, "remote", "add", "origin", origin);
  // Neither the repository's ignore rules nor its line-ending settings may change what goes into the tag
  fs.writeFileSync(path.join(clone, ".git/info/exclude"), "dist/\n");
  fs.writeFileSync(path.join(clone, ".git/info/attributes"), "* text\n");
  git("-C", clone, "config", "core.autocrlf", "true");
  const publish = (tgz: string) =>
    spawnSync(process.execPath, [SCRIPT, "--tgz", tgz], { cwd: clone, encoding: "utf8", env });
  return { publish, origin, clone, git, work };
}

test("the tag holds the tarball's files under plugin/, in a commit without a parent", () => {
  const { publish, origin, clone, git } = setup();
  const result = publish(tarball("1.2.3"));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    git("-C", origin, "ls-tree", "-r", "--name-only", "plugin-v1.2.3"),
    ".gitattributes\nplugin/dist/cli.js\nplugin/package.json",
  );
  assert.equal(
    execFileSync("git", ["-C", origin, "cat-file", "blob", "plugin-v1.2.3:plugin/dist/cli.js"], {
      encoding: "utf8",
    }),
    "lf\ncrlf\r\n",
  );
  assert.equal(git("-C", origin, "log", "--format=%P|%s", "plugin-v1.2.3"), "|chore: publish sphica 1.2.3");
  assert.equal(git("-C", clone, "status", "--porcelain"), "", "the checkout is left alone");
});

test("a version whose tag holds other files is refused, and the same files again change nothing", () => {
  const { publish, origin, git } = setup();
  assert.equal(publish(tarball("1.2.3")).status, 0);
  const before = git("-C", origin, "rev-parse", "plugin-v1.2.3");
  // The push of a job that then failed: its rerun must let the merge go on
  const rerun = publish(tarball("1.2.3"));
  assert.equal(rerun.status, 0, rerun.stderr);
  assert.match(rerun.stdout, /already on origin with the files/);
  assert.equal(git("-C", origin, "rev-parse", "plugin-v1.2.3"), before);
  const again = publish(tarball("1.2.3", "other\n"));
  assert.equal(again.status, 1);
  assert.match(again.stderr, /plugin-v1\.2\.3 is on origin with other files/);
  assert.equal(git("-C", origin, "rev-parse", "plugin-v1.2.3"), before);
});

test("a git that rewrites line endings installs the tag's bytes unchanged", () => {
  const { publish, origin, git, work } = setup();
  // Only LF: git leaves a file that already holds a CRLF alone, so the mixed one would pass without .gitattributes
  assert.equal(publish(tarball("1.2.3", "one\ntwo\n")).status, 0);
  const installed = path.join(work, "installed");
  git("-c", "core.autocrlf=true", "clone", "--quiet", "--branch", "plugin-v1.2.3", origin, installed);
  assert.equal(fs.readFileSync(path.join(installed, "plugin/dist/cli.js"), "utf8"), "one\ntwo\n");
});

test("a fetched tag has the tree of the tarball it was made from, and only of that one", () => {
  const { publish, clone, origin, git } = setup();
  const tgz = tarball("1.2.3");
  assert.equal(publish(tgz).status, 0);
  const run = gitIn(clone);
  const commit = fetchPluginTag(run, "1.2.3");
  assert.equal(run(["rev-parse", `${commit}^{tree}`]), treeOf(run, tgz, tempDir("plugin-tag-same-")));
  assert.notEqual(
    run(["rev-parse", `${commit}^{tree}`]),
    treeOf(run, tarball("1.2.3", "other\n"), tempDir("plugin-tag-other-")),
  );
  assert.equal(fetchPluginTag(run, "1.2.4"), null);
  // ls-remote also matches on the end of a ref, and other tags may start the same
  git("-C", origin, "update-ref", "refs/heads/refs/tags/plugin-v9.9.9", `${commit}`);
  git("-C", origin, "update-ref", "refs/tags/plugin-vnext", `${commit}`);
  assert.deepEqual(pluginTags(run), [{ version: "1.2.3", commit }]);
});

test("a git index named in the environment is left alone", (t) => {
  const { clone, git } = setup();
  fs.writeFileSync(path.join(clone, "staged"), "x\n");
  git("-C", clone, "add", "staged");
  const before = process.env.GIT_INDEX_FILE;
  t.after(() => {
    if (before === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = before;
  });
  process.env.GIT_INDEX_FILE = path.join(clone, ".git/index");
  treeOf(gitIn(clone), tarball("1.2.3"), tempDir("plugin-tag-index-"));
  assert.equal(git("-C", clone, "ls-files"), "staged");
});

test("a remote that cannot be read is a failure, not a missing tag", () => {
  const { publish, clone, origin } = setup();
  fs.rmSync(origin, { recursive: true });
  assert.throws(() => pluginTags(gitIn(clone)));
  assert.equal(publish(tarball("1.2.3")).status, 1);
});
