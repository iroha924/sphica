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

/** Runs fn with a stream standing for a terminal of that width, or for a pipe when columns is 0 */
function terminal(stream: NodeJS.WriteStream, columns: number, fn: () => void) {
  const was = { isTTY: stream.isTTY, columns: stream.columns };
  try {
    Object.assign(stream, { isTTY: columns > 0, columns });
    fn();
  } finally {
    Object.assign(stream, was);
  }
}

// Every character outside ASCII takes at most 2 columns, and a tab at most 8
const columnsOf = (line: string) =>
  line.replace(/[^\x20-\x7e\t]/g, "xx").replace(/\t/g, "x".repeat(8)).length;

test("in a terminal of 20 columns or more no line is wider than it, so outside text never reaches column 0", () => {
  const text = `/${"a".repeat(130)} done. Nothing to fix ${"日本語".repeat(40)}\tend of it`;
  terminal(process.stderr, 0, () => {
    for (let width = 20; width <= 130; width++)
      terminal(process.stdout, width, () => {
        const outs = [0, 4, 34, 60].map((lead) => indent(" ".repeat(lead) + text));
        for (const out of [...outs, title(text), closing(text), section(text)]) {
          const [first = "", ...rest] = out.split("\n");
          assert.ok(rest.length > 1, out);
          for (const line of rest) assert.match(line, /^ {2,}\S/, `${width}: ${out}`);
          for (const line of [first, ...rest]) assert.ok(columnsOf(line) <= width, `${width}: ${line}`);
          assert.equal(out.replace(/\s/g, ""), text.replace(/\s/g, ""), "nothing is lost");
        }
      });
  });
});

test("a terminal line breaks between words, colors take no width, and a pipe gets the line whole", () => {
  const text = "Register the project with `/sphica:init` to send its recordings";
  terminal(process.stderr, 0, () => {
    terminal(process.stdout, 40, () => {
      assert.equal(
        indent(text),
        "  Register the project with\n    `/sphica:init` to send its\n    recordings",
      );
      const line = `\u001b[32m✓\u001b[39m ${"a".repeat(34)}`;
      assert.equal(indent(line), `  ${line}`);
    });
    terminal(process.stdout, 0, () => assert.equal(indent(text.repeat(9)), `  ${text.repeat(9)}`));
  });
});

test("a failure on stderr is wrapped to the terminal when only stdout is a pipe", () => {
  terminal(process.stdout, 0, () =>
    terminal(process.stderr, 40, () => {
      for (const line of failure("sphica init", `/${"a".repeat(90)}`, process.stderr).split("\n"))
        assert.ok(columnsOf(line) <= 40, line);
    }),
  );
});
