#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Puts the published npm tarball on the branch Anthropic's plugin directory reads. Run after a release finished:
// node scripts/directory-branch.mjs [--dry-run]. It takes the tarball from npm, not from a local build, so the branch holds what users
// install, and it never touches the working tree or the index.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { DIRECTORY_BRANCH, branchStep, branchTip } from "./lib/directory-branch.mjs";
import { attestationArgs } from "./lib/release-finish.mjs";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });
const run = (command, args, options = {}) =>
  execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options }).trim();
const git = (args, env = {}) => run("git", args, { env: { ...process.env, ...env } });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-directory-"));
try {
  const version = JSON.parse(run("npm", ["view", "sphica", "dist-tags", "--json"])).latest;
  const repo = run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
  const tgz = path.join(
    dir,
    run("npm", ["pack", `sphica@${version}`, "--silent", "--pack-destination", dir]),
  );
  if (spawnSync("gh", attestationArgs(tgz, repo, `v${version}`), { stdio: "ignore" }).status !== 0)
    throw new Error(`the npm tarball of ${version} has no SBOM attestation from release.yml at v${version}`);
  run("tar", ["xzf", tgz, "-C", dir]);
  const files = path.join(dir, "package");
  const packed = JSON.parse(fs.readFileSync(path.join(files, "package.json"), "utf8")).version;
  if (packed !== version) throw new Error(`the tarball of ${version} holds ${packed}`);

  // The owner's attributes and ignore files could change or leave out a file, so neither is read
  const scratch = {
    GIT_DIR: git(["rev-parse", "--absolute-git-dir"]),
    GIT_WORK_TREE: files,
    GIT_INDEX_FILE: path.join(dir, "index"),
  };
  const plain = ["-c", "core.autocrlf=false", "-c", `core.attributesFile=${os.devNull}`];
  run("git", [...plain, "add", "--all", "--force", "."], { cwd: files, env: { ...process.env, ...scratch } });
  const tree = git(["write-tree"], scratch);

  const tip = branchTip(git);
  const step = branchStep({ version, tree }, tip);
  if (step === "same") {
    console.log(`${DIRECTORY_BRANCH} already holds sphica ${version}`);
  } else if (values["dry-run"]) {
    console.log(`would ${step} ${DIRECTORY_BRANCH} with sphica ${version} (dry run)`);
  } else {
    const parent = tip ? ["-p", tip.commit] : [];
    const commit = git(["commit-tree", tree, ...parent, "-m", `chore: publish sphica ${version}`]);
    execFileSync("git", ["push", "origin", `${commit}:refs/heads/${DIRECTORY_BRANCH}`], { stdio: "inherit" });
    console.log(`${DIRECTORY_BRANCH} holds sphica ${version} (${commit})`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
