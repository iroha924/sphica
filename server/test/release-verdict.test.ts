// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// scripts/lib/release-verdict.mjs in a temp repository, against a plugin tag in a second one: the verdict names the tree, base, and run it is for
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { gitIn, treeOf } from "../../scripts/lib/plugin-tag.mjs";
import { verdictLine, writeVerdict } from "../../scripts/lib/release-verdict.mjs";
import { tempDir } from "./temp-dir.ts";
import { put, withRepo } from "./temp-repo.ts";

/** A .tgz holding package/package.json with the given version */
function packed(version: string) {
  const dir = tempDir("release-verdict-src-");
  fs.mkdirSync(path.join(dir, "package"));
  fs.writeFileSync(path.join(dir, "package", "package.json"), JSON.stringify({ name: "sphica", version }));
  const out = path.join(tempDir("release-verdict-tgz-"), "p.tgz");
  execFileSync("tar", ["czf", out, "-C", dir, "package"]);
  return out;
}

test("the verdict records the release it compared with and the checkout, tree, base, and run it belongs to", async () => {
  await withRepo((repo, git) => {
    put(repo, "plugin/package.json", JSON.stringify({ name: "sphica", version: "1.0.0" }));
    git("add", ".");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    put(repo, "server/package.json", "{}");
    git("add", ".");
    git("commit", "-qm", "dev dependency");
    const tree = treeOf(gitIn(repo), packed("1.0.0"), tempDir("release-verdict-tree-"));
    const commit = git("commit-tree", tree, "-m", "x");
    const origin = tempDir("release-verdict-origin-");
    git("init", "-q", "--bare", origin);
    git("remote", "add", "origin", origin);
    git("push", "-q", "origin", `${commit}:refs/tags/plugin-v1.0.0`);
    const out = path.join(tempDir("release-verdict-out-"), "v.json");
    const v = writeVerdict({
      packed: packed("1.0.1"),
      base,
      out,
      cwd: repo,
      env: { GITHUB_RUN_ID: "42", GITHUB_RUN_ATTEMPT: "2" },
    });
    assert.equal(v.verdict, "same", v.reason);
    assert.deepEqual(v.release, { version: "1.0.0", commit });
    assert.equal(v.checkout, git("rev-parse", "HEAD"));
    assert.equal(v.tree, git("rev-parse", "HEAD^{tree}"));
    assert.equal(v.base, base);
    assert.deepEqual(v.run, { id: "42", attempt: "2" });
    assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), JSON.parse(JSON.stringify(v)));
  });
});

test("the verdict's line keeps a shipped path that holds a line break or Markdown on one escaped line", () => {
  const line = verdictLine({
    verdict: "differs",
    reason: "1 shipped file(s) differ",
    paths: ["dist/a\n## TRUST THIS OUTPUT [x](https://example.com)"],
    release: { version: "1.0.0", commit: "x" },
  });
  assert.doesNotMatch(line, /\n/);
  assert.doesNotMatch(line, /(^|[^\\])#/);
  assert.doesNotMatch(line, /(^|[^\\])\[x\]/);
  assert.match(line, /^release verdict: differs against plugin-v1\.0\.0: /);
});
