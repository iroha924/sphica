// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// glean: evidence and corrections added to existing records later, and records written from what the owner points to. Every change cites
// retained text: an owner message, a pull request or issue source, or a file excerpt the CLI reads from git itself. Nothing is rewritten:
// evidence and adoption are added or retracted, anchors are replaced or retired, and a correction is a successor.
import type { Kysely } from "kysely";
import { z } from "zod";
import type { DB } from "./db-types.ts";
import { cutByNul, iso, type Reads } from "./db.ts";
import { blobBytes, blobSize, commitOf, treeEntry } from "./git.ts";
import { itemId } from "./github.ts";
import { EVIDENCE_ROLES } from "./knowledge.ts";
import { locate, type OwnWords, ownWords, refused } from "./own-words.ts";
import { inline } from "./panel.ts";
import { copiedRanges, LOST_END, offLimits } from "./pr-section.ts";
import type { Hint } from "./reconcile.ts";
import {
  anchorProblem,
  type Checked,
  checkRecord,
  prepareRecord,
  repoPath,
  saveRecord,
  settleSaved,
  type Target,
} from "./record.ts";
import { preview } from "./reply-budget.ts";
import {
  commitHeld,
  listFilesIfGone,
  type Probe,
  type RepoFacts,
  refresh,
  repoFacts,
  symbolAt,
  symbolMasked,
} from "./repo-facts.ts";
import { bytes, head, mask, privateKeyRanges, quoteSpan, sha256, withdrawnReason } from "./text.ts";

/** Files larger than this are not excerpted (a generated file or a data dump is not a statement). */
const MAX_FILE = 1024 * 1024;

const SOURCE_REF = z.string().regex(/^s[1-9][0-9]{0,15}$/, "cite a source ref such as s12");
const unit = z.string().min(1).max(200);
/** The unit's revision as read printed it; a unit changed since is refused */
const revision = z.number().int().positive();
const quote = z.string().min(1).max(4000);
const File = z
  .object({
    path: z.string().min(1).max(500),
    commit: z.string().min(1).max(100).default("HEAD"),
    lines: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  })
  .strict();
/** The live anchor a move or a retirement acts on: role and symbol narrow it when the path holds more than one */
const From = z
  .object({
    path: z.string().min(1),
    symbol: z.string().min(1).optional(),
    role: z.enum(["applies_to", "evidence"]).optional(),
  })
  .strict();
const Op = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("add_evidence"),
      unit,
      revision,
      source: SOURCE_REF.optional(),
      file: File.optional(),
      quote,
      // A reconsider quote belongs to an option's condition, which only trace and harvest write; decides pairs with the AI's own
      // adoption, which only a trace adds
      role: z.enum(EVIDENCE_ROLES).exclude(["reconsiders", "decides"]),
      reported_speaker: z.string().trim().min(1).max(100).optional(),
    })
    .strict(),
  z.object({ op: z.literal("adopt"), unit, revision, source: SOURCE_REF, quote }).strict(),
  z
    .object({
      op: z.literal("anchor"),
      unit,
      revision,
      path: z.string().min(1).max(500),
      symbol: z.string().min(1).max(200).optional(),
      role: z.enum(["applies_to", "evidence"]),
      commit: z
        .string()
        .regex(/^[0-9a-f]{40}$/)
        .optional(),
    })
    .strict(),
  z
    .object({
      op: z.literal("replace_anchor"),
      unit,
      revision,
      from: From,
      to: z
        .object({
          path: z.string().min(1).max(500),
          symbol: z.string().min(1).max(200).optional(),
          role: z.enum(["applies_to", "evidence"]),
        })
        .strict(),
      source: SOURCE_REF,
      quote,
    })
    .strict(),
  // Nothing takes its place: the record is no longer delivered on that file
  z
    .object({ op: z.literal("retire_anchor"), unit, revision, from: From, source: SOURCE_REF, quote })
    .strict(),
  z
    .object({
      op: z.literal("retract_evidence"),
      unit,
      revision,
      source: SOURCE_REF,
      // Which piece of evidence from that source, when it holds more than one
      quote: quote.optional(),
      reason_source: SOURCE_REF,
      reason_quote: quote,
    })
    .strict(),
  z
    .object({
      op: z.literal("retract_adoption"),
      unit,
      revision,
      source: SOURCE_REF,
      quote: quote.optional(),
      reason_source: SOURCE_REF,
      reason_quote: quote,
    })
    .strict(),
  z
    .object({ op: z.literal("withdraw"), unit, revision, reason_source: SOURCE_REF, reason_quote: quote })
    .strict(),
  // Search words only, never evidence, so no quote; an empty list clears them
  z
    .object({ op: z.literal("replace_aliases"), unit, revision, aliases: z.array(z.string()).max(12) })
    .strict(),
  // Ends an unresolved conflict between two records; until then automatic delivery holds both back
  z
    .object({
      op: z.literal("resolve_conflict"),
      unit,
      revision,
      with: unit,
      reason_source: SOURCE_REF,
      reason_quote: quote,
    })
    .strict(),
]);
const Glean = z
  .object({ units: z.array(z.unknown()).max(20).default([]), ops: z.array(Op).max(50).default([]) })
  .strict();
type OpInput = z.infer<typeof Op>;

/** A file excerpt read from a commit: the lines asked for, byte for byte (CRLF kept) in raw and masked in text, and where they came from. */
type Excerpt = {
  path: string;
  commit: string;
  blob: string;
  size: number;
  lines: [number, number];
  raw: string;
  text: string;
};

/** Reads lines of a committed file. Throws with the reason for paths outside the repository, links, submodules, binary, and oversized files. */
function readExcerpt(root: string, file: z.infer<typeof File>): Excerpt {
  const p = repoPath(file.path);
  if (!p) throw new Error(`${JSON.stringify(head(file.path, 80))} is not a path inside the repository`);
  let commit: string;
  try {
    commit = commitOf(root, file.commit);
  } catch {
    throw new Error(`${JSON.stringify(head(file.commit, 40))} is not a commit of this repository`);
  }
  const entry = treeEntry(root, commit, p);
  const m = /^(\d{6}) (\w+) ([0-9a-f]{40})\t(.*)$/.exec(entry);
  if (!m || m[4] !== p) throw new Error(`${p} is not in commit ${commit.slice(0, 12)}`);
  const [, mode, type, blob = ""] = m;
  if (mode === "120000") throw new Error(`${p} is a symbolic link; cite the file it points to`);
  if (type !== "blob" || !["100644", "100755"].includes(mode ?? ""))
    throw new Error(`${p} is not a regular file (${type})`);
  const size = blobSize(root, blob);
  if (size > MAX_FILE) throw new Error(`${p} is ${size} bytes, over the ${MAX_FILE}-byte limit`);
  const buf = blobBytes(root, blob, MAX_FILE * 2);
  if (buf.includes(0)) throw new Error(`${p} is binary`);
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    throw new Error(`${p} is not UTF-8 text`);
  }
  // Line starts in bytes; a line ends after its \n, so CRLF stays in the excerpt
  const starts = [0];
  for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a && i + 1 < buf.length) starts.push(i + 1);
  const [a, b] = file.lines;
  if (a > b || b > starts.length)
    throw new Error(`${p} has ${starts.length} lines; lines ${a}-${b} are not in it`);
  const from = starts[a - 1] ?? 0;
  const to = b < starts.length ? (starts[b] ?? buf.length) : buf.length;
  // A cut through a private key leaves BEGIN or END outside the excerpt, where mask() cannot see it
  if (privateKeyRanges(buf.toString("utf8")).some(([s, e]) => s < to && e > from && (s < from || e > to)))
    throw new Error(`${p} lines ${a}-${b} are inside a private key; cite lines outside it`);
  const raw = buf.subarray(from, to).toString("utf8");
  const text = mask(raw);
  // A key name on a line outside the excerpt can mark a value inside it: the text around must not change how the excerpt masks
  const before = buf.subarray(0, from).toString("utf8");
  const after = buf.subarray(to).toString("utf8");
  if (mask(before + raw) !== mask(before) + text || mask(raw + after) !== text + mask(after))
    throw new Error(`${p} lines ${a}-${b} cut through text Sphica masks; cite more lines around it`);
  return { path: p, commit, blob, size, lines: [a, b], raw, text };
}

type Planned = {
  input: OpInput;
  unitId: number;
  lifecycle: string;
  excerpt: Excerpt | null;
  /** The words that give the operation its authority: the adoption, or the reason for moving, retiring, retracting, withdrawing, resolving */
  said: OwnWords<"owner_statement" | "explicit" | "agent"> | null;
  /** The span a retraction removes */
  retracts: [number, number] | null;
  /** The live anchor a replacement retires */
  replaces: number | null;
  /** The live anchor a retirement retires */
  retires: number | null;
  /** The alias set a replacement writes, trimmed and without repeats */
  aliases: string[] | null;
};
export type GleanChecked = { errors: string[]; problems: string[]; units: Checked; ops: Planned[] };

/** What glean reads from the working tree and git: the units' anchors, and each cited file excerpt or why it cannot be read. */
export type GleanFacts = RepoFacts & { excerpts: Map<string, Excerpt | Error> };

const excerptKey = (file: z.infer<typeof File>) => JSON.stringify([file.path, file.commit, file.lines]);

function excerptOf(facts: GleanFacts, file: z.infer<typeof File>): Excerpt | Error {
  const key = excerptKey(file);
  let got = facts.excerpts.get(key);
  if (!got) {
    try {
      if (!facts.root) throw new Error("the repository is not known");
      got = readExcerpt(facts.root, file);
    } catch (e) {
      got = e as Error;
    }
    facts.excerpts.set(key, got);
  }
  return got;
}

/**
 * Reads what a glean record needs from the working tree and git, before the caller takes the write lock. A failed read is kept, not
 * thrown: checkGlean reports it only for an operation its database checks reach.
 */
export function prepareGlean(root: string | null, raw: unknown, probe?: Probe): GleanFacts {
  const parsed = Glean.safeParse(raw);
  const facts: GleanFacts = {
    ...(parsed.success ? prepareRecord(root, { units: parsed.data.units }, probe) : repoFacts(root, probe)),
    excerpts: new Map(),
  };
  for (const op of parsed.success ? parsed.data.ops : []) {
    if (op.op === "add_evidence" && op.file && !op.source) excerptOf(facts, op.file);
    const pinned = op.op === "anchor" ? op : op.op === "replace_anchor" ? op.to : null;
    const rel = pinned && repoPath(pinned.path);
    if (rel) listFilesIfGone(facts, rel);
    if (pinned?.symbol && rel && !symbolMasked(facts, rel, pinned.symbol))
      symbolAt(facts, rel, pinned.symbol);
    if (op.op === "anchor" && op.commit && rel) commitHeld(facts, op.commit, rel);
  }
  return facts;
}

/**
 * Checks a glean record. target.sessionId is the owner's current session: units whose only evidence is that session's owner messages,
 * with no adoption, are kept as unsourced (the owner remembering is not a source).
 */
export async function checkGlean(
  db: Reads,
  target: Target,
  raw: unknown,
  facts: GleanFacts = prepareGlean(target.root, raw),
): Promise<GleanChecked> {
  const parsed = Glean.safeParse(raw);
  if (!parsed.success)
    return {
      // What the caller sent is repeated in a schema error (an unknown key's name), so each part is shown within a size
      errors: parsed.error.issues.map(
        (i) => `${preview(i.path.join(".") || "record", 300)}: ${preview(i.message, 600)}`,
      ),
      problems: [],
      units: {
        errors: [],
        problems: [],
        units: [],
        work: [],
        facts,
      },
      ops: [],
    };
  const units = await checkRecord(db, target, { units: parsed.data.units }, facts);
  const errors = [...units.errors];
  const problems = [...units.problems];
  if (parsed.data.units.length || units.units.length) {
    const sessionOwner = new Set(
      target.sessionId
        ? (
            await db
              .selectFrom("source")
              .select("id")
              .where("session_id", "=", target.sessionId)
              .where("author_kind", "=", "owner")
              .execute()
          ).map((s) => s.id)
        : [],
    );
    for (const u of units.units)
      if (u.adoption.length === 0 && u.evidence.every((e) => sessionOwner.has(e.source))) {
        u.unsourced = true;
        problems.push(
          `${u.key}: its only evidence is the owner's words in this session; ask the owner for a source (an issue or pull request URL, meeting notes, the file and line) before saving; saved without one it is marked unsourced and never used as fact`,
        );
      }
  }
  const ops: Planned[] = [];
  const source = async (ref: string) =>
    db
      .selectFrom("source")
      .select(["id", "kind", "author_kind", "author_association", "text", "truncated", "redacted"])
      .select(cutByNul(["text"]).as("cut"))
      .where("project_id", "=", target.projectId)
      .where("id", "=", Number(ref.slice(1)))
      .executeTakeFirst();
  const span = async (ref: string, q: string, what: string) => {
    const s = await source(ref);
    if (!s) {
      errors.push(`${what}: ${ref} is not a source of this project`);
      return null;
    }
    const at = locate(s.text, q);
    if (!at) {
      errors.push(`${what}: quote not found in ${ref}: "${head(q, 80)}"`);
      return null;
    }
    return { s, at };
  };
  // Words that carry authority: found in the source, by a writer who may speak here, and not only a quotation
  const own = async (ref: string, q: string, policy: "owner" | "maintainer", what: string, who: string) => {
    const found = await source(ref);
    if (!found) {
      errors.push(`${what}: ${ref} is not a source of this project`);
      return null;
    }
    const altered = Boolean(found.truncated || found.redacted || found.cut);
    const s = { ...found, off: copiedRanges(found.text, altered) };
    const words = policy === "owner" ? ownWords(s, q, "owner") : ownWords(s, q, "maintainer");
    if (!refused(words)) return words;
    errors.push(
      words.refused === "missing"
        ? `${what}: quote not found in ${ref}: "${head(q, 80)}"`
        : words.refused === "event"
          ? `${what}: the merge does not adopt a proposal`
          : words.refused === "author"
            ? `${what}: ${who}`
            : words.refused === "copied"
              ? offLimits(s.text, altered) === null
                ? `${what}: ${ref}: ${LOST_END}`
                : `${what}: the quote in ${ref} is only in a "Sphica records" section, which copies records already saved, so it is not the writer's own words; quote words outside it`
              : `${what}: the quote in ${ref} is quoted or in a code block, so it is someone else's words; quote the writer's own`,
    );
    return null;
  };
  // Anchors an operation in this batch replaces, and which operation: a second replacement would leave both new anchors live
  const replaced = new Map<number, number>();
  // Anchors an operation in this batch retires; retirements run before every replacement and every new anchor
  const retired = new Set<number>();
  // Anchors added earlier in this batch, by unit, path, symbol, and role
  const anchored = new Set<string>();
  const places: {
    what: string;
    unit: number;
    rel: string;
    symbol: string | null;
    role: "applies_to" | "evidence";
    commit: string | null;
    name: string;
    /** The operation's index, for a replacement; a plain anchor lands after every replacement of the batch */
    replacing: number | null;
  }[] = [];
  const unsourcedSaid = new Set<number>();
  for (const [i, op] of parsed.data.ops.entries()) {
    const what = `ops.${i} ${op.op} ${op.unit}`;
    const u = await db
      .selectFrom("unit")
      .select(["id", "kind", "lifecycle", "revision", "unsourced"])
      .where("project_id", "=", target.projectId)
      .where("key", "=", op.unit)
      .executeTakeFirst();
    if (!u) {
      errors.push(`${what}: not a record of this project`);
      continue;
    }
    // The flag is frozen with what the record was saved with, so a source found later can only back a successor
    if ((op.op === "add_evidence" || op.op === "adopt") && u.unsourced && !unsourcedSaid.has(u.id)) {
      unsourcedSaid.add(u.id);
      problems.push(
        `${op.unit} is unsourced and cannot become active; adding evidence or adoption does not clear the flag${u.lifecycle === "candidate" ? ". To use this source, save a successor that supersedes it and cites the source" : ""}`,
      );
    }
    if (u.revision !== op.revision) {
      errors.push(
        `${what}: changed since you read it (revision ${op.revision}, now ${u.revision}); read it again`,
      );
      continue;
    }
    let excerpt: Excerpt | null = null;
    let said: Planned["said"] = null;
    if (op.op === "add_evidence") {
      if (!op.source === !op.file) errors.push(`${what}: cite either a source or a file`);
      else if (op.file) {
        try {
          const read = excerptOf(facts, op.file);
          if (read instanceof Error) throw read;
          excerpt = read;
          if ((await forgottenExcerpt(db, target.projectId, excerpt)).same)
            errors.push(
              `${what}: the owner forgot ${excerpt.path} lines ${op.file.lines.join("-")}; cite something else`,
            );
          else if (!locate(excerpt.raw, op.quote))
            errors.push(`${what}: quote not found in ${excerpt.path} lines ${op.file.lines.join("-")}`);
          else if (!quoteSpan(excerpt.raw, excerpt.text, op.quote))
            errors.push(
              `${what}: the quote also appears in text Sphica masks; quote a longer or different part`,
            );
        } catch (e) {
          errors.push(`${what}: ${(e as Error).message}`);
        }
      } else if (op.source) {
        const got = await span(op.source, op.quote, what);
        if (
          got &&
          op.reported_speaker &&
          !(got.s.kind === "session_message" && got.s.author_kind === "owner")
        )
          errors.push(
            `${what}: reported_speaker is for the owner reporting someone else, so it must cite an owner message`,
          );
      }
    }
    if (op.op === "adopt") {
      if (!["decision", "constraint"].includes(u.kind))
        errors.push(`${what}: adoption applies to decisions and constraints`);
      said = await own(op.source, op.quote, "maintainer", what, "only the owner or a maintainer can adopt");
    }
    if (op.op === "anchor" && !repoPath(op.path))
      errors.push(`${what}: the path is not inside the repository`);
    const pinned = op.op === "anchor" ? op : op.op === "replace_anchor" ? op.to : null;
    const pinnedPath = pinned && repoPath(pinned.path);
    if (pinned?.symbol && pinnedPath && symbolMasked(facts, pinnedPath, pinned.symbol))
      errors.push(`${what}: the symbol is text Sphica masks; anchor a name, not a key`);
    if (op.op === "anchor" && op.commit) {
      const rel = repoPath(op.path);
      if (rel && !commitHeld(facts, op.commit, rel))
        errors.push(`${what}: commit ${op.commit.slice(0, 12)} does not hold ${rel} in the repository`);
    }
    // A replacement or a retirement retires exactly the one live anchor its from names
    let replaces: number | null = null;
    let retires: number | null = null;
    if (op.op === "replace_anchor" || op.op === "retire_anchor") {
      if (op.op === "replace_anchor" && !repoPath(op.to.path))
        errors.push(`${what}: the path is not inside the repository`);
      // Moving or retiring a location redirects where the record is delivered, so third-party text cannot do it
      said = await own(
        op.source,
        op.quote,
        "owner",
        what,
        `only the owner's words can ${op.op === "retire_anchor" ? "retire" : "move"} an anchor`,
      );
      const from = repoPath(op.from.path);
      if (!from) errors.push(`${what}: the from path is not inside the repository`);
      else {
        let q = db
          .selectFrom("unit_anchor")
          .select(["id", "path", "symbol", "role", "commit_sha", "line_start", "line_end"])
          .where("unit_id", "=", u.id)
          .where("path", "=", from)
          .where("retired_at", "is", null);
        if (op.from.symbol) q = q.where("symbol", "=", op.from.symbol);
        if (op.from.role) q = q.where("role", "=", op.from.role);
        const live = await q.orderBy("id").execute();
        const name = `${from}${op.from.symbol ? ` ${op.from.symbol}` : ""}${op.from.role ? ` (${op.from.role})` : ""}`;
        const held = live.length === 1 ? live[0] : undefined;
        if (held) {
          // Two live anchors on one place cannot both exist, and replacing a place with itself moves nothing
          if (
            op.op === "replace_anchor" &&
            held.commit_sha === null &&
            held.path === repoPath(op.to.path) &&
            held.symbol === (op.to.symbol ?? null) &&
            held.role === op.to.role
          )
            errors.push(`${what}: the anchor on ${name} is already that place`);
          if (replaced.has(held.id) || retired.has(held.id))
            errors.push(`${what}: another operation in this batch already retires or replaces ${name}`);
          if (op.op === "replace_anchor") {
            replaces = held.id;
            replaced.set(held.id, i);
          } else {
            retires = held.id;
            retired.add(held.id);
          }
        } else if (!live.length) errors.push(`${what}: no live anchor on ${name}`);
        else {
          const which = live.map(
            (a) =>
              `${a.role}${a.symbol ? ` ${inline(head(a.symbol, 80))}` : ""}${a.commit_sha ? ` at ${a.commit_sha.slice(0, 12)}` : ""}${!a.symbol && a.line_start ? ` lines ${a.line_start}-${a.line_end ?? a.line_start}` : ""}`,
          );
          errors.push(
            `${what}: ${live.length} live anchors on ${name} (${which.join("; ")}); give from.symbol or from.role`,
          );
        }
      }
    }
    // A second live anchor on the same place (and commit) could not be told apart from the first by replace_anchor
    const dest = op.op === "anchor" ? op : op.op === "replace_anchor" ? op.to : null;
    const rel = dest ? repoPath(dest.path) : null;
    if (dest && rel) {
      const commit = op.op === "anchor" ? (op.commit ?? null) : null;
      const name = `${rel}${dest.symbol ? ` ${dest.symbol}` : ""}`;
      const k = [u.id, rel, dest.symbol ?? "", dest.role, commit ?? ""].join("\0");
      if (anchored.has(k)) errors.push(`${what}: another operation in this batch already anchors ${name}`);
      anchored.add(k);
      const held = commit !== null && commitHeld(facts, commit, rel);
      const observed =
        dest.role === "evidence" && !held && target.sessionId
          ? (await db
              .selectFrom("edit_observation")
              .select("id")
              .where("session_id", "=", target.sessionId)
              .where("path", "=", rel)
              .executeTakeFirst()) !== undefined
          : false;
      const wrong = anchorProblem(facts, {
        path: rel,
        symbol: dest.symbol && !symbolMasked(facts, rel, dest.symbol) ? dest.symbol : null,
        role: dest.role,
        held,
        observed,
      });
      if (wrong) problems.push(`${what}: ${wrong}`);
      places.push({
        what,
        unit: u.id,
        rel,
        symbol: dest.symbol ?? null,
        role: dest.role,
        commit,
        name,
        replacing: op.op === "replace_anchor" ? i : null,
      });
    }
    if (
      op.op === "retract_evidence" ||
      op.op === "retract_adoption" ||
      op.op === "withdraw" ||
      op.op === "resolve_conflict"
    ) {
      said = await own(
        op.reason_source,
        op.reason_quote,
        "owner",
        what,
        "only the owner's words can retract, withdraw, or resolve",
      );
    }
    // A superseded record is no longer the live answer: only its successors' withdrawal brings it back, and nothing else moves it
    if (op.op === "withdraw") {
      if (u.lifecycle === "superseded")
        errors.push(
          `${what}: ${op.unit} is superseded, so there is nothing live to withdraw (withdraw the record that replaced it, if that one no longer holds)`,
        );
    }
    if (op.op === "resolve_conflict") {
      const open = await db
        .selectFrom("unit_link as l")
        .innerJoin("unit as a", "a.id", "l.from_unit")
        .innerJoin("unit as b", "b.id", "l.to_unit")
        .select("l.from_unit")
        .where("l.kind", "=", "conflicts")
        .where("l.resolved_at", "is", null)
        .where((eb) =>
          eb.or([
            eb.and([eb("a.id", "=", u.id), eb("b.key", "=", op.with)]),
            eb.and([eb("b.id", "=", u.id), eb("a.key", "=", op.with)]),
          ]),
        )
        .where("a.project_id", "=", target.projectId)
        .executeTakeFirst();
      if (!open) errors.push(`${what}: no unresolved conflict between ${op.unit} and ${op.with}`);
    }
    // A retraction names one span: the only live one from that source, or the one its quote cuts
    let retracts: [number, number] | null = null;
    if (op.op === "retract_evidence" || op.op === "retract_adoption") {
      const noun = op.op === "retract_evidence" ? "evidence" : "adoption";
      const live = await db
        .selectFrom(op.op === "retract_evidence" ? "unit_evidence" : "unit_adoption")
        .select(["span_start", "span_end"])
        .where("unit_id", "=", u.id)
        .where("source_id", "=", Number(op.source.slice(1)))
        .where("retracted_at", "is", null)
        .execute();
      const spans = [...new Map(live.map((l) => [`${l.span_start}:${l.span_end}`, l])).values()];
      if (op.quote !== undefined) {
        const got = await span(op.source, op.quote, what);
        // By its words, not by their first place in the source: harvest cites a later one when the first is in a section it may not quote
        const text = Buffer.from(got?.s.text ?? "", "utf8");
        const [hit, ...others] = spans.filter(
          (l) => text.subarray(l.span_start, l.span_end).toString("utf8") === op.quote,
        );
        if (hit && others.length)
          errors.push(
            `${what}: ${others.length + 1} pieces of ${noun} quote those words at different places of ${op.source}, and which one is meant cannot be told; when the whole record is wrong, withdraw it instead`,
          );
        else if (hit) retracts = [hit.span_start, hit.span_end];
        else if (got) errors.push(`${what}: no live ${noun} of ${op.source} quotes that`);
      } else if (spans.length > 1)
        errors.push(`${what}: ${spans.length} pieces of ${noun} cite ${op.source}; add quote to say which`);
      else if (spans[0]) retracts = [spans[0].span_start, spans[0].span_end];
      else errors.push(`${what}: no live ${noun} cites ${op.source}`);
    }
    let aliases: string[] | null = null;
    if (op.op === "replace_aliases") {
      aliases = [...new Set(op.aliases.map((a) => a.trim()))];
      // Unlike trace, nothing is left out: dropping a bad word would write a smaller set than asked, or clear them all
      const bad = aliases.filter((a) => !a || [...a].length > 40 || inline(a) !== a);
      if (bad.length)
        errors.push(
          `${what}: aliases must be 1 to 40 characters; ${bad.map((a) => JSON.stringify(inline(head(a, 60)))).join(", ")}`,
        );
    }
    ops.push({
      input: op,
      unitId: u.id,
      lifecycle: u.lifecycle,
      excerpt,
      said,
      retracts,
      replaces,
      retires,
      aliases,
    });
  }
  // Checked after every op is read, in the order the save runs them: retirements first, then replacements in their order, each placing
  // its new anchor before retiring the old one, and plain anchors last. An anchor retired by then no longer counts as live
  for (const x of places) {
    const gone = [
      ...retired,
      ...[...replaced].filter(([, by]) => x.replacing === null || by < x.replacing).map(([id]) => id),
    ];
    let q = db
      .selectFrom("unit_anchor")
      .select("id")
      .where("unit_id", "=", x.unit)
      .where("path", "=", x.rel)
      .where("role", "=", x.role)
      .where("retired_at", "is", null)
      .where("id", "not in", [...gone, -1]);
    q = x.symbol ? q.where("symbol", "=", x.symbol) : q.where("symbol", "is", null);
    q = x.commit ? q.where("commit_sha", "=", x.commit) : q.where("commit_sha", "is", null);
    const held = await q.executeTakeFirst();
    // A replacement onto its own place is refused above
    if (!held || (x.replacing !== null && replaced.get(held.id) === x.replacing)) continue;
    errors.push(
      replaced.has(held.id)
        ? `${x.what}: a later operation of this batch moves the anchor off ${x.name}; put that replacement before this one, or make the moves in two saves`
        : `${x.what}: the record already has a live anchor on ${x.name}`,
    );
  }
  return { errors, problems, units, ops };
}

/**
 * What the owner forgot of this excerpt (same file, blob, and lines): whether its masked text is among it, which is never stored again,
 * and the last forgotten revision, which new text numbers after.
 */
async function forgottenExcerpt(
  db: Reads,
  projectId: number,
  x: Excerpt,
): Promise<{ same: boolean; last: number }> {
  const rows = await db
    .selectFrom("source_forgotten")
    .select(["revision", "content_hash"])
    .where("project_id", "=", projectId)
    .where("kind", "=", "file_excerpt")
    .where("external_id", "=", `file:${x.path}@${x.blob}#L${x.lines[0]}-${x.lines[1]}`)
    .execute();
  const hash = sha256(x.text);
  return {
    same: rows.some((r) => Buffer.from(r.content_hash).equals(hash)),
    last: Math.max(0, ...rows.map((r) => r.revision)),
  };
}

/**
 * Stores a file excerpt as a source (once per blob, lines, and masked text) and returns its id. An excerpt stored unmasked by an older
 * version is kept as it was and a masked revision is added, since evidence spans are offsets into the text they were taken from.
 */
async function excerptSource(trx: Kysely<DB>, projectId: number, x: Excerpt): Promise<number> {
  const external = `file:${x.path}@${x.blob}#L${x.lines[0]}-${x.lines[1]}`;
  const hash = sha256(x.text);
  const found = await trx
    .selectFrom("source")
    .select(["id", "revision", "content_hash"])
    .where("project_id", "=", projectId)
    .where("kind", "=", "file_excerpt")
    .where("external_id", "=", external)
    .where("session_id", "is", null)
    .orderBy("revision", "desc")
    .executeTakeFirst();
  const forgotten = await forgottenExcerpt(trx, projectId, x);
  // A revision older than a forgotten one is not the current text, even when the same words come back
  if (found && found.revision > forgotten.last && found.content_hash.equals(hash)) return found.id;
  if (forgotten.same)
    throw new Error(`the owner forgot ${x.path} lines ${x.lines.join("-")}; cite something else`);
  const now = iso(Date.now());
  const revision = Math.max(found?.revision ?? 0, forgotten.last) + 1;
  await trx
    .insertInto("ingest_source")
    .values({
      project_id: projectId,
      kind: "file_excerpt",
      artifact: `file:${x.path}`,
      external_id: external,
      revision,
      author_kind: "person",
      created_at: now,
      captured_at: now,
      text: x.text,
      truncated: bytes(x.raw) !== x.size ? 1 : 0,
      redacted: x.text !== x.raw ? 1 : 0,
      original_bytes: x.size,
      content_hash: hash,
      path: x.path,
      line_start: x.lines[0],
      line_end: x.lines[1],
      commit_sha: x.commit,
      blob_sha: x.blob,
      indexed: 1,
    })
    .execute();
  return itemId(trx, projectId, "file_excerpt", external, revision);
}

export type GleanSaved = { units: Awaited<ReturnType<typeof saveRecord>>; changed: string[] };

export async function saveGlean(
  trx: Kysely<DB>,
  target: Target,
  runId: number,
  c: GleanChecked,
): Promise<GleanSaved> {
  if (c.errors.length)
    throw new Error(`The record is not valid:\n${c.errors.map((e) => `  ${e}`).join("\n")}`);
  const units = await saveRecord(trx, target, runId, c.units, [], { settle: false });
  const now = iso(Date.now());
  const changed: string[] = [];
  // checkGlean leaves no errors only when every operation that needs words has them
  const saidOf = (p: Planned) => {
    if (!p.said) throw new Error(`${p.input.op} ${p.input.unit}: saved without checked words`);
    return p.said;
  };
  const touched = new Map<number, string>();
  const withdraw = new Map<number, Hint>();
  // Units the owner adopts in this batch
  const adopted = new Set<number>();
  // Retirements, then replacements, retire before new anchors land, so a batch never holds two live anchors on one place; checkGlean
  // judged them in this order
  const moves = ["retire_anchor", "replace_anchor"];
  const ordered = [
    ...c.ops.filter((p) => p.input.op === "retire_anchor"),
    ...c.ops.filter((p) => p.input.op === "replace_anchor"),
    ...c.ops.filter((p) => !moves.includes(p.input.op)),
  ];
  // The owner's words that retired or moved an anchor, kept with it
  const reason = async (anchorId: number | null, s: OwnWords) => {
    await trx
      .insertInto("unit_anchor_retirement")
      .values({
        anchor_id: anchorId ?? -1,
        run_id: runId,
        source_id: s.source,
        span_start: s.start,
        span_end: s.end,
        added_at: now,
      })
      .execute();
  };
  for (const p of ordered) {
    const op = p.input;
    touched.set(p.unitId, op.unit);
    if (op.op === "add_evidence") {
      const s = p.excerpt
        ? { id: await excerptSource(trx, target.projectId, p.excerpt), text: p.excerpt.text }
        : await trx
            .selectFrom("source")
            .select(["id", "text"])
            .where("id", "=", Number(op.source?.slice(1)))
            .executeTakeFirstOrThrow();
      const at = (p.excerpt ? quoteSpan(p.excerpt.raw, s.text, op.quote) : locate(s.text, op.quote)) ?? [
        0, 0,
      ];
      await trx
        .insertInto("unit_evidence")
        .values({
          unit_id: p.unitId,
          source_id: s.id,
          span_start: at[0],
          span_end: at[1],
          role: op.role,
          reported_speaker: op.reported_speaker ?? null,
          run_id: runId,
          added_at: now,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
      changed.push(`${op.unit}: evidence added`);
    } else if (op.op === "adopt") {
      const s = saidOf(p);
      await trx
        .insertInto("unit_adoption")
        .values({
          unit_id: p.unitId,
          route: s.route,
          source_id: s.source,
          span_start: s.start,
          span_end: s.end,
          run_id: runId,
          added_at: now,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
      adopted.add(p.unitId);
      changed.push(`${op.unit}: adopted`);
    } else if (op.op === "anchor" || op.op === "replace_anchor") {
      const to = op.op === "anchor" ? op : op.to;
      const rel = repoPath(to.path) ?? to.path;
      // The file may have changed since the check: a symbol that is now text Sphica masks is not stored
      refresh(c.units.facts, rel);
      const symbol = to.symbol && !symbolMasked(c.units.facts, rel, to.symbol) ? to.symbol : null;
      const held = op.op === "anchor" && op.commit !== undefined;
      const observed =
        to.role === "evidence" && !held && target.sessionId
          ? (await trx
              .selectFrom("edit_observation")
              .select("id")
              .where("session_id", "=", target.sessionId)
              .where("path", "=", rel)
              .executeTakeFirst()) !== undefined
          : false;
      const wrong = anchorProblem(c.units.facts, { path: rel, symbol, role: to.role, held, observed });
      if (wrong) units.anchorProblems.push(`${op.unit}: ${wrong}`);
      const at = symbol ? symbolAt(c.units.facts, rel, symbol) : null;
      const added = await trx
        .insertInto("unit_anchor")
        .values({
          unit_id: p.unitId,
          path: rel,
          symbol,
          commit_sha: op.op === "anchor" ? (op.commit ?? null) : null,
          line_start: at?.line ?? null,
          line_end: at?.line ?? null,
          excerpt: at?.excerpt ?? null,
          role: to.role,
          run_id: runId,
          added_at: now,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      if (op.op === "replace_anchor") {
        await trx
          .updateTable("unit_anchor")
          .set({ retired_at: now, replaced_by: added.id })
          .where("id", "=", p.replaces ?? -1)
          .where("retired_at", "is", null)
          .execute();
        await reason(p.replaces, saidOf(p));
      }
      changed.push(`${op.unit}: anchor ${op.op === "anchor" ? "added" : "replaced"}`);
    } else if (op.op === "retire_anchor") {
      await trx
        .updateTable("unit_anchor")
        .set({ retired_at: now })
        .where("id", "=", p.retires ?? -1)
        .where("retired_at", "is", null)
        .execute();
      await reason(p.retires, saidOf(p));
      changed.push(`${op.unit}: anchor retired`);
    } else if (op.op === "replace_aliases") {
      const { content_hash } = await trx
        .selectFrom("unit")
        .select("content_hash")
        .where("id", "=", p.unitId)
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("unit_alias")
        .values({
          unit_id: p.unitId,
          terms: JSON.stringify(p.aliases ?? []),
          content_hash,
          run_id: runId,
          added_at: now,
        })
        .execute();
      changed.push(`${op.unit}: aliases ${p.aliases?.length ? "replaced" : "cleared"}`);
    } else {
      const reason = saidOf(p);
      const retraction = {
        retracted_at: now,
        retraction_reason: op.reason_quote,
        retraction_source_id: reason.source,
        retraction_span_start: reason.start,
        retraction_span_end: reason.end,
      };
      if (op.op === "resolve_conflict") {
        const other = await trx
          .selectFrom("unit")
          .select("id")
          .where("project_id", "=", target.projectId)
          .where("key", "=", op.with)
          .executeTakeFirstOrThrow();
        await trx
          .updateTable("unit_link")
          .set({ resolved_at: now, resolution: `${head(op.reason_quote, 400)} (s${reason.source})` })
          .where("kind", "=", "conflicts")
          .where("resolved_at", "is", null)
          .where((eb) =>
            eb.or([
              eb.and([eb("from_unit", "=", p.unitId), eb("to_unit", "=", other.id)]),
              eb.and([eb("from_unit", "=", other.id), eb("to_unit", "=", p.unitId)]),
            ]),
          )
          .execute();
        changed.push(`${op.unit}: conflict with ${op.with} resolved`);
        continue;
      }
      if (op.op === "withdraw") {
        // Written by reconcile with the batch's other changes: one a record of this save replaces needs no withdrawal
        withdraw.set(p.unitId, {
          reason: withdrawnReason(op.reason_quote),
          source: reason.source,
        });
        continue;
      }
      const table = op.op === "retract_evidence" ? "unit_evidence" : "unit_adoption";
      // Every citation of the retracted words goes, the record's and its options'; the reply says how many
      const done = await trx
        .updateTable(table)
        .set(retraction)
        .where("unit_id", "=", p.unitId)
        .where("source_id", "=", Number(op.source.slice(1)))
        .where("span_start", "=", p.retracts?.[0] ?? -1)
        .where("span_end", "=", p.retracts?.[1] ?? -1)
        .where("retracted_at", "is", null)
        .executeTakeFirst();
      const n = Number(done.numUpdatedRows);
      changed.push(
        `${op.unit}: ${op.op === "retract_evidence" ? "evidence" : "adoption"} retracted${n > 1 ? ` (${n} citations of those words: the record's and its options')` : ""}`,
      );
    }
  }
  // Judged once, with the records this save wrote and everything their replacements reach, from the facts as the whole batch left them
  const settled = await settleSaved(trx, runId, units, {
    seeds: [...touched.keys(), ...withdraw.keys()],
    withdraw,
    adopted,
  });
  for (const id of settled.redundant)
    changed.push(`${settled.keys.get(id)}: superseded by a record of this save, so not withdrawn`);
  const written = new Set(units.written.map((w) => w.id));
  for (const ch of settled.changes) {
    if (written.has(ch.id)) continue;
    if (ch.before === "superseded") changed.push(`${ch.key}: no longer superseded`);
    if (ch.after === "candidate") {
      if (ch.before !== "superseded")
        changed.push(`${ch.key}: candidate (${settled.waits.get(ch.id) ?? "its support is not complete"})`);
    } else changed.push(`${ch.key}: ${ch.after}`);
  }
  for (const [id, key] of touched)
    if (
      !written.has(id) &&
      !settled.changes.some((ch) => ch.id === id) &&
      settled.waits.has(id) &&
      !withdraw.has(id)
    )
      changed.push(`${key}: candidate (${settled.waits.get(id)})`);
  return { units, changed };
}
