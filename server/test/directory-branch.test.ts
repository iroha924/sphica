// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// directory-branch as it runs after a release: real git against a throwaway bare origin, with fake npm and gh first on PATH (no network).

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DIRECTORY_BRANCH, EXIT, branchReport, madeBy } from "../../scripts/lib/directory-branch.mjs";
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
else if (a[0] === "api") {
  const at = a[1].replace("repos/o/r/", "");
  const rules = (process.env.FAKE_RULES ?? "creation,update,deletion,non_fast_forward").split(",");
  if (at === "rules/branches/claude-directory") console.log(JSON.stringify(rules.map((type) => ({ type, ruleset_id: 7 }))));
  else if (at === "rulesets/7") console.log(process.env.FAKE_RULESET ?? '{"bypass_actors":[{"actor_type":"RepositoryRole","actor_id":5}]}');
  else process.exit(1);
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
  assert.equal(dry.status, EXIT.differs, dry.stderr);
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

test("puts npm latest back over whatever the branch holds, keeping it in the history", () => {
  const { publish, tip, origin, git, work } = setup();
  assert.equal(publish("1.2.10", "bad").status, 0);
  // npm latest went back to an older version, or the newer one was unpublished
  assert.equal(publish("1.2.9", "a").status, 0);
  assert.equal(git("-C", origin, "log", "--format=%s", "-1", tip()), "chore: publish sphica 1.2.9");
  const other = path.join(work, "other");
  git("clone", "--quiet", "--branch", DIRECTORY_BRANCH, origin, other);
  fs.writeFileSync(path.join(other, "dist/cli.js"), "changed under the same version");
  git("-C", other, "commit", "--quiet", "-am", "x");
  git("-C", other, "push", "--quiet", "origin", DIRECTORY_BRANCH);
  const changed = tip();
  assert.equal(publish("1.2.9", "a", {}, ["--dry-run"]).status, EXIT.differs);
  const back = publish("1.2.9", "a");
  assert.equal(back.status, 0, back.stderr);
  assert.match(back.stdout, new RegExp(`on top of ${changed}`));
  assert.equal(git("-C", origin, "rev-parse", `${tip()}^`), changed);
  assert.equal(
    git("-C", origin, "rev-parse", `${tip()}^{tree}`),
    git("-C", origin, "rev-parse", `${changed}~1^{tree}`),
  );
});

test("reads the branch itself, not another ref whose name ends the same", () => {
  const { publish, tip, origin, git } = setup();
  assert.equal(publish("1.2.9", "a").status, 0);
  git("-C", origin, "update-ref", `refs/heads/a/refs/heads/${DIRECTORY_BRANCH}`, tip());
  assert.equal(publish("1.2.10", "b").status, 0);
  assert.equal(publish("1.2.9", "a", {}, ["--dry-run"]).status, EXIT.differs);
});

test("pushes nothing without the attestation, or while others than admins can push the branch", () => {
  const { publish, tip, origin, git, work } = setup();
  const unattested = publish("1.2.9", "a", { FAKE_NO_ATTESTATION: "1" });
  assert.equal(unattested.status, 1);
  assert.match(unattested.stderr, /could not verify/);
  // A later failure does not hide that others can push the branch
  const both = publish("1.2.9", "a", { FAKE_NO_ATTESTATION: "1", FAKE_RULESET: "{}" }, ["--dry-run"]);
  assert.equal(both.status, EXIT.unprotected);
  assert.match(both.stderr, /needs a ruleset[\s\S]*could not verify/);
  for (const [env, missing] of [
    [{ FAKE_RULES: "deletion,non_fast_forward" }, /restricting creation, update;/],
    // Write's role, an app, and a ruleset that does not say who bypasses it
    [
      { FAKE_RULESET: '{"bypass_actors":[{"actor_type":"RepositoryRole","actor_id":4}]}' },
      /creation, update, deletion/,
    ],
    [
      { FAKE_RULESET: '{"bypass_actors":[{"actor_type":"Integration","actor_id":5}]}' },
      /creation, update, deletion/,
    ],
    [{ FAKE_RULESET: "{}" }, /creation, update, deletion/],
  ] as const) {
    const result = publish("1.2.9", "a", env);
    assert.equal(result.status, EXIT.unprotectedAndDiffers, result.stderr);
    assert.match(result.stderr, missing);
  }
  assert.equal(tip(), "");
  assert.equal(publish("1.2.9", "a").status, 0);
  const open = { FAKE_RULESET: "{}" };
  assert.equal(publish("1.2.9", "a", open, ["--dry-run"]).status, EXIT.unprotected);
  // What was pushed while the branch was open is named, on one line
  const other = path.join(work, "other");
  git("clone", "--quiet", "--branch", DIRECTORY_BRANCH, origin, other);
  fs.writeFileSync(path.join(other, "dist/cli.js"), "changed");
  git("-C", other, "-c", "user.name=some\u001b[8mone", "commit", "--quiet", "-am", "not a release");
  git("-C", other, "push", "--quiet", "origin", DIRECTORY_BRANCH);
  const changed = publish("1.2.9", "a", open, ["--dry-run"]);
  assert.equal(changed.status, EXIT.unprotectedAndDiffers);
  assert.match(changed.stderr, new RegExp(`on it is ${tip()} \\(by its author: "[^"]*: not a release"\\)`));
});

test("an origin that cannot be read is a failure, not a missing branch", () => {
  const { publish, origin } = setup();
  fs.rmSync(origin, { recursive: true });
  const result = publish("1.2.9", "a");
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /holds sphica/);
});

test("release:status names a branch that differs or is not protected, and one it could not compare as unknown", () => {
  assert.equal(branchReport(0).issue, null);
  assert.match(branchReport(EXIT.differs).issue ?? "", /directory-branch\.mjs$/);
  assert.match(branchReport(EXIT.unprotected).issue ?? "", /--dry-run/);
  assert.match(branchReport(EXIT.unprotectedAndDiffers).line, /not protected, and not the files/);
  assert.match(
    madeBy(() => "a\u001b[8m\nb: \u2713 c", "x"),
    /^by its author: "a\?\[8m\?b: \? c"$/,
  );
  for (const status of [1, null]) {
    assert.equal(branchReport(status).issue, null);
    assert.match(branchReport(status).unknown ?? "", /cannot compare/);
  }
});
