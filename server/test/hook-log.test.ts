// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { hookReport, leftOf, startRun } from "../src/hook-log.ts";
import { sphicaHome } from "../src/sqlite.ts";

const T = { project: 8_000, tree: 8_000 };
const dir = () => path.join(sphicaHome(), "hook-log");
const log = (at = Date.now()) => path.join(dir(), `${new Date(at).toISOString().slice(0, 10)}.log`);
beforeEach(() => {
  fs.rmSync(sphicaHome(), { recursive: true, force: true });
  fs.mkdirSync(sphicaHome(), { recursive: true });
});

test("a run with no end is told as cut off at its last step, once it cannot still be running", () => {
  const now = Date.now();
  const run = startRun("capture", "codex", "Stop", T, now);
  run.step("project");
  run.step("worktree");
  assert.deepEqual(hookReport(now + 30_000).cut, {}, "it may still be running");
  assert.deepEqual(hookReport(now + 61_000).cut, { "capture codex Stop, worktree": 1 });
  run.end();
  assert.deepEqual(hookReport(now + 61_000).cut, {});
  assert.equal(hookReport(now + 8 * 86_400_000).runs, 0, "only the last 7 days");
});

test("a step that gave nothing is counted with its reason, and the slowest finished run is named", () => {
  const now = Date.now();
  const slow = startRun("capture", "codex", "UserPromptSubmit", T, now - 5_500);
  slow.step("worktree");
  slow.miss("worktree", "timeout");
  slow.end();
  startRun("deliver", "claude-code", "PreToolUse", T, now).end();
  const r = hookReport(now);
  assert.equal(r.runs, 2);
  assert.deepEqual(r.missed, { "capture codex UserPromptSubmit, worktree (timeout)": 1 });
  assert.equal(r.slowest?.what, "capture codex UserPromptSubmit");
  assert.ok((r.slowest?.ms ?? 0) >= 5_500);
  assert.equal(r.slowest?.step, "start", "the time before its first step");
});

test("an event name from outside is never written, and lines of another shape are passed over", () => {
  startRun("capture", "codex", "secret\nwords", T).end();
  assert.ok(!fs.readFileSync(log(), "utf8").includes("secret"));
  fs.appendFileSync(log(), 'half{\nnull\n[]\n{"id":"x","hook":"evil","at":"2026-01-01"}\n');
  assert.equal(hookReport().runs, 1);
});

test("each day has its own file, a full one takes no new run, and days no report reads are deleted", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  const run = startRun("capture", "codex", "Stop", T, now);
  fs.appendFileSync(log(now), `${"x".repeat(5 * 1024 * 1024)}\n`);
  startRun("capture", "codex", "Stop", T, now).end();
  run.end();
  assert.deepEqual(
    [hookReport(now).runs, hookReport(now + 61_000).cut],
    [1, {}],
    "the run in it still ended",
  );
  fs.writeFileSync(path.join(dir(), "2026-12-01.log"), "");
  fs.writeFileSync(path.join(dir(), "notes.txt"), "");
  // One that cannot be deleted stops neither the others nor today's log
  fs.mkdirSync(path.join(dir(), "2026-11-30.log"));
  startRun("capture", "codex", "Stop", T, now + 86_400_000).end();
  assert.deepEqual(fs.readdirSync(dir()).sort(), [
    "2026-11-30.log",
    "2026-12-20.log",
    "2026-12-21.log",
    "notes.txt",
  ]);
  assert.equal(hookReport(now + 86_400_000).runs, 2);
});

test("with no Sphica directory nothing is made", () => {
  fs.rmSync(sphicaHome(), { recursive: true });
  startRun("capture", "codex", "Stop", T).end();
  assert.ok(!fs.existsSync(sphicaHome()));
});

test("a read gets its own limit or what is left, whichever is less, and never less than 0", () => {
  const now = Date.now();
  assert.equal(leftOf(now + 60_000, 5_000), 5_000);
  const left = leftOf(now + 1_000, 5_000);
  assert.ok(left > 0 && left <= 1_000);
  assert.equal(leftOf(now - 1, 5_000), 0);
});
