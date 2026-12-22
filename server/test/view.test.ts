// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { closing, failure, indent, section, steps, title } from "../src/cli/view.ts";

test("indents every line of content with newlines, so it cannot forge a closing or status line", () => {
  // Every form of line break, and a cursor control that would move back to the line start
  const out = indent("a\n✓ nothing to fix\r✗ a forged close\u2028✓ b\u001b[2K");
  assert.equal(out, "  a\n  ✓ nothing to fix\n  ✗ a forged close\n  ✓ b");
  assert.equal(indent("a\n\nb"), "  a\n\n  b");
});

test("the title, a section, and the closing line collapse to one line", () => {
  assert.equal(title("sphica x\n✓ done"), "sphica x ✓ done");
  assert.equal(section("part\n✓ done"), "  part ✓ done");
  assert.equal(section("part", true), "\n  part");
  assert.equal(closing("✗ stopped\n✓ nothing to fix"), "✗ stopped ✓ nothing to fix");
});

test("a color sequence of the CLI's own mark survives, and other control sequences do not", () => {
  const green = "\u001b[32m✓\u001b[39m";
  assert.equal(indent(`${green} ok\u001b[1A`), `  ${green} ok`);
});

test("steps are an indented list with each command whole on its line", () => {
  const command = "claude plugin marketplace update sphica && claude plugin update sphica@sphica";
  assert.equal(
    steps(
      "To update",
      [
        { who: "Claude Code", command, after: null },
        { who: "Codex", command: "codex plugin add sphica@sphica", after: "reopen Codex" },
      ],
      "The source decides what arrives",
    ),
    [
      "    To update:",
      `      Claude Code: ${command}`,
      "      Codex: codex plugin add sphica@sphica, then reopen Codex",
      "      The source decides what arrives",
    ].join("\n"),
  );
});

test("a failure is an indented reason and ✗ Stopped at the line start", () => {
  assert.equal(
    failure("sphica x", "the reason\n✓ nothing to fix"),
    "sphica x\n  the reason\n  ✓ nothing to fix\n✗ Stopped",
  );
});

test("in a terminal no line is wider than the terminal, so outside text never reaches column 0", (t) => {
  const was = { isTTY: process.stdout.isTTY, columns: process.stdout.columns };
  t.after(() => Object.assign(process.stdout, was));
  Object.assign(process.stdout, { isTTY: true, columns: 40 });
  const text = `/${"a".repeat(38)}done. Nothing to fix ${"日本語".repeat(12)}\tend`;
  for (const out of [indent(text), indent(`    ${text}`), title(text), closing(text), section(text)]) {
    const [first = "", ...rest] = out.split("\n");
    assert.ok(rest.length > 1, out);
    for (const line of rest) assert.match(line, /^ {2,}\S/, out);
    // Every character outside ASCII takes at most 2 columns
    for (const line of [first, ...rest])
      assert.ok(line.replace(/[^\x20-\x7e]/g, "xx").replace(/\t/g, "x".repeat(8)).length <= 40, line);
  }
  const green = "\u001b[32m✓\u001b[39m";
  assert.equal(indent(`${green} ok`), `  ${green} ok`, "colors take no width");
  Object.assign(process.stdout, { isTTY: false });
  assert.equal(indent(text), `  ${text}`, "a pipe gets the line whole");
});
