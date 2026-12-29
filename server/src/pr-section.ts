// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The part of a pull request body that pr_notes drafted from saved records, told by its first and last line. Harvest takes no quote and
// no closing reference from it, so a record copied into a pull request does not come back as a new one; glean takes none as the author's own words. The lines only reserve the
// part: anyone can write them, so they prove nothing about who made it. Imports nothing, since both servers use it.

export const SECTION_BEGIN = "[sphica records: begin]";
export const SECTION_END = "[sphica records: end]";

/** A line without white space beside it or the marks GitHub's quote reply puts before each line */
const bare = (line: string): string => line.replace(/^[\s>]+/, "").trimEnd();

/** Whether a line is read as one end of a section */
export const isMarker = (line: string): boolean => [SECTION_BEGIN, SECTION_END].includes(bare(line));

const BREAK = /(\r\n?|[\n\v\f\u0085\u2028\u2029])/;

/** A byte range, end excluded */
export type ByteRange = readonly [start: number, end: number];

/**
 * The byte ranges of the sections, marker lines included, and whether a marker without its partner is left. A line is a marker when
 * nothing but white space or quote marks stand beside it, and lines break where a text shown on a screen breaks (panel.ts); no other Markdown is read, since a copy from a terminal can lose the fence.
 */
export function sections(body: string): { spans: ByteRange[]; unpaired: boolean } {
  const spans: ByteRange[] = [];
  let unpaired = false;
  let open: number | null = null;
  let at = 0;
  // The capture keeps each break after its line
  const parts = body.split(BREAK);
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i] ?? "";
    const end = at + Buffer.byteLength(line, "utf8");
    const mark = bare(line);
    if (mark === SECTION_BEGIN) open ??= at;
    else if (mark === SECTION_END) {
      if (open === null) unpaired = true;
      else spans.push([open, end]);
      open = null;
    }
    at = end + Buffer.byteLength(parts[i + 1] ?? "", "utf8");
  }
  return { spans, unpaired: unpaired || open !== null };
}

/**
 * The byte ranges harvest may not quote from, or null when it may quote nothing of the text: one that was cut or masked before it was
 * kept, or is cut at a NUL when read (cutByNul), can have lost a marker, so where the section stood is unknown. In a text kept as it was, a lone marker is a line someone wrote.
 */
export function offLimits(body: string, altered: boolean): ByteRange[] | null {
  const { spans, unpaired } = sections(body);
  return altered && unpaired ? null : spans;
}

/** The ranges whose words are no one's own: those off limits, or all of a text that lost one end of a section */
export const copiedRanges = (body: string, altered: boolean): ByteRange[] =>
  offLimits(body, altered) ?? [[0, Buffer.byteLength(body, "utf8")]];

/** Why nothing of a text can be told apart from a copied section, to follow the name of the source */
export const LOST_END =
  'cut or masked, it lost one end of a "Sphica records" section, so which of its words are copied cannot be told; quote another source, or leave this out';

/** What stands where a section was taken out: not white space, so no phrase runs across it, and no character a body holds */
const TAKEN_OUT = "\u0000";

/** A body with a mark of its own in place of each section, so the words on either side stay apart. */
export function withoutSections(body: string): string {
  const { spans } = sections(body);
  if (!spans.length) return body;
  const bytes = Buffer.from(body, "utf8");
  let out = "";
  let at = 0;
  for (const [start, end] of spans) {
    out += bytes.subarray(at, start).toString("utf8") + TAKEN_OUT;
    at = end;
  }
  return out + bytes.subarray(at).toString("utf8");
}

/**
 * The text without HTML comments, which GitHub does not show. An opener never closed hides the rest, as on GitHub. A comment around the
 * place of a section leaves that mark, since the words on either side of it are still not one phrase.
 * One pass with indexOf: a lazy regex rescans the rest of the body after every opener that never closes.
 */
export function visible(body: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = body.indexOf("<!--", at);
    if (open < 0) return out + body.slice(at);
    out += body.slice(at, open);
    const close = body.indexOf("-->", open + 4);
    if (close < 0) return out;
    if (body.slice(open, close).includes(TAKEN_OUT)) out += TAKEN_OUT;
    at = close + 3;
  }
}

/** A phrase that makes GitHub close an issue: owner/repo#N, an issue URL, or #N, with the repository in group 1 or 2 and N in 3 */
export const CLOSES =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+\/[\w.-]+)#|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|#)(\d{1,9})\b/gi;
