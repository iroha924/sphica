// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The records behind what the checked-out branch changed, for MCP overview's view change: candidates the owner picks from for a pull
// request. The commits the branch adds say which files; a record is a candidate for being tied to one of them, whenever it was saved,
// since merging main moves the point the branch left it. It reads the database and committed file names, never file contents.
import { type SqlBool, sql } from "kysely";
import { AI_DECIDED, AUTHORITY, authorityOf } from "./authority.ts";
import { oneMoment, type Reads } from "./db.ts";
import { framed } from "./frame.ts";
import { commitChangedPaths, commitOf, mergeBase } from "./git.ts";
import { keyShown, preview, READ_BUDGET } from "./reply-budget.ts";
import { bytes, plural, sha256 } from "./text.ts";

export const CHANGE_LIMITS = { text: 300, paths: 3, path: 200, key: 200 } as const;

const KINDS = ["decision", "constraint", "dead_end"] as const;
/** In the order they are shown; a cursor holds the position, so a new section goes last */
const SECTIONS = [
  "Decisions and constraints made for a changed file",
  "Dead ends tied to a changed file",
  "Decisions and constraints that only cite a changed file",
] as const;

/** Paths asked for at a time: SQLite limits the values bound to one statement */
const PATHS = 1000;
/** Records read at a time */
const BATCH = 50;

type Cursor = { target: string; section: number; id: number };
const CURSOR = /^c1\.([0-9a-f]{12})\.([1-3])\.([1-9]\d{0,15})$/;

/** What a page's cursor says, or null when it is not one of this view's */
export function changeCursor(after: string): Cursor | null {
  const m = CURSOR.exec(after);
  const id = Number(m?.[3]);
  return m?.[1] && Number.isSafeInteger(id) ? { target: m[1], section: Number(m[2]) - 1, id } : null;
}

export type Change = { base: string; head: string; paths: string[] };

/** What the checked-out commit adds since it left the repository's main branch, or why that cannot be told */
export function branchChange(root: string): Change | { error: string } {
  const attempt = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch {
      return null;
    }
  };
  const cannot = (why: string) => ({ error: `What this branch changed could not be read: ${why}` });
  const head = attempt(() => commitOf(root, "HEAD"));
  if (head === null) return cannot("no commit is checked out, or git could not run here.");
  // By its whole name: a local branch or a tag can be called origin/HEAD too
  const main = attempt(() => commitOf(root, "refs/remotes/origin/HEAD"));
  if (main === null)
    return cannot(
      "origin/HEAD is not set here, so there is no main branch to compare with. `git remote set-head origin --auto` sets it.",
    );
  const base = attempt(() => mergeBase(root, main, head));
  if (base === null)
    return cannot("it shares no commit with origin/HEAD here (a shallow clone has only the last ones).");
  const paths = attempt(() => commitChangedPaths(root, base, head));
  if (paths === null) return cannot("git could not list its files, or they are too many.");
  return { base, head, paths };
}

/** What a candidate is: in effect, supported, and with words behind it */
const inEffect = (
  projectId: number,
) => sql<SqlBool>`u.project_id = ${projectId} and u.kind in (${sql.join([...KINDS])})
  and u.lifecycle = 'active' and u.extraction = 'supported' and u.unsourced = 0`;

type Candidate = { id: number; section: number; paths: string[] };

/** Every record tied to a changed file now, newest first within its section. One made for a changed file is not listed again as citing one */
async function candidates(db: Reads, projectId: number, paths: string[]): Promise<Candidate[]> {
  const found = new Map<number, { kind: string; made: Set<string>; cites: Set<string> }>();
  for (let i = 0; i < paths.length; i += PATHS) {
    // A cross join keeps SQLite to this order: starting from the records, it tries every path of the list on each of them
    const rows = await db
      .selectFrom("unit_anchor as a")
      .crossJoin("unit as u")
      .whereRef("u.id", "=", "a.unit_id")
      .where("a.path", "in", paths.slice(i, i + PATHS))
      .where("a.retired_at", "is", null)
      .where(inEffect(projectId))
      .select(["u.id", "u.kind", "a.path", "a.role"])
      .execute();
    for (const r of rows) {
      const at = found.get(r.id) ?? { kind: r.kind, made: new Set(), cites: new Set() };
      (r.role === "applies_to" ? at.made : at.cites).add(r.path);
      found.set(r.id, at);
    }
  }
  return [...found]
    .map(([id, { kind, made, cites }]) => {
      const section = kind === "dead_end" ? 1 : made.size ? 0 : 2;
      const at = section === 0 ? made : section === 2 ? cites : new Set([...made, ...cites]);
      return { id, section, paths: [...at].sort() };
    })
    .sort((a, b) => a.section - b.section || b.id - a.id);
}

/** The records each of these is in an open conflict with, by u<id>. One with no words behind it counts for nothing, as in delivery */
export async function disputes(db: Reads, ids: number[]): Promise<Map<number, string[]>> {
  const rows = await db
    .selectFrom("unit_link as l")
    .innerJoin("unit as f", "f.id", "l.from_unit")
    .innerJoin("unit as o", "o.id", "l.to_unit")
    .where("l.kind", "=", "conflicts")
    .where("l.resolved_at", "is", null)
    .where((eb) => eb.or([eb("l.from_unit", "in", ids), eb("l.to_unit", "in", ids)]))
    .where(
      sql<SqlBool>`(f.extraction = 'supported' and f.unsourced = 0 and f.lifecycle in ('active', 'candidate')
        and o.extraction = 'supported' and o.unsourced = 0 and o.lifecycle in ('active', 'candidate'))`,
    )
    .select(["l.from_unit", "l.to_unit"])
    .orderBy("l.from_unit")
    .orderBy("l.to_unit")
    .execute();
  const found = new Map<number, Set<string>>();
  for (const r of rows)
    for (const [a, b] of [
      [r.from_unit, r.to_unit],
      [r.to_unit, r.from_unit],
    ] as const)
      if (ids.includes(a)) found.set(a, (found.get(a) ?? new Set()).add(`u${b}`));
  return new Map([...found].map(([id, others]) => [id, [...others]]));
}

/** Records tied to no file, which no change can lead to */
async function placeless(db: Reads, projectId: number): Promise<string | null> {
  const rows = await db
    .selectFrom("unit as u")
    .where(inEffect(projectId))
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom("unit_anchor as a")
            .select(sql`1`.as("one"))
            .whereRef("a.unit_id", "=", "u.id")
            .where("a.retired_at", "is", null),
        ),
      ),
    )
    .select((eb) => ["u.kind", eb.fn.countAll<number>().as("n")])
    .groupBy("u.kind")
    .execute();
  const counts = KINDS.flatMap((k) => {
    const n = Number(rows.find((r) => r.kind === k)?.n ?? 0);
    return n ? [plural(n, k.replace("_", " "))] : [];
  });
  return counts.length
    ? `Tied to no file, so not listed: ${counts.join(", ")}. Find those about this work with search; they can be chosen too.`
    : null;
}

/** A page of the records behind the branch, from one moment */
export async function changeOverview(
  db: Reads,
  projectId: number,
  change: Change,
  after?: string,
): Promise<{ text: string } | { error: string }> {
  const page = await oneMoment(db, () => pageOf(db, projectId, change, after));
  return (
    page ?? { error: "Records changed while they were read. Call change again with the same arguments." }
  );
}

async function pageOf(
  db: Reads,
  projectId: number,
  change: Change,
  after?: string,
): Promise<{ text: string } | { error: string }> {
  // Names what a cursor belongs to: after a commit or a fetch the files are others, and going on could skip a record
  const target = sha256(JSON.stringify([projectId, change.base, change.head]))
    .toString("hex")
    .slice(0, 12);
  const from = after === undefined ? null : changeCursor(after);
  if (after !== undefined && from?.target !== target)
    return {
      error: "after: not a cursor of this branch as it is now; call change without after to start again",
    };
  const all = await candidates(db, projectId, change.paths);
  const rest = from
    ? all.filter((c) => c.section > from.section || (c.section === from.section && c.id < from.id))
    : all;
  const loose = from ? null : await placeless(db, projectId);
  const lead = [
    `Records behind the ${plural(change.paths.length, "file")} committed from ${change.base.slice(0, 12)}, where the branch left origin/HEAD as last fetched, to ${change.head.slice(0, 12)}. Uncommitted changes are not counted.`,
    ...(loose ? [loose] : []),
  ].join("\n");
  if (!rest.length)
    return {
      text: `${lead}\n${from ? "Nothing follows." : "No active decision, constraint, or dead end is tied to a changed file."}\nComplete.`,
    };
  const reply = (body: string[], ai: boolean, next: string | null) =>
    [
      lead,
      framed(body.join("\n")),
      ...(ai ? [AI_DECIDED] : []),
      "Text ending in … is cut: read a record by its u<id> for all of it.",
      next === null
        ? "Complete."
        : `More follow: call overview again with view "change" and after ${JSON.stringify(next)}. Records changed between pages can be missed or repeated.`,
    ].join("\n");

  const body: string[] = [];
  let ai = false;
  let last: Candidate | null = null;
  const cursor = (at: Candidate) => `c1.${target}.${at.section + 1}.${at.id}`;
  for (let i = 0; i < rest.length; i += BATCH) {
    const batch = rest.slice(i, i + BATCH);
    const ids = batch.map((c) => c.id);
    const [units, whose, against] = await Promise.all([
      db
        .selectFrom("unit")
        .select(["id", "key", "kind", "stance", "text", "created_at"])
        .where("id", "in", ids)
        .execute(),
      authorityOf(db, ids),
      disputes(db, ids),
    ]);
    const byId = new Map(units.map((u) => [u.id, u]));
    for (const c of batch) {
      const u = byId.get(c.id);
      if (!u) continue;
      const by = u.kind === "dead_end" ? null : (whose.get(u.id) ?? "none");
      const more = c.paths.length - CHANGE_LIMITS.paths;
      const foes = against.get(u.id) ?? [];
      const add = [
        ...(last?.section === c.section
          ? []
          : [`## ${SECTIONS[c.section]} (${all.filter((x) => x.section === c.section).length})`]),
        `### ${keyShown(u.key, u.id, CHANGE_LIMITS.key)} (u${u.id}): ${u.kind}${u.stance ? ` ${u.stance}` : ""}${by ? `, ${AUTHORITY[by]}` : ""}, saved ${u.created_at.slice(0, 10)}`,
        `Text: ${preview(u.text, CHANGE_LIMITS.text)}`,
        `Files: ${c.paths
          .slice(0, CHANGE_LIMITS.paths)
          .map((p) => JSON.stringify(preview(p, CHANGE_LIMITS.path)))
          .join(", ")}${more > 0 ? `, and ${more} more` : ""}`,
        ...(foes.length
          ? [
              `Unresolved conflict with ${foes.slice(0, CHANGE_LIMITS.paths).join(", ")}${foes.length > CHANGE_LIMITS.paths ? `, and ${foes.length - CHANGE_LIMITS.paths} more` : ""}`,
            ]
          : []),
        "",
      ];
      const marked: boolean = ai || by === "agent";
      // Measured with the cursor, the longer of the two endings
      if (last !== null && bytes(reply([...body, ...add], marked, cursor(c))) > READ_BUDGET)
        return { text: reply(body, ai, cursor(last)) };
      body.push(...add);
      ai = marked;
      last = c;
    }
  }
  return { text: reply(body, ai, null) };
}
