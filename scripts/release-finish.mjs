#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Checks a merged release and creates its GitHub Release from the notes recorded before approval (release.yml's finish job).
// --notes-digest --pull <N> prints that record in prepare; --dry-run checks the release main names and writes nothing.
// The arguments and checks are in .agents/skills/plugin-release/SKILL.md (Shipping steps 5 and 8). Needs GH_TOKEN and GITHUB_REPOSITORY.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { fetchPluginTag, gitIn, treeOf } from "./lib/plugin-tag.mjs";
import { ATTESTED, attestationArgs, releaseMerge, releaseNotes } from "./lib/release-finish.mjs";
import { pluginTag, VERSION_SOURCES } from "./lib/release-scope.mjs";

const { values } = parseArgs({
  options: {
    tag: { type: "string" },
    commit: { type: "string" },
    merge: { type: "string" },
    pull: { type: "string" },
    tgz: { type: "string" },
    "approved-notes": { type: "string" },
    "dry-run": { type: "boolean", default: false },
    "notes-digest": { type: "boolean", default: false },
  },
});
const dryRun = values["dry-run"];
const repo = process.env.GITHUB_REPOSITORY;
if (!repo) throw new Error("pass GITHUB_REPOSITORY");
const run = (command, args) => execFileSync(command, args, { encoding: "utf8" }).trim();
const git = gitIn(process.cwd());
const succeeds = (command, args) => spawnSync(command, args, { stdio: "ignore" }).status === 0;
class Stop extends Error {}
const fail = (message) => {
  throw new Stop(message);
};

/** The version the marketplace entry at a revision names, undefined when it names no plugin tag */
const marketplaceVersion = (revision) => {
  const { file, pick } = VERSION_SOURCES.marketplace;
  return pick(JSON.parse(git(["show", `${revision}:${file}`])));
};
const digest = (notes) => createHash("sha256").update(notes).digest("hex");
// The PR's Release notes, which must exist before anything is published
const prNotes = (pull) => {
  const pr = JSON.parse(run("gh", ["api", `repos/${repo}/pulls/${pull}`]));
  const notes = releaseNotes(pr.body);
  if (notes === null) fail(`PR #${pull} has no Release notes section, or it is empty`);
  return { pr, notes };
};

try {
  if (values["notes-digest"]) {
    if (!/^\d+$/.test(values.pull ?? "")) fail("pass --pull as a PR number");
    console.log(digest(prNotes(values.pull).notes));
  } else {
    finish(values);
  }
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}

function finish({ tag, commit, merge, pull, tgz }) {
  if (dryRun) {
    // The release main names stands in for the one this run would finish. The newest tag would not do: one whose pull request never
    // merged cannot be deleted
    run("git", ["fetch", "--quiet", "origin", "main"]);
    const live = marketplaceVersion("FETCH_HEAD");
    // An entry that names no plugin tag has no release to check
    if (!live) {
      console.log("main names no plugin tag yet, so there is no release to check (dry run)");
      return;
    }
    tag = `v${live}`;
    commit = run("git", ["rev-parse", `${tag}^{commit}`]);
    merge = releaseMerge(run("git", ["log", "FETCH_HEAD", "--merges", "--format=%H %P"]), commit);
    if (!merge) fail(`no merge commit on main has ${tag} (${commit}) as its second parent`);
    const pulls = JSON.parse(run("gh", ["api", `repos/${repo}/commits/${commit}/pulls`]));
    pull = String(pulls.find((candidate) => candidate.head?.sha === commit)?.number ?? "");
  }
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag ?? "")) fail("pass --tag v<version>");
  for (const [name, sha] of Object.entries({ commit, merge })) {
    if (!/^[0-9a-f]{40}$/.test(sha ?? "")) fail(`pass --${name} as a 40-character sha`);
  }
  if (!/^\d+$/.test(pull ?? "")) fail("pass --pull as a PR number");
  const approved = values["approved-notes"];
  if (!dryRun && !/^[0-9a-f]{64}$/.test(approved ?? ""))
    fail("pass --approved-notes as the sha256 prepare recorded");
  if (!dryRun && !tgz) fail("pass --tgz <the tarball publish attested>");
  const version = tag.slice(1);

  // 1. The tag, the PR, and the merge all name the same commit, and the merge brought in exactly its tree
  const tagged = run("git", ["rev-parse", `${tag}^{commit}`]);
  if (tagged !== commit) fail(`${tag} points to ${tagged}, not ${commit}`);
  // The Release is created from the remote tag, which could have moved after publish. For an annotated tag, take the `^{}` line
  const refs = run("git", ["ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`])
    .split("\n")
    .map((line) => line.split("\t"));
  const remote =
    refs.find(([, ref]) => ref === `refs/tags/${tag}^{}`)?.[0] ??
    refs.find(([, ref]) => ref === `refs/tags/${tag}`)?.[0];
  if (remote !== commit) fail(`remote tag ${tag} points to ${remote ?? "nothing"}, not ${commit}`);
  const pr = JSON.parse(run("gh", ["api", `repos/${repo}/pulls/${pull}`]));
  if (pr.head?.sha !== commit)
    fail(`PR #${pull} has head ${pr.head?.sha ?? "unknown"}, not the tag commit ${commit}`);
  if (pr.base?.ref !== "main") fail(`PR #${pull} targets ${pr.base?.ref ?? "unknown"}, not main`);
  if (pr.merged !== true || pr.merge_commit_sha !== merge) fail(`PR #${pull} is not merged at ${merge}`);
  if (run("git", ["rev-parse", `${merge}^2`]) !== commit) fail(`${merge} does not merge ${tag} (${commit})`);
  if (!succeeds("git", ["diff", "--quiet", commit, merge])) fail(`the tree of ${merge} differs from ${tag}`);

  // 2. The tarball is the one the publish job attested, and the tag users install from holds its files
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-release-finish-"));
  try {
    if (dryRun) {
      tgz = path.join(dir, `sphica-${version}.tgz`);
      run("gh", ["release", "download", tag, "--repo", repo, "--pattern", path.basename(tgz), "--dir", dir]);
    }
    for (const [kind, predicate] of Object.entries(ATTESTED)) {
      if (!succeeds("gh", attestationArgs(tgz, repo, tag, predicate)))
        fail(`the tarball of ${version} has no ${kind} attestation from release.yml at ${tag}`);
    }
    const plugin = fetchPluginTag(git, version);
    if (!plugin) fail(`${pluginTag(version)} is not on origin`);
    // A change to what stands beside plugin/ must not fail its own dry run against a tag made before it
    const part = dryRun ? ":plugin" : "^{tree}";
    const packed = treeOf(git, tgz, path.join(dir, "tag"));
    if (git(["rev-parse", `${plugin}${part}`]) !== git(["rev-parse", `${packed}${part}`]))
      fail(`${pluginTag(version)} does not hold the files of the attested tarball`);

    // 3. The merge made it what users install
    const live = marketplaceVersion(merge);
    if (live !== version) fail(`the marketplace on main names ${live ?? "no version"}, not ${version}`);

    // 4. The owner reviewed the notes in the PR body; a release without them goes back to the owner
    const notes = releaseNotes(pr.body);
    if (notes === null) fail(`PR #${pull} has no Release notes section, or it is empty`);
    if (!dryRun && digest(notes) !== approved) {
      fail(
        "the Release notes changed after the owner approved; ask the owner and create the Release by hand",
      );
    }

    if (dryRun) {
      console.log(
        `${tag}: tree, attestations, plugin tag, marketplace, and Release notes check out (dry run)`,
      );
      return;
    }

    // 5. Create the Release once; a rerun finds it and moves on
    if (!succeeds("gh", ["release", "view", tag, "--repo", repo])) {
      const notesFile = path.join(dir, "notes.md");
      fs.writeFileSync(notesFile, `${notes}\n`);
      run("gh", [
        "release",
        "create",
        tag,
        tgz,
        "--repo",
        repo,
        "--verify-tag",
        "--title",
        tag,
        "--notes-file",
        notesFile,
      ]);
    }
    // A merge by GITHUB_TOKEN does not close the issues the PR closes, so close the ones still open
    const linked = JSON.parse(
      run("gh", ["pr", "view", pull, "--repo", repo, "--json", "closingIssuesReferences"]),
    );
    for (const { number } of linked.closingIssuesReferences ?? []) {
      if (!Number.isInteger(number)) continue;
      // closingIssuesReferences carries no state, so read it from the issue
      const { state } = JSON.parse(
        run("gh", ["issue", "view", String(number), "--repo", repo, "--json", "state"]),
      );
      if (state !== "OPEN") continue;
      run("gh", [
        "issue",
        "close",
        String(number),
        "--repo",
        repo,
        "--reason",
        "completed",
        "--comment",
        `Closed by #${pull}, released in ${tag}.`,
      ]);
    }
    const { url, isDraft } = JSON.parse(
      run("gh", ["release", "view", tag, "--repo", repo, "--json", "url,isDraft"]),
    );
    // gh publishes a release only after its file is uploaded, so a draft is one an earlier run was stopped in
    if (isDraft)
      fail(`the GitHub Release of ${tag} is a draft: delete the draft, not the tag, and rerun finish`);
    const commentFile = path.join(dir, "comment.md");
    fs.writeFileSync(
      commentFile,
      `${tag} is released: the marketplace on main names ${pluginTag(version)}, that tag holds the files of the tarball, and the tarball's SBOM and provenance attestations verify.\n\nGitHub Release: ${url}\n`,
    );
    run("gh", ["pr", "comment", pull, "--repo", repo, "--body-file", commentFile]);
    console.log(`${tag}: released (${url})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
