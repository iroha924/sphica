#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Puts the published npm tarball on the branch Anthropic's plugin directory reads. Run after a release finished:
// node scripts/directory-branch.mjs [--dry-run]. It takes the tarball from npm, not from a local build, so the branch holds what users
// install, and it never touches the working tree or the index. release:status reads the dry run's exit code (EXIT).

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  DIRECTORY_BRANCH,
  EXIT,
  Refused,
  branchTip,
  isRelease,
  missingRules,
  needsUpdate,
} from "./lib/directory-branch.mjs";
import { attestationArgs } from "./lib/release-finish.mjs";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });
const run = (command, args, options = {}) =>
  execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options }).trim();
const git = (args) => run("git", args);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-directory-"));

/** The git tree of a version's npm tarball, once its attestation holds */
function treeOf(version, repo) {
  const to = fs.mkdtempSync(path.join(dir, "version-"));
  const tgz = path.join(to, run("npm", ["pack", `sphica@${version}`, "--silent", "--pack-destination", to]));
  const verified = spawnSync("gh", attestationArgs(tgz, repo, `v${version}`), {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (verified.status !== 0)
    throw new Error(
      `could not verify the SBOM attestation of sphica ${version} from release.yml at v${version}`,
    );
  run("tar", ["xzf", tgz, "-C", to]);

  // A git directory of its own that shares only the objects: the repository's and the owner's attributes would change the bytes
  const gitDir = path.join(to, "git");
  run("git", ["init", "--quiet", "--bare", "--template=", gitDir]);
  const env = {
    ...process.env,
    GIT_DIR: gitDir,
    GIT_WORK_TREE: path.join(to, "package"),
    GIT_OBJECT_DIRECTORY: path.resolve(git(["rev-parse", "--git-path", "objects"])),
    GIT_ATTR_NOSYSTEM: "1",
  };
  const plain = ["-c", "core.autocrlf=false", "-c", `core.attributesFile=${os.devNull}`];
  run("git", [...plain, "add", "--all", "--force", "."], { cwd: env.GIT_WORK_TREE, env });
  return run("git", ["write-tree"], { env });
}

try {
  const latest = JSON.parse(run("npm", ["view", "sphica", "dist-tags", "--json"])).latest;
  if (!isRelease(latest)) throw new Error(`npm latest is not a release version: ${JSON.stringify(latest)}`);
  // npm prints a lone version as a string, not a list
  const published = [JSON.parse(run("npm", ["view", "sphica", "versions", "--json"]))].flat();
  const repo = run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
  const tip = branchTip(git);
  const update = needsUpdate(latest, tip, published, (version) => treeOf(version, repo));
  const missing = missingRules(
    JSON.parse(run("gh", ["api", `repos/${repo}/rules/branches/${DIRECTORY_BRANCH}`])),
  );
  if (missing.length)
    throw new Refused(`no ruleset on ${DIRECTORY_BRANCH} restricts ${missing.join(", ")}; add it first`);
  if (!update) {
    console.log(`${DIRECTORY_BRANCH} holds sphica ${latest}, the same files as npm`);
  } else if (values["dry-run"]) {
    console.log(`would put sphica ${latest} on ${DIRECTORY_BRANCH} (dry run)`);
    process.exitCode = EXIT.behind;
  } else {
    const parent = tip ? ["-p", tip.commit] : [];
    const commit = git([
      "commit-tree",
      treeOf(latest, repo),
      ...parent,
      "-m",
      `chore: publish sphica ${latest}`,
    ]);
    execFileSync("git", ["push", "origin", `${commit}:refs/heads/${DIRECTORY_BRANCH}`], { stdio: "inherit" });
    console.log(`${DIRECTORY_BRANCH} holds sphica ${latest} (${commit})`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = error instanceof Refused ? EXIT.refused : 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
