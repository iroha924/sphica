// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// directory-branch as it runs after a release: real git against a throwaway bare origin, with fake npm and gh first on PATH (no network).

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DIRECTORY_BRANCH, branchReport } from "../../scripts/lib/directory-branch.mjs";
import { tempDir } from "./temp-dir.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "..", "scripts/directory-branch.mjs");

const FAKES = {
  npm: `
const a = process.argv.slice(2);
const version = process.env.FAKE_VERSION;
if (a[0] === "view") console.log(JSON.stringify({ latest: version }));
else {
  const to = a[a.indexOf("--pack-destination") + 1];
  const from = fs.mkdtempSync(path.join(process.env.WORK, "pack-"));
  fs.mkdirSync(path.join(from, "package/dist"), { recursive: true });
  fs.writeFileSync(path.join(from, "package/package.json"), JSON.stringify({ version }));
  fs.writeFileSync(path.join(from, "package/dist/cli.js"), process.env.FAKE_BODY + "\\r\\n");
  require("node:child_process").execFileSync("tar", ["czf", path.join(to, "s.tgz"), "-C", from, "package"]);
  console.log("s.tgz");
}`,
  gh: `
const a = process.argv.slice(2);
if (a[0] === "repo") console.log("o/r");
else process.exit(a.includes("refs/tags/v" + process.env.FAKE_VERSION) && !process.env.FAKE_NO_ATTESTATION ? 0 : 1);`,
};

function setup() {
  const work = tempDir("sphica-directory-test-");
  const env: NodeJS.ProcessEnv = { ...process.env, WORK: work };
  // Set by a hook that runs the tests, these would point git at the real repository
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  Object.assign(env, {
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  });
  const bin = path.join(work, "bin");
  fs.mkdirSync(bin);
  for (const [name, body] of Object.entries(FAKES)) {
    const file = path.join(bin, `${name}.cjs`);
    fs.writeFileSync(file, `const fs = require("node:fs"); const path = require("node:path");\n${body}`);
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${file}" "$@"\n`, {
      mode: 0o755,
    });
  }
  env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
  const origin = path.join(work, "origin.git");
  const clone = path.join(work, "clone");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, env, encoding: "utf8" }).trim();
  git("init", "--quiet", "--bare", origin);
  git("init", "--quiet", clone);
  git("-C", clone, "remote", "add", "origin", origin);
  fs.writeFileSync(path.join(clone, "mine.txt"), "uncommitted");
  // An ignore rule of the repository must not leave the build out
  fs.writeFileSync(path.join(clone, ".git/info/exclude"), "dist/\n");
  const publish = (version: string, body: string, extra: Record<string, string> = {}, args: string[] = []) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: clone,
      encoding: "utf8",
      env: { ...env, FAKE_VERSION: version, FAKE_BODY: body, ...extra },
    });
  const tip = () =>
    git("-C", origin, "for-each-ref", "--format=%(objectname)", `refs/heads/${DIRECTORY_BRANCH}`);
  return { publish, tip, origin, clone, git };
}

test("puts the published tarball on the branch, one commit per release, and leaves the checkout alone", () => {
  const { publish, tip, origin, clone, git } = setup();
  const dry = publish("1.2.9", "a", {}, ["--dry-run"]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(tip(), "", "a dry run pushes nothing");

  const first = publish("1.2.9", "a");
  assert.equal(first.status, 0, first.stderr);
  assert.equal(git("-C", origin, "ls-tree", "-r", "--name-only", tip()), "dist/cli.js\npackage.json");
  assert.equal(
    execFileSync("git", ["-C", origin, "cat-file", "blob", `${tip()}:dist/cli.js`], { encoding: "utf8" }),
    "a\r\n",
    "the bytes are the tarball's",
  );
  const created = tip();

  const again = publish("1.2.9", "a");
  assert.equal(again.status, 0, again.stderr);
  assert.equal(tip(), created, "the same files make no commit");

  // 1.2.10 is newer than 1.2.9, although it sorts before it as text
  const second = publish("1.2.10", "b");
  assert.equal(second.status, 0, second.stderr);
  assert.equal(
    git("-C", origin, "log", "--format=%s", tip()),
    "chore: publish sphica 1.2.10\nchore: publish sphica 1.2.9",
  );
  assert.equal(git("-C", clone, "status", "--porcelain"), "?? mine.txt");
});

test("refuses an older version, other files under a published version, and a tarball without the attestation", () => {
  const { publish, tip } = setup();
  assert.equal(publish("1.2.10", "b").status, 0);
  const before = tip();
  for (const [result, message] of [
    [publish("1.2.9", "a"), /newer than 1\.2\.9/],
    [publish("1.2.10", "changed"), /already holds 1\.2\.10 with other files/],
    [publish("1.2.11", "c", { FAKE_NO_ATTESTATION: "1" }), /no SBOM attestation/],
  ] as const) {
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
  assert.equal(tip(), before);
});

test("an origin that cannot be read is a failure, not a missing branch", () => {
  const { publish, origin } = setup();
  fs.rmSync(origin, { recursive: true });
  const result = publish("1.2.9", "a");
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /holds sphica/);
});

test("release:status names a branch behind npm, and does not take an unread one for a missing one", () => {
  assert.deepEqual(branchReport("1.2.3", "1.2.3"), { line: "1.2.3", issue: null, unknown: null });
  for (const version of ["1.2.2", null])
    assert.match(branchReport(version, "1.2.3").issue ?? "", /not at npm latest/);
  const unread = branchReport(undefined, "1.2.3");
  assert.equal(unread.issue, null);
  assert.match(unread.unknown ?? "", /cannot observe/);
});
