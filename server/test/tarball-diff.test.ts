// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// scripts/lib/tarball-diff.mjs on tarballs made with the system tar, against a plugin tag in a throwaway origin
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { gitIn, treeOf } from "../../scripts/lib/plugin-tag.mjs";
import { verdictFor } from "../../scripts/lib/tarball-diff.mjs";
import { tempDir } from "./temp-dir.ts";

const BASE: Record<string, string> = {
  "package.json": JSON.stringify({ name: "sphica", version: "1.0.0", private: true }),
  ".claude-plugin/plugin.json": JSON.stringify({ name: "sphica", version: "1.0.0" }),
  ".codex-plugin/plugin.json": JSON.stringify({ name: "sphica", version: "1.0.0" }),
  "dist/cli.js": "console.log(1);\n",
  "THIRD_PARTY_NOTICES.md": "zod 4.6.5 MIT\n",
  "README.md": "# Sphica\n",
};

/** A .tgz with package/<file> entries, as npm pack lays them out */
function tgz(files: Record<string, string>, executable: string[] = ["dist/cli.js"]) {
  const dir = tempDir("tarball-diff-src-");
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, "package", rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    fs.chmodSync(file, executable.includes(rel) ? 0o755 : 0o644);
  }
  const out = path.join(tempDir("tarball-diff-tgz-"), "p.tgz");
  execFileSync("tar", ["czf", out, "-C", dir, "package"]);
  return out;
}

/** A repository whose origin has plugin-v1.0.0 made from the tarball, or no tag */
function released(tarball: string | null) {
  const dir = tempDir("tarball-diff-repo-");
  const git = gitIn(dir);
  git(["init", "-q", "work"]);
  git(["init", "-q", "--bare", "origin.git"]);
  const repo = gitIn(path.join(dir, "work"));
  repo(["remote", "add", "origin", path.join(dir, "origin.git")]);
  if (tarball) {
    const tree = treeOf(repo, tarball, tempDir("tarball-diff-tree-"));
    const as = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    const commit = repo([...as, "commit-tree", tree, "-m", "x"]);
    repo(["push", "-q", "origin", `${commit}:refs/tags/plugin-v1.0.0`]);
  }
  return { git: repo, origin: path.join(dir, "origin.git") };
}

const verdict = (packed: string, git: Parameters<typeof verdictFor>[0]["git"]) =>
  verdictFor({ git, packed, version: "1.0.0", work: tempDir("tarball-diff-work-") });

test("a tarball that differs from the release only in its versions and README is the same", () => {
  const bumped = {
    ...BASE,
    "package.json": BASE["package.json"]?.replace("1.0.0", "1.0.1") ?? "",
    ".claude-plugin/plugin.json": BASE[".claude-plugin/plugin.json"]?.replace("1.0.0", "1.0.1") ?? "",
    ".codex-plugin/plugin.json": BASE[".codex-plugin/plugin.json"]?.replace("1.0.0", "1.0.1") ?? "",
    "README.md": "# Sphica, reworded\n",
  };
  const { git } = released(tgz(BASE));
  const v = verdict(tgz(bumped), git);
  assert.equal(v.verdict, "same", v.reason);
  assert.deepEqual(v.release?.version, "1.0.0");
});

test("bytes, the notices, a field beside the version, an added file, and the executable bit each make it differ", () => {
  const { git } = released(tgz(BASE));
  const cases: [Record<string, string>, string[] | undefined, string][] = [
    [{ ...BASE, "dist/cli.js": "console.log(2);\n" }, undefined, "dist/cli.js"],
    [{ ...BASE, "THIRD_PARTY_NOTICES.md": "zod 4.6.6 MIT\n" }, undefined, "THIRD_PARTY_NOTICES.md"],
    [
      {
        ...BASE,
        "package.json": JSON.stringify({
          name: "sphica",
          version: "1.0.0",
          private: false,
        }),
      },
      undefined,
      "package.json",
    ],
    [{ ...BASE, "dist/extra.js": "" }, undefined, "dist/extra.js"],
    [BASE, [], "dist/cli.js"],
  ];
  for (const [files, executable, changed] of cases) {
    const v = verdict(tgz(files, executable), git);
    assert.equal(v.verdict, "differs", changed);
    assert.deepEqual(v.paths, [changed]);
  }
});

test("a release without a plugin tag, a tarball that cannot be read, and an unreachable origin are unknown", () => {
  const packed = tgz(BASE);
  const none = verdict(packed, released(null).git);
  assert.equal(none.verdict, "unknown");
  assert.match(none.reason, /plugin-v1\.0\.0 does not exist/);
  const { git, origin } = released(packed);
  const broken = path.join(tempDir("tarball-diff-broken-"), "p.tgz");
  fs.writeFileSync(broken, "not a tarball");
  const unread = verdict(broken, git);
  assert.equal(unread.verdict, "unknown");
  assert.match(unread.reason, /could not be compared/);
  fs.rmSync(origin, { recursive: true });
  const down = verdict(packed, git);
  assert.equal(down.verdict, "unknown");
  assert.match(down.reason, /origin could not be read/);
});
