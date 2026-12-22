// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

/** The versions of Sphica's user installs in `claude plugin list --json` that Claude Code uses. One turned off counts only when no other is on, as in doctor */
export function claudeVersions(plugins) {
  const installs = plugins.filter((p) => p.id?.startsWith("sphica@") && p.scope === "user");
  const on = installs.filter((p) => p.enabled !== false);
  return (on.length ? on : installs.slice(0, 1)).map((p) => p.version ?? "unknown");
}
