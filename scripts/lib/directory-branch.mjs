// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The branch Anthropic's plugin directory reads: the published npm tarball's files at its root, one commit per release.
// main does not track the build, and the directory reads only a folder in the repository.

export const DIRECTORY_BRANCH = "claude-directory";

/** directory-branch's exit codes besides 0 (done, or nothing to do) and 1 (something could not be read or pushed) */
export const EXIT = { behind: 2, refused: 3 };

/** The branch is in a state this script may not push to: someone has to look first */
export class Refused extends Error {}

const RELEASE = /^\d+\.\d+\.\d+$/;
export const isRelease = (version) => typeof version === "string" && RELEASE.test(version);

/** The branch on origin, or null when origin has none. Throws when origin cannot be read, so that is never taken for "none" */
export function branchTip(git) {
  const ref = `refs/heads/${DIRECTORY_BRANCH}`;
  // ls-remote also matches on the end of a ref (it returns `a/refs/heads/<branch>` too), so select by exact name
  const line = git(["ls-remote", "origin", ref])
    .split("\n")
    .map((l) => l.split("\t"))
    .find(([, name]) => name === ref);
  if (!line) return null;
  const commit = line[0];
  git(["fetch", "--quiet", "--no-tags", "origin", ref]);
  let version = null;
  try {
    version = JSON.parse(git(["show", `${commit}:package.json`])).version;
  } catch {
    // Whoever pushed it left no readable package.json: needsUpdate refuses it
  }
  return { commit, tree: git(["rev-parse", `${commit}^{tree}`]), version };
}

/**
 * Whether the branch needs the latest version. Its own version is only a claim, so nothing is decided from it until its files are
 * those of that version on npm (`published`: every version npm has, `treeOf`: the tree of one version's tarball).
 */
export function needsUpdate(latest, tip, published, treeOf) {
  if (!tip) return true;
  const { commit, version } = tip;
  if (!isRelease(version) || !published.includes(version))
    throw new Refused(`${DIRECTORY_BRANCH} names no version npm has; find out who pushed ${commit}`);
  if (tip.tree !== treeOf(version))
    throw new Refused(
      `${DIRECTORY_BRANCH} holds other files than sphica ${version} on npm; find out who pushed ${commit}`,
    );
  if (version.localeCompare(latest, undefined, { numeric: true }) > 0)
    throw new Refused(
      `${DIRECTORY_BRANCH} holds ${version}, newer than npm latest ${latest}; publish a fixed newer version`,
    );
  return version !== latest;
}

/** The rules a branch must have before anything goes on it: without them, a write token ships code past the npm-release approval */
export function missingRules(rules) {
  const active = new Set(rules.map((r) => r.type));
  return ["creation", "update", "deletion", "non_fast_forward"].filter((type) => !active.has(type));
}

/** release:status's line for the branch, from the exit code of a dry run (null when it was stopped) */
export function branchReport(status) {
  const command = "node scripts/directory-branch.mjs";
  if (status === 0) return { line: "same as npm latest", issue: null, unknown: null };
  if (status === EXIT.behind)
    return {
      line: "not at npm latest",
      issue: `the ${DIRECTORY_BRANCH} branch is not at npm latest: run ${command}`,
      unknown: null,
    };
  if (status === EXIT.refused)
    return {
      line: "needs a look",
      issue: `the ${DIRECTORY_BRANCH} branch cannot be updated: ${command} --dry-run says why`,
      unknown: null,
    };
  return { line: "unknown", issue: null, unknown: `cannot compare the ${DIRECTORY_BRANCH} branch with npm` };
}
