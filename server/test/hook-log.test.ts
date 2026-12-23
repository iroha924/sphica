// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { hookReport, leftOf, quietRun, startRun } from "../src/hook-log.ts";
import { sphicaHome } from "../src/sqlite.ts";

const log = () => path.join(sphicaHome(), "hooks.log");
beforeEach(() => {
  fs.rmSync(sphicaHome(), { recursive: true, force: true });
  fs.mkdirSync(sphicaHome(), { recursive: true });
});

test("a run with no end is told as cut off at its last step, once it cannot still be running", () => {
  const now = Date.now();
  const run = startRun("capture", "codex", "Stop", 8_000, now);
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
  const slow = startRun("capture", "codex", "UserPromptSubmit", 8_000, now - 5_500);
  slow.step("worktree");
  slow.miss("worktree", "timeout");
  slow.end();
  startRun("deliver", "claude-code", "PreToolUse", 4_000, now).end();
  const r = hookReport(now);
  assert.equal(r.runs, 2);
  assert.deepEqual(r.missed, { "capture codex UserPromptSubmit, worktree (timeout)": 1 });
  assert.equal(r.slowest?.what, "capture codex UserPromptSubmit");
  assert.ok((r.slowest?.ms ?? 0) >= 5_500);
});

test("an event name from outside is never written, and lines of another shape are passed over", () => {
  startRun("capture", "codex", "secret\nwords", 8_000).end();
  assert.ok(!fs.readFileSync(log(), "utf8").includes("secret"));
  fs.appendFileSync(log(), 'half{\nnull\n[]\n{"id":"x","hook":"evil","at":"2026-01-01"}\n');
  assert.equal(hookReport().runs, 1);
});

test("the log moves aside at its limit and both parts are read; with no Sphica directory nothing is made", () => {
  startRun("capture", "codex", "Stop", 8_000).end();
  fs.appendFileSync(log(), `${"x".repeat(1024 * 1024)}\n`);
  startRun("capture", "codex", "Stop", 8_000).end();
  assert.ok(fs.statSync(log()).size < 1_000);
  assert.equal(hookReport().runs, 2);
  fs.rmSync(sphicaHome(), { recursive: true });
  startRun("capture", "codex", "Stop", 8_000).end();
  assert.ok(!fs.existsSync(sphicaHome()));
});

test("a read gets its own limit or what is left of the run, whichever is less, and never less than 0", () => {
  assert.equal(leftOf(quietRun(60_000), 5_000), 5_000);
  const left = leftOf(quietRun(1_000), 5_000);
  assert.ok(left > 0 && left <= 1_000);
  assert.equal(leftOf(quietRun(1_000, Date.now() - 2_000), 5_000), 0);
});
