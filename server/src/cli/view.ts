// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// CLI output: indented text, read by an agent through a Skill or by a person in a terminal. Parts return strings for console.log.
// **Only the heading and the closing line start a line**, so outside text cannot forge a status line (test/view.test.ts, test/cli.test.ts check).
// The commands of steps are the one exception: they stay whole to be copied, and hold no outside text.

import { mark, plain } from "../panel.ts";

// oxlint-disable-next-line no-control-regex -- splits out color sequences (SGR) so they survive cleaning
const SGR = /(\u001b\[[0-9;]*m)/;

/**
 * Keeps colors (such as the mark from panel.ts) and cleans everything else with plain: CR and other line breaks become LF, and cursor
 * and other control sequences are dropped, so outside text cannot move to the line start.
 */
const clean = (text: string): string =>
  text
    .split(SGR)
    .map((piece, i) => (i % 2 ? piece : plain(piece)))
    .join("");

/**
 * In a terminal, breaks a line before the terminal would, and starts each continuation with lead. A character outside ASCII counts as
 * two columns, the most one takes. A pipe gets the line whole: its reader could not rejoin a path cut midway
 */
function wrap(line: string, lead: string): string {
  const room = process.stdout.isTTY ? Math.max(20, process.stdout.columns || 80) : Number.POSITIVE_INFINITY;
  let out = "";
  let column = 0;
  for (const [i, piece] of line.split(SGR).entries()) {
    if (i % 2) {
      out += piece;
      continue;
    }
    for (const character of piece) {
      const width = character === "\t" ? 8 : character > "~" ? 2 : 1;
      if (column + width > room) {
        out += `\n${lead}`;
        column = lead.length;
        if (character === " ") continue;
      }
      out += character;
      column += width;
    }
  }
  return out;
}

/** Joins into one line (headings, closing lines). Callers pass outside text through plain / inline first */
const oneLine = (text: string) => clean(text).replace(/[\n\t]+/g, " ");

export const title = (text: string): string => wrap(oneLine(text), "  ");

/** A section heading (after a blank line with gap) */
export const section = (text: string, gap = false): string =>
  `${gap ? "\n" : ""}${wrap(`  ${oneLine(text)}`, "    ")}`;

/** Content lines, each indented by 2 or more */
export const indent = (text: string): string =>
  clean(text)
    .split("\n")
    .map((l) => (l ? wrap(`  ${l}`, `  ${/^ */.exec(l)?.[0]}  `) : ""))
    .join("\n");

/** The closing line. It is the only line besides the heading at the line start, so newlines collapse into one line (no forged lines) */
export const closing = (text: string): string => wrap(oneLine(text), "  ");

/** The reason and the Stopped line that close output already opened with title */
export const stopped = (reason: string): string =>
  [indent(reason), closing(`${mark("fail")} Stopped`)].join("\n");

export const failure = (head: string, reason: string): string => [title(head), stopped(reason)].join("\n");

/** One step of a command to run. after is what to do once it has run */
export type Step = { who: string; command: string; after: string | null };

/** Steps of commands to run, each on a line of its own so it can be copied as is */
export const steps = (heading: string, items: Step[], note: string): string =>
  [
    `    ${oneLine(heading)}:`,
    ...items.map((x) => `      ${x.who}: ${x.command}${x.after ? `, then ${x.after}` : ""}`),
    `      ${oneLine(note)}`,
  ].join("\n");
