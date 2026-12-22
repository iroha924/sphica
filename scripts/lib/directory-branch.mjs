// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The branch Anthropic's plugin directory reads: the published npm tarball's files at its root, one commit per release.
// main does not track the build, and the directory reads only a folder in the repository.

export const DIRECTORY_BRANCH = "claude-directory";

const parts = (version) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!m) throw new Error(`not a release version: ${JSON.stringify(version)}`);
  return m.slice(1).map(Number);
};

function older(a, b) {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i !== -1 && x[i] < y[i];
}

/** What to do with the branch for the published version, or an error when moving it would go back or change a published version */
export function branchStep(next, tip) {
  parts(next.version);
  if (!tip) return "create";
  if (tip.tree === next.tree) return "same";
  if (tip.version === next.version)
    throw new Error(
      `${DIRECTORY_BRANCH} already holds ${tip.version} with other files; find out who pushed it`,
    );
  if (older(next.version, tip.version))
    throw new Error(`${DIRECTORY_BRANCH} holds ${tip.version}, newer than ${next.version}`);
  return "update";
}

/** The branch on origin, or null when origin has none. Throws when origin cannot be read, so that is never taken for "none" */
export function branchTip(git) {
  const ref = `refs/heads/${DIRECTORY_BRANCH}`;
  const commit = git(["ls-remote", "origin", ref]).split("\t")[0];
  if (!commit) return null;
  git(["fetch", "--quiet", "--no-tags", "origin", ref]);
  return {
    commit,
    tree: git(["rev-parse", `${commit}^{tree}`]),
    version: JSON.parse(git(["show", `${commit}:package.json`])).version,
  };
}

/** release:status's line for the branch: `version` is null when origin has no branch, undefined when it could not be read */
export function branchReport(version, latest) {
  const line = version === undefined ? "unknown" : (version ?? "none");
  return {
    line,
    issue:
      version !== undefined && latest && version !== latest
        ? `the ${DIRECTORY_BRANCH} branch is not at npm latest: run node scripts/directory-branch.mjs`
        : null,
    unknown: version === undefined ? `cannot observe the ${DIRECTORY_BRANCH} branch` : null,
  };
}
