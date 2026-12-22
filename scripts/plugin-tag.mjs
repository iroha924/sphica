#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Pushes the tag users install from, made from a packed tarball. release.yml's plugin-tag job runs it after the owner's approval.
// Usage: node scripts/plugin-tag.mjs --tgz <tarball> [--remote <origin>] (pushing to GitHub needs GH_TOKEN or a gh login)
// It never replaces a tag: a version that has one is released already.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { gitIn, pluginTags, treeOf } from "./lib/plugin-tag.mjs";
import { pluginTag } from "./lib/release-scope.mjs";

const { tgz, remote } = parseArgs({
  options: { tgz: { type: "string" }, remote: { type: "string", default: "origin" } },
}).values;
if (!tgz) throw new Error("pass --tgz <tarball>");

const git = gitIn(process.cwd());
const work = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-plugin-tag-"));
try {
  const tree = treeOf(git, tgz, work);
  const { version } = JSON.parse(git(["show", `${tree}:plugin/package.json`]));
  const tag = pluginTag(version);
  if (pluginTags(git, remote).some((found) => found.version === version))
    throw new Error(`${tag} is already on ${remote}; bump the version and release again`);
  const bot = { NAME: "github-actions[bot]", EMAIL: "41898282+github-actions[bot]@users.noreply.github.com" };
  const commit = git(["commit-tree", tree, "-m", `chore: publish sphica ${version}`], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: bot.NAME,
      GIT_AUTHOR_EMAIL: bot.EMAIL,
      GIT_COMMITTER_NAME: bot.NAME,
      GIT_COMMITTER_EMAIL: bot.EMAIL,
    },
  });
  // gh hands git the token from its own environment, so the token is in no argument and no file. The empty value drops other helpers
  const helper = "credential.https://github.com.helper";
  const auth = ["-c", `${helper}=`, "-c", `${helper}=!gh auth git-credential`];
  git([...auth, "push", "--quiet", remote, `${commit}:refs/tags/${tag}`]);
  console.log(`${tag}: ${commit}, the files of ${path.basename(tgz)}`);
} catch (error) {
  // git's own words (a refused push, an unreachable remote) are in stderr
  console.error(
    error instanceof Error ? [error.message, error.stderr].filter(Boolean).join("\n") : String(error),
  );
  process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
