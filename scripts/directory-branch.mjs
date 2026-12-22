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
import { DIRECTORY_BRANCH, EXIT, branchTip, madeBy, missingRules } from "./lib/directory-branch.mjs";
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
  const repo = run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
  const api = (where) => JSON.parse(run("gh", ["api", `repos/${repo}/${where}`]));
  const missing = missingRules(api(`rules/branches/${DIRECTORY_BRANCH}`), (id) => api(`rulesets/${id}`));
  if (missing.length) {
    console.error(
      `${DIRECTORY_BRANCH} needs a ruleset that only admins bypass, restricting ${missing.join(", ")}; nothing was pushed`,
    );
    process.exitCode = EXIT.unprotected;
  }
  const tip = branchTip(git);
  const tree = treeOf(latest, repo);
  const differs = tip?.tree !== tree;
  const before = tip ? `${tip.commit} (${madeBy(git, tip.commit)})` : "nothing";
  if (missing.length) {
    if (differs) {
      console.error(`${DIRECTORY_BRANCH} does not hold the files of sphica ${latest}: on it is ${before}`);
      process.exitCode = EXIT.unprotectedAndDiffers;
    }
  } else if (!differs) {
    console.log(`${DIRECTORY_BRANCH} holds sphica ${latest}, the same files as npm`);
  } else if (values["dry-run"]) {
    console.log(`would put sphica ${latest} on ${DIRECTORY_BRANCH}, on top of ${before} (dry run)`);
    process.exitCode = EXIT.differs;
  } else {
    // What was there is replaced whatever it was (an older release, a bad one, files someone else pushed), and stays in the history
    const parent = tip ? ["-p", tip.commit] : [];
    const commit = git(["commit-tree", tree, ...parent, "-m", `chore: publish sphica ${latest}`]);
    execFileSync("git", ["push", "origin", `${commit}:refs/heads/${DIRECTORY_BRANCH}`], { stdio: "inherit" });
    console.log(`${DIRECTORY_BRANCH} holds sphica ${latest} (${commit}), on top of ${before}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  // Others being able to push is worse than not knowing what is there, so that code stays
  process.exitCode ||= 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
