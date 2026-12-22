// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The branch Anthropic's plugin directory reads: the published npm tarball's files at its root, one commit per release.
// main does not track the build, and the directory reads only a folder in the repository.

export const DIRECTORY_BRANCH = "claude-directory";

/** directory-branch's exit codes besides 0 (done, or nothing to do) and 1 (something could not be read or pushed) */
export const EXIT = { differs: 2, unprotected: 3, unprotectedAndDiffers: 4 };

/** The branch on origin, or null when origin has none. Throws when origin cannot be read, so that is never taken for "none" */
export function branchTip(git) {
  const ref = `refs/heads/${DIRECTORY_BRANCH}`;
  // ls-remote also matches on the end of a ref (it returns `a/refs/heads/<branch>` too), so select by exact name
  const line = git(["ls-remote", "origin", ref])
    .split("\n")
    .map((l) => l.split("\t"))
    .find(([, name]) => name === ref);
  if (!line) return null;
  git(["fetch", "--quiet", "--no-tags", "origin", ref]);
  return { commit: line[0], tree: git(["rev-parse", `${line[0]}^{tree}`]) };
}

const NEEDED = ["creation", "update", "deletion", "non_fast_forward"];
// GitHub's id for the admin role, the only one that may bypass. The owner is this repository's only admin
const ADMIN = 5;
const adminOnly = (ruleset) =>
  Array.isArray(ruleset?.bypass_actors) &&
  ruleset.bypass_actors.every((a) => a.actor_type === "RepositoryRole" && a.actor_id === ADMIN);

/**
 * The rules the branch still needs: without them, a write token ships code past the npm-release approval. `rules` are the active rules on
 * the branch, which do not say who bypasses them, so each counts only when its ruleset (`rulesetOf`) lets admins alone do so.
 */
export function missingRules(rules, rulesetOf) {
  const guarding = new Set(
    [...new Set(rules.map((r) => r.ruleset_id))].filter((id) => adminOnly(rulesetOf(id))),
  );
  return NEEDED.filter((type) => !rules.some((r) => r.type === type && guarding.has(r.ruleset_id)));
}

/** Who made a commit and what they called it, on one line, short, and quoted: whoever pushed it chose both */
export const madeBy = (git, commit) => {
  const said = git(["log", "-1", "--format=%an: %s", commit]).replace(/[^\p{L}\p{N}\p{P} -~]/gu, "?");
  return `by its author: ${JSON.stringify(said.slice(0, 120))}`;
};

/** release:status's line for the branch, from the exit code of a dry run (null when it was stopped) */
export function branchReport(status) {
  const command = "node scripts/directory-branch.mjs";
  if (status === 0) return { line: "same files as npm latest", issue: null, unknown: null };
  if (status === EXIT.differs)
    return {
      line: "not the files of npm latest",
      issue: `the ${DIRECTORY_BRANCH} branch does not hold npm latest: run ${command}`,
      unknown: null,
    };
  if (status === EXIT.unprotected || status === EXIT.unprotectedAndDiffers)
    return {
      line: status === EXIT.unprotected ? "not protected" : "not protected, and not the files of npm latest",
      issue: `others than the owner can push the ${DIRECTORY_BRANCH} branch: ${command} --dry-run names the missing rules${
        status === EXIT.unprotected ? "" : `. Once they are set, run ${command}`
      }`,
      unknown: null,
    };
  return { line: "unknown", issue: null, unknown: `cannot compare the ${DIRECTORY_BRANCH} branch with npm` };
}
