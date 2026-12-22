// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// directory-branch as it runs after a release: real git against a throwaway bare origin, with fake npm and gh first on PATH (no network).

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DIRECTORY_BRANCH, EXIT, branchReport } from "../../scripts/lib/directory-branch.mjs";
import { tempDir } from "./temp-dir.ts";

const SCRIPT = path.resolve(import.meta.dirname, "..", "..", "scripts/directory-branch.mjs");

const FAKES = {
  npm: `
const a = process.argv.slice(2);
const registry = path.join(process.env.WORK, "registry.json");
const bodies = fs.existsSync(registry) ? JSON.parse(fs.readFileSync(registry, "utf8")) : {};
if (a[0] === "view" && a[2] === "versions") console.log(JSON.stringify(Object.keys(bodies)));
else if (a[0] === "view") {
  bodies[process.env.FAKE_VERSION] = process.env.FAKE_BODY;
  fs.writeFileSync(registry, JSON.stringify(bodies));
  console.log(JSON.stringify({ latest: process.env.FAKE_VERSION }));
} else {
  const version = a[1].slice("sphica@".length);
  const to = a[a.indexOf("--pack-destination") + 1];
  const from = fs.mkdtempSync(path.join(process.env.WORK, "pack-"));
  fs.mkdirSync(path.join(from, "package/dist"), { recursive: true });
  fs.writeFileSync(path.join(from, "package/package.json"), JSON.stringify({ version }));
  fs.writeFileSync(path.join(from, "package/dist/cli.js"), bodies[version] + "\\r\\n");
  require("node:child_process").execFileSync("tar", ["czf", path.join(to, "s.tgz"), "-C", from, "package"]);
  console.log("s.tgz");
}`,
  gh: `
const a = process.argv.slice(2);
if (a[0] === "repo") console.log("o/r");
else if (a[0] === "api") {
  if (a[1] !== "repos/o/r/rules/branches/claude-directory") process.exit(1);
  const rules = process.env.FAKE_RULES ?? "creation,update,deletion,non_fast_forward";
  console.log(JSON.stringify(rules.split(",").map((type) => ({ type }))));
}
else process.exit(a.some((x) => x.startsWith("refs/tags/v")) && !process.env.FAKE_NO_ATTESTATION ? 0 : 1);`,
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
  // Neither the repository's ignore rules nor its line-ending settings may change what goes on the branch
  fs.writeFileSync(path.join(clone, ".git/info/exclude"), "dist/\n");
  fs.writeFileSync(path.join(clone, ".git/info/attributes"), "* text\n");
  git("-C", clone, "config", "core.autocrlf", "true");
  const publish = (version: string, body: string, extra: Record<string, string> = {}, args: string[] = []) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: clone,
      encoding: "utf8",
      env: { ...env, FAKE_VERSION: version, FAKE_BODY: body, ...extra },
    });
  const tip = () =>
    git("-C", origin, "for-each-ref", "--format=%(objectname)", `refs/heads/${DIRECTORY_BRANCH}`);
  return { publish, tip, origin, clone, git, work };
}

test("puts the published tarball on the branch, one commit per release, and leaves the checkout alone", () => {
  const { publish, tip, origin, clone, git } = setup();
  const dry = publish("1.2.9", "a", {}, ["--dry-run"]);
  assert.equal(dry.status, EXIT.behind, dry.stderr);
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

  assert.equal(publish("1.2.9", "a", {}, ["--dry-run"]).status, 0);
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
  for (const [result, status, message] of [
    [publish("1.2.9", "a"), EXIT.refused, /holds 1\.2\.10, newer than npm latest 1\.2\.9/],
    [publish("1.2.10", "changed"), EXIT.refused, /holds other files than sphica 1\.2\.10 on npm/],
    [publish("1.2.11", "c", { FAKE_NO_ATTESTATION: "1" }), 1, /could not verify/],
  ] as const) {
    assert.equal(result.status, status, result.stderr);
    assert.match(result.stderr, message);
  }
  assert.equal(tip(), before);
});

test("refuses to build on a branch someone else changed, whatever version it names", () => {
  for (const [file, text, message] of [
    ["dist/cli.js", "changed", /holds other files than sphica 1\.2\.9 on npm/],
    ["package.json", '{"version":"1.2.9\\u001b[2K\\nok"}', /names no version npm has/],
    ["package.json", '{"version":["1.2.9"]}', /names no version npm has/],
    ["package.json", '{"version":"0.0.1"}', /names no version npm has/],
    ["package.json", '{"version":"99.0.0"}', /names no version npm has/],
    ["package.json", "not json", /names no version npm has/],
  ] as const) {
    const { publish, tip, origin, git, work } = setup();
    assert.equal(publish("1.2.9", "a").status, 0);
    const other = path.join(work, "other");
    git("clone", "--quiet", "--branch", DIRECTORY_BRANCH, origin, other);
    fs.writeFileSync(path.join(other, file), text);
    git("-C", other, "commit", "--quiet", "-am", "x");
    git("-C", other, "push", "--quiet", "origin", DIRECTORY_BRANCH);
    const before = tip();
    for (const version of ["1.2.9", "1.2.10"]) {
      const result = publish(version, "a", {}, ["--dry-run"]);
      assert.equal(result.status, EXIT.refused, result.stderr);
      assert.match(result.stderr, message);
      assert.equal(publish(version, "a").status, EXIT.refused);
    }
    assert.equal(tip(), before);
  }
});

test("reads the branch itself, not another ref whose name ends the same", () => {
  const { publish, origin, git, work } = setup();
  assert.equal(publish("1.2.9", "a").status, 0);
  const other = path.join(work, "other");
  git("clone", "--quiet", "--branch", DIRECTORY_BRANCH, origin, other);
  git("-C", other, "push", "--quiet", "origin", `HEAD:refs/heads/a/refs/heads/${DIRECTORY_BRANCH}`);
  fs.writeFileSync(path.join(other, "dist/cli.js"), "changed");
  git("-C", other, "commit", "--quiet", "-am", "x");
  git("-C", other, "push", "--quiet", "origin", DIRECTORY_BRANCH);
  assert.equal(publish("1.2.9", "a", {}, ["--dry-run"]).status, EXIT.refused);
});

test("pushes nothing while the branch is not protected, or npm latest is a prerelease", () => {
  const { publish, tip } = setup();
  const open = publish("1.2.9", "a", { FAKE_RULES: "deletion,non_fast_forward" });
  assert.equal(open.status, EXIT.refused, open.stderr);
  assert.match(open.stderr, /no ruleset .*creation, update/);
  const pre = publish("1.3.0-rc.1", "a");
  assert.equal(pre.status, 1, pre.stderr);
  assert.match(pre.stderr, /not a release version/);
  assert.equal(tip(), "");
});

test("an origin that cannot be read is a failure, not a missing branch", () => {
  const { publish, origin } = setup();
  fs.rmSync(origin, { recursive: true });
  const result = publish("1.2.9", "a");
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /holds sphica/);
});

test("release:status names a branch behind or changed, and reports one it could not compare as unknown", () => {
  assert.deepEqual(branchReport(0), { line: "same as npm latest", issue: null, unknown: null });
  assert.match(branchReport(EXIT.behind).issue ?? "", /directory-branch\.mjs$/);
  assert.match(branchReport(EXIT.refused).issue ?? "", /--dry-run/);
  for (const status of [1, null]) {
    assert.equal(branchReport(status).issue, null);
    assert.match(branchReport(status).unknown ?? "", /cannot compare/);
  }
});
