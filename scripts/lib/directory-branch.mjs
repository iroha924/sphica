// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The branch Anthropic's plugin directory reads: the published npm tarball's files at its root, one commit per release.
// main does not track the build, and the directory reads only a folder in the repository.

export const DIRECTORY_BRANCH = "claude-directory";

/** directory-branch's exit codes besides 0 (the branch holds npm latest) and 1 (it could not compare) */
export const EXIT = { behind: 2, refused: 3 };

/** The branch is in a state no push of this script may build on */
export class Refused extends Error {}

/** The branch on origin, or null when origin has none. Throws when origin cannot be read, so that is never taken for "none" */
export function branchTip(git) {
  const ref = `refs/heads/${DIRECTORY_BRANCH}`;
  const commit = git(["ls-remote", "origin", ref]).split("\t")[0];
  if (!commit) return null;
  git(["fetch", "--quiet", "--no-tags", "origin", ref]);
  let version;
  try {
    version = JSON.parse(git(["show", `${commit}:package.json`])).version;
  } catch {
    version = null;
  }
  // The text comes from whoever pushed the branch, so it is not printed until it is known to be a version
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Refused(`${DIRECTORY_BRANCH} names no release version; find out who pushed ${commit}`);
  return { commit, tree: git(["rev-parse", `${commit}^{tree}`]), version };
}

/** Whether the branch needs the latest version. `treeOf` gives the tree of a version's npm tarball */
export function needsUpdate(latest, tip, treeOf) {
  if (!tip) return true;
  if (tip.version.localeCompare(latest, undefined, { numeric: true }) > 0)
    throw new Refused(
      `${DIRECTORY_BRANCH} holds ${tip.version}, newer than npm latest ${latest}; publish a fixed newer version`,
    );
  if (tip.tree !== treeOf(tip.version))
    throw new Refused(
      `${DIRECTORY_BRANCH} holds other files than sphica ${tip.version} on npm; find out who pushed ${tip.commit}`,
    );
  return tip.version !== latest;
}

/** release:status's line for the branch, from the exit code of a dry run (null when it was stopped) */
export function branchReport(status) {
  const command = "node scripts/directory-branch.mjs";
  if (status === 0) return { line: "same as npm latest", issue: null, unknown: null };
  if (status === EXIT.behind)
    return {
      line: "behind npm latest",
      issue: `the ${DIRECTORY_BRANCH} branch is behind npm latest: run ${command}`,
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
