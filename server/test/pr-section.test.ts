// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import test from "node:test";
import {
  CLOSES,
  offLimits,
  SECTION_BEGIN,
  SECTION_END,
  sections,
  withoutSections,
} from "../src/pr-section.ts";

const cut = (body: string) =>
  sections(body).spans.map(([a, b]) => Buffer.from(body, "utf8").subarray(a, b).toString("utf8"));

test("a section runs from its first marker line to its last, in bytes", () => {
  const inside = `${SECTION_BEGIN}\n1. 決定\n${SECTION_END}`;
  assert.deepEqual(cut(`前の文\n\`\`\`text\n${inside}\n\`\`\`\n後の文`), [inside]);
  const crlf = `${SECTION_BEGIN}\r\none\r\n${SECTION_END}`;
  assert.deepEqual(cut(`before\r\n${crlf}\r\nafter`), [crlf]);
  // An indented copy, and one at the very end
  assert.deepEqual(cut(`x\n    ${SECTION_BEGIN}\n    y\n    ${SECTION_END}  `), [
    `    ${SECTION_BEGIN}\n    y\n    ${SECTION_END}  `,
  ]);
});

test("a section is found whatever its lines break with, at its own bytes", () => {
  for (const eol of ["\r", "\r\n", "\v", "\f", "\u0085", "\u2028", "\u2029"]) {
    const inside = [SECTION_BEGIN, "1. \u6c7a\u5b9a", SECTION_END].join(eol);
    assert.deepEqual(cut(["\u524d", inside, "after"].join(eol)), [inside], JSON.stringify(eol));
  }
});

test("a second begin stays inside the first section, and two sections are two", () => {
  const nested = `${SECTION_BEGIN}\n${SECTION_BEGIN}\nx\n${SECTION_END}`;
  assert.deepEqual(cut(nested), [nested]);
  assert.equal(sections(nested).unpaired, false);
  const one = `${SECTION_BEGIN}\na\n${SECTION_END}`;
  assert.deepEqual(cut(`${one}\nbetween\n${one}`), [one, one]);
});

test("a marker inside a sentence is not one, and a lone one closes off nothing", () => {
  assert.deepEqual(sections(`see ${SECTION_BEGIN} here\n${SECTION_END}`), { spans: [], unpaired: true });
  assert.deepEqual(sections(`${SECTION_BEGIN}\nmy own words`), { spans: [], unpaired: true });
  assert.deepEqual(offLimits(`${SECTION_BEGIN}\nmy own words`, false), []);
});

test("a cut or masked text that kept one marker is off limits as a whole", () => {
  const body = `前\n[9 bytes in the middle not saved]\ndecided\n${SECTION_END}\nmine`;
  assert.equal(offLimits(body, true), null);
  assert.deepEqual(offLimits("no marker at all", true), []);
});

test("a section in a quote reply is one too", () => {
  const quoted = `> ${SECTION_BEGIN}\n> one\n> ${SECTION_END}`;
  assert.deepEqual(cut(`${quoted}\n\nI agree`), [quoted]);
  assert.deepEqual(cut(quoted.replaceAll("> ", ">> ")), [quoted.replaceAll("> ", ">> ")]);
});

test("words on either side of a section never read as one phrase", () => {
  assert.equal(withoutSections("whole"), "whole");
  const left = withoutSections(`Fixes\n${SECTION_BEGIN}\nCloses #3\n${SECTION_END}\n#12\nCloses #4`);
  assert.deepEqual(
    [...left.matchAll(CLOSES)].map((m) => m[3]),
    ["4"],
  );
});
