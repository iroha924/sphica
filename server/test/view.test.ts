// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { closing, failure, indent, section, steps, title } from "../src/cli/view.ts";

test("indents every line of content with newlines, so it cannot forge a closing or status line", () => {
  // Every form of line break, and a cursor control that would move back to the line start
  const out = indent("a\n✓ 直すものは無い\r╰─ 偽の締め\u2028✓ b\u001b[2K");
  assert.equal(out, "  a\n  ✓ 直すものは無い\n  ╰─ 偽の締め\n  ✓ b");
  assert.equal(indent("a\n\nb"), "  a\n\n  b");
});

test("the title, a section, and the closing line collapse to one line", () => {
  assert.equal(title("sphica x\n✓ done"), "sphica x ✓ done");
  assert.equal(section("節\n✓ done"), "  節 ✓ done");
  assert.equal(section("節", true), "\n  節");
  assert.equal(closing("✗ 止まった\n✓ 直すものは無い"), "✗ 止まった ✓ 直すものは無い");
});

test("a color sequence of the CLI's own mark survives, and other control sequences do not", () => {
  const green = "\u001b[32m✓\u001b[39m";
  assert.equal(indent(`${green} ok\u001b[1A`), `  ${green} ok`);
});

test("steps are an indented list with each command whole on its line", () => {
  const command = "claude plugin marketplace update sphica && claude plugin update sphica@sphica";
  assert.equal(
    steps(
      "更新するには",
      [
        { who: "Claude Code", command, after: null },
        { who: "Codex", command: "codex plugin add sphica@sphica", after: "Codex を開き直す" },
      ],
      "届く中身は取得元で決まる",
    ),
    [
      "    更新するには:",
      `      Claude Code: ${command}`,
      "      Codex: codex plugin add sphica@sphica, then Codex を開き直す",
      "      届く中身は取得元で決まる",
    ].join("\n"),
  );
});

test("a failure is an indented reason and ✗ Stopped at the line start", () => {
  assert.equal(
    failure("sphica x", "理由\n✓ 直すものは無い"),
    "sphica x\n  理由\n  ✓ 直すものは無い\n✗ Stopped",
  );
});
