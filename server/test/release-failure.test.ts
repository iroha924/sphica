// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// What release.yml's report-failure job puts on the pull request

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { failureReport } from "../../scripts/lib/release-failure.mjs";

const report = (results: Record<string, string>, released: boolean | null = false) =>
  failureReport({
    needs: Object.fromEntries(Object.entries(results).map(([name, result]) => [name, { result }])),
    tag: "v1.2.3",
    released,
    run: "https://example.com/run",
  });

// A job over its timeout ends as cancelled, and the jobs after it are skipped (seen in v0.6.70 and v0.6.71)
test("a cancelled job is named like a failed one", () => {
  assert.match(
    report({ prepare: "success", publish: "cancelled", merge: "skipped", finish: "skipped" }) ?? "",
    /^v1\.2\.3 release stopped at: publish\. plugin-v1\.2\.3 pushed: no\. Merged into main: no\./,
  );
  assert.match(report({ sbom: "failure", publish: "cancelled" }) ?? "", /stopped at: sbom, publish\./);
});

test("the report says whether the tag was pushed and the pull request merged, and unknown when it could not tell", () => {
  assert.match(
    report({ publish: "success", merge: "success", finish: "failure" }, true) ?? "",
    /stopped at: finish\. plugin-v1\.2\.3 pushed: yes\. Merged into main: yes\./,
  );
  assert.match(report({ publish: "failure" }, null) ?? "", /pushed: unknown\./);
  // The merge job may have merged before it stopped
  assert.match(report({ publish: "success", merge: "cancelled" }, true) ?? "", /Merged into main: unknown\./);
});

test("a run in which no job was stopped has nothing to report", () => {
  assert.equal(report({ publish: "success", merge: "success", finish: "success" }), null);
});
