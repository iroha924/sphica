// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// What a release run that did not finish says on its pull request (release.yml's report-failure job).

/** The jobs that failed or were cancelled (a job over its timeout ends as cancelled), by name, from the needs context */
const stopped = (needs) =>
  Object.entries(needs)
    .filter(([, { result }]) => result === "failure" || result === "cancelled")
    .map(([name]) => name);

/**
 * The comment, or null when no job was stopped. released is whether the version has its plugin tag, null when origin could not be read;
 * users get the version only once the merge job has succeeded too.
 */
export function failureReport({ needs, tag, released, run }) {
  const jobs = stopped(needs);
  if (!jobs.length) return null;
  const answer = released === null ? "unknown" : released ? "yes" : "no";
  // A merge job that was stopped may have merged first; one that was skipped did not
  const merged = { success: "yes", skipped: "no" }[needs.merge?.result] ?? "unknown";
  return `${tag} release stopped at: ${jobs.join(", ")}. plugin-${tag} pushed: ${answer}. Merged into main: ${merged}.

Run: ${run}
Recover by following the failure paths in .agents/skills/plugin-release/SKILL.md.
`;
}
