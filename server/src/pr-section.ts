// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The part of a pull request body that pr_notes drafted from saved records, told by its first and last line. Harvest takes no quote and
// no closing reference from it, so a record copied into a pull request does not come back as a new one. The lines only reserve the
// part: anyone can write them, so they prove nothing about who made it. Imports nothing, since both servers use it.

export const SECTION_BEGIN = "[sphica records: begin]";
export const SECTION_END = "[sphica records: end]";

/** A byte range, end excluded */
export type ByteRange = readonly [start: number, end: number];

/**
 * The byte ranges of the sections, marker lines included, and whether a marker without its partner is left. A line is a marker when
 * nothing but white space stands beside it; no Markdown is read, since a copy from a terminal can lose the fence or gain an indent.
 */
export function sections(body: string): { spans: ByteRange[]; unpaired: boolean } {
  const spans: ByteRange[] = [];
  let unpaired = false;
  let open: number | null = null;
  let at = 0;
  for (const line of body.split("\n")) {
    const end = at + Buffer.byteLength(line, "utf8");
    const mark = line.trim();
    if (mark === SECTION_BEGIN) open ??= at;
    else if (mark === SECTION_END) {
      if (open === null) unpaired = true;
      else spans.push([open, end]);
      open = null;
    }
    at = end + 1;
  }
  return { spans, unpaired: unpaired || open !== null };
}

/**
 * The byte ranges harvest may not quote from. A text too long to keep whole lost its middle, and a marker with it: where the section
 * stood is then unknown, so nothing of that text can be quoted. In a whole text a lone marker is only a line someone wrote.
 */
export function offLimits(body: string, truncated: boolean): ByteRange[] {
  const { spans, unpaired } = sections(body);
  return truncated && unpaired ? [[0, Buffer.byteLength(body, "utf8")]] : spans;
}

/** A body with each section replaced by a line of its own that no phrase runs across, so the words on either side stay apart. */
export function withoutSections(body: string): string {
  const { spans } = sections(body);
  if (!spans.length) return body;
  const bytes = Buffer.from(body, "utf8");
  let out = "";
  let at = 0;
  for (const [start, end] of spans) {
    out += `${bytes.subarray(at, start).toString("utf8")}\n;\n`;
    at = end;
  }
  return out + bytes.subarray(at).toString("utf8");
}

/** A phrase that makes GitHub close an issue: owner/repo#N, an issue URL, or #N, with the repository in group 1 or 2 and N in 3 */
export const CLOSES =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+\/[\w.-]+)#|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|#)(\d{1,9})\b/gi;
