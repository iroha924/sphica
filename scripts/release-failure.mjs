#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Prints what a release run that did not finish says on its pull request (release.yml's report-failure job).
// Usage: NEEDS=<toJSON(needs)> node scripts/release-failure.mjs --tag v1.2.3 --run <url>

import { parseArgs } from "node:util";
import { gitIn, pluginTags } from "./lib/plugin-tag.mjs";
import { failureReport } from "./lib/release-failure.mjs";

const { tag, run } = parseArgs({ options: { tag: { type: "string" }, run: { type: "string" } } }).values;
if (!tag || !run) throw new Error("pass --tag and --run");
let released = null;
try {
  released = pluginTags(gitIn(process.cwd())).some(({ version }) => `v${version}` === tag);
} catch {
  // Unknown is what the report says then; the run already failed for its own reason
}
const report = failureReport({ needs: JSON.parse(process.env.NEEDS ?? ""), tag, released, run });
if (report === null) throw new Error("no job failed or was cancelled, so there is nothing to report");
process.stdout.write(report);
