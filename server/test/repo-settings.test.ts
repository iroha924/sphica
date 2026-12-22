// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Settings a release relies on that only an admin can read: each is on, off, or unknown, and a failed read is never taken as off.
import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { observe, repoSettings } from "../../scripts/lib/repo-settings.mjs";

type Answer = { status: number | null; body: unknown };
const RULESET = {
  target: "tag",
  enforcement: "active",
  bypass_actors: [],
  conditions: { ref_name: { include: ["refs/tags/plugin-v*"], exclude: [] } },
  rules: [{ type: "update" }, { type: "deletion" }],
};

/** The states gh's answers give, with one ruleset */
function states(immutable: Answer, actions: Answer, ruleset: Answer = { status: 200, body: RULESET }) {
  const answers: Record<string, Answer> = {
    "repos/o/r/immutable-releases": immutable,
    "repos/o/r/actions/permissions": actions,
    "repos/o/r/rulesets?per_page=100": { status: 200, body: [{ id: 1 }] },
    "repos/o/r/rulesets/1": ruleset,
  };
  const gh = ([, endpoint]: string[]) => {
    const answer = answers[endpoint ?? ""];
    if (answer?.status !== 200)
      throw Object.assign(new Error("gh failed"), {
        stderr: answer?.status ? `(HTTP ${answer.status})` : "",
      });
    return JSON.stringify(answer.body);
  };
  return repoSettings(gh, "o/r").map((s) => s.state);
}

test("each setting is on, off, or unknown from the status and body gh returned", () => {
  const on = { status: 200, body: { enabled: true } };
  const pinned = { status: 200, body: { sha_pinning_required: true } };
  assert.deepEqual(states(on, pinned), ["on", "on", "on"]);
  assert.deepEqual(
    states({ status: 200, body: { enabled: false } }, { status: 200, body: { sha_pinning_required: false } }),
    ["off", "off", "on"],
  );
  // A 404 may be a wrong repository name or no access, so it is not taken as off
  assert.deepEqual(states({ status: 404, body: null }, pinned), ["unknown", "on", "on"]);
  for (const unseen of [
    { status: null, body: null },
    { status: 403, body: null },
    { status: 200, body: {} },
  ])
    assert.deepEqual(states(unseen, unseen), ["unknown", "unknown", "on"], JSON.stringify(unseen));
  assert.deepEqual(
    repoSettings(() => "{}", null).map((s) => s.state),
    ["unknown", "unknown", "unknown"],
  );
});

test("observe takes the HTTP status from gh's error text and never guesses one", () => {
  assert.deepEqual(
    observe(() => '{"enabled":true}', "x"),
    { status: 200, body: { enabled: true } },
  );
  const failing = (stderr: string) => () => {
    throw Object.assign(new Error("gh failed"), { stderr });
  };
  assert.deepEqual(observe(failing("gh: Not Found (HTTP 404)\n"), "x"), { status: 404, body: null });
  assert.deepEqual(observe(failing("gh: Must have admin rights (HTTP 403)\n"), "x"), {
    status: 403,
    body: null,
  });
  assert.deepEqual(observe(failing("error connecting to api.github.com\n"), "x"), {
    status: null,
    body: null,
  });
  assert.deepEqual(
    observe(() => "not json", "x"),
    { status: null, body: null },
  );
});

test("plugin tags count as guarded only when an active ruleset stops everyone from replacing and deleting them", () => {
  const tags = (ruleset: Answer) =>
    states({ status: 404, body: null }, { status: 404, body: null }, ruleset)[2];
  assert.equal(tags({ status: 200, body: RULESET }), "on");
  for (const [name, change] of Object.entries({
    disabled: { enforcement: "disabled" },
    "a branch ruleset": { target: "branch" },
    "someone bypasses it": { bypass_actors: [{ actor_type: "RepositoryRole", actor_id: 5 }] },
    "it does not say who bypasses it": { bypass_actors: undefined },
    "other tags": { conditions: { ref_name: { include: ["refs/tags/v*"], exclude: [] } } },
    "some plugin tags left out": {
      conditions: { ref_name: { include: ["refs/tags/plugin-v*"], exclude: ["refs/tags/plugin-v1*"] } },
    },
    "deletion only": { rules: [{ type: "deletion" }] },
    "the run may not create one": {
      rules: [{ type: "creation" }, { type: "update" }, { type: "deletion" }],
    },
  }))
    assert.equal(tags({ status: 200, body: { ...RULESET, ...change } }), "off", name);
  assert.equal(tags({ status: 403, body: null }), "unknown");
});
