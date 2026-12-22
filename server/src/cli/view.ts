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

type Stream = NodeJS.WriteStream;

/**
 * In a terminal, breaks a line between words before the terminal would break it, and starts each continuation with lead. A character
 * outside ASCII counts as two columns, the most one takes. A pipe gets the line whole: its reader could not rejoin a path cut midway
 */
function wrap(line: string, lead: string, stream: Stream): string {
  if (!stream.isTTY) return line;
  const room = Math.max(20, stream.columns || 80);
  // In a narrow terminal the blanks at the start leave room for the text
  const blanks = (text: string) => text.slice(0, Math.floor(room / 2));
  const next = `\n${blanks(lead)}`;
  const widthOf = (text: string) => [...text].reduce((sum, c) => sum + (c === "\t" ? 8 : c > "~" ? 2 : 1), 0);
  let out = blanks(/^ */.exec(line)?.[0] ?? "");
  let column = out.length;
  let gap = "";
  const put = (text: string) => {
    if (column + widthOf(gap + text) > room) {
      out += next;
      column = next.length - 1;
      gap = "";
    }
    out += gap + text;
    column += widthOf(gap + text);
    gap = "";
  };
  for (const [i, piece] of line.trimStart().split(SGR).entries()) {
    if (i % 2) out += piece;
    else
      for (const word of piece.match(/\s+|\S+/g) ?? []) {
        if (/^\s/.test(word)) gap += word;
        // A word that no line holds, such as a long path, breaks anywhere
        else if (widthOf(word) > room - next.length + 1) for (const c of word) put(c);
        else put(word);
      }
  }
  return out;
}

/** Joins into one line (headings, closing lines). Callers pass outside text through plain / inline first */
const oneLine = (text: string) => clean(text).replace(/[\n\t]+/g, " ");

export const title = (text: string, stream: Stream = process.stdout): string =>
  wrap(oneLine(text), "  ", stream);

/** A section heading (after a blank line with gap) */
export const section = (text: string, gap = false): string =>
  `${gap ? "\n" : ""}${wrap(`  ${oneLine(text)}`, "    ", process.stdout)}`;

/** Content lines, each indented by 2 or more */
export const indent = (text: string, stream: Stream = process.stdout): string =>
  clean(text)
    .split("\n")
    .map((l) => (l ? wrap(`  ${l}`, `  ${/^ */.exec(l)?.[0]}  `, stream) : ""))
    .join("\n");

/** The closing line. It is the only line besides the heading at the line start, so newlines collapse into one line (no forged lines) */
export const closing = (text: string, stream: Stream = process.stdout): string =>
  wrap(oneLine(text), "  ", stream);

/** The reason and the Stopped line that close output already opened with title */
export const stopped = (reason: string, stream: Stream = process.stdout): string =>
  [indent(reason, stream), closing(`${mark("fail")} Stopped`, stream)].join("\n");

/** A whole output for something that stopped before it opened. stream is where the caller prints it */
export const failure = (head: string, reason: string, stream: Stream = process.stdout): string =>
  [title(head, stream), stopped(reason, stream)].join("\n");

/** One step of a command to run. after is what to do once it has run */
export type Step = { who: string; command: string; after: string | null };

/** Steps of commands to run, each on a line of its own so it can be copied as is */
export const steps = (heading: string, items: Step[], note: string): string =>
  [
    `    ${oneLine(heading)}:`,
    ...items.map((x) => `      ${x.who}: ${x.command}${x.after ? `, then ${x.after}` : ""}`),
    `      ${oneLine(note)}`,
  ].join("\n");
