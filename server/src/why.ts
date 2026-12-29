// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// How a file came to be the way it is, for MCP overview's view why: the decisions that apply to it now with what each replaced and turned
// down, the dead ends, and what of both no longer holds, each with the words it came from. It reads the database and whether the path
// exists, and says so where no words are kept.
import type { Selectable } from "kysely";
import { type SqlBool, sql } from "kysely";
import { pathKind } from "./anchors.ts";
import { AI_DECIDED, AUTHORITY, type Authority, authorityOf } from "./authority.ts";
import type { DB } from "./db-types.ts";
import { dataVersion, type Reads } from "./db.ts";
import { replacedNow } from "./export.ts";
import { framed } from "./frame.ts";
import { inline } from "./panel.ts";
import { speaker, UNSUPPORTED } from "./read.ts";
import { keyShown, preview, READ_BUDGET } from "./reply-budget.ts";
import { bytes, plural, reasonLimit, sha256 } from "./text.ts";

/** Bytes of each part and how many of each a record shows. Together they keep the largest record well inside one reply */
export const WHY_LIMITS = {
  text: 1200,
  why: 800,
  note: 300,
  quote: 350,
  optionText: 240,
  optionWhy: 300,
  options: 6,
  olderText: 300,
  older: 8,
  conflicts: 3,
  places: 5,
  symbol: 120,
  key: 200,
  who: 100,
} as const;

/** Records read at a time */
const BATCH = 25;

type Unit = Selectable<DB["unit"]>;
export type WhyTarget = { path: string; symbol?: string | undefined };

/** In the order they are shown; a cursor holds the position, so a new section goes last */
const SECTIONS = [
  { kinds: ["decision", "constraint"], lifecycles: ["active"], title: "Decisions and constraints in effect" },
  { kinds: ["dead_end"], lifecycles: ["active"], title: "Dead ends" },
  {
    kinds: ["decision", "constraint", "dead_end"],
    lifecycles: ["superseded", "withdrawn"],
    title: "No longer in effect",
  },
] as const;
const [CURRENT, , PAST] = [0, 1, 2];

type Cursor = { target: string; section: number; id: number };
const CURSOR = /^w1\.([0-9a-f]{12})\.([1-3])\.([1-9]\d{0,15})$/;

/** What a page's cursor says, or null when it is not one of this view's */
export function whyCursor(after: string): Cursor | null {
  const m = CURSOR.exec(after);
  const id = Number(m?.[3]);
  return m?.[1] && Number.isSafeInteger(id) ? { target: m[1], section: Number(m[2]) - 1, id } : null;
}

/** Names what a cursor belongs to, so one from another file is refused instead of skipping records of this one */
const targetId = (projectId: number, t: WhyTarget): string =>
  sha256(JSON.stringify([projectId, t.path, t.symbol ?? null]))
    .toString("hex")
    .slice(0, 12);

/** Live anchors at the target. A record made about the file without naming a symbol applies to every symbol in it */
const placed = (db: Reads, projectId: number, t: WhyTarget) => {
  const at = db
    .selectFrom("unit_anchor as a")
    .innerJoin("unit as u", "u.id", "a.unit_id")
    .where("a.path", "=", t.path)
    .where("a.retired_at", "is", null)
    .where("u.project_id", "=", projectId)
    .where("u.extraction", "=", "supported");
  const { symbol } = t;
  return symbol === undefined
    ? at
    : at.where((eb) => eb.or([eb("a.symbol", "=", symbol), eb("a.symbol", "is", null)]));
};

/** A dead end is shown at every file it names, a decision only where it applies, not at a file it cites */
const applies = sql<SqlBool>`(u.kind = 'dead_end' or a.role = 'applies_to')`;

/** The records of one section. The role and the symbol are asked of the same anchor: one record can hold several */
const inSection = (db: Reads, projectId: number, t: WhyTarget, section: number) => {
  const s = SECTIONS[section as 0 | 1 | 2];
  return placed(db, projectId, t)
    .where("u.kind", "in", [...s.kinds])
    .where("u.lifecycle", "in", [...s.lifecycles])
    .where(applies);
};

/** Of these past records, the ones a decision in effect here already shows among what it replaced */
async function shownAbove(db: Reads, projectId: number, t: WhyTarget, past: number[]): Promise<Set<number>> {
  // Each record has at most one record in its place now, so following is one line per record
  const tip = new Map(past.map((id) => [id, id]));
  const successors = new Map<number, number[]>(past.map((id) => [id, []]));
  for (let step = 0; step < WHY_LIMITS.older && tip.size; step++) {
    const rows = await db
      .selectFrom("unit_replacement")
      .select(["from_unit", "to_unit"])
      .where("to_unit", "in", [...new Set(tip.values())])
      .where("ended_at", "is", null)
      .execute();
    const next = new Map(rows.map((r) => [r.to_unit, r.from_unit]));
    for (const [id, at] of tip) {
      const to = next.get(at);
      if (to === undefined) tip.delete(id);
      else {
        tip.set(id, to);
        successors.get(id)?.push(to);
      }
    }
  }
  const all = [...new Set([...successors.values()].flat())];
  if (!all.length) return new Set();
  const here = new Set(
    (
      await inSection(db, projectId, t, CURRENT).where("u.id", "in", all).select("u.id").distinct().execute()
    ).map((r) => r.id),
  );
  return new Set(past.filter((id) => successors.get(id)?.some((s) => here.has(s))));
}

type Older = { unit: Unit; since: string };

/** What each record replaced, nearest first, and the id of the next one past the limit */
async function olderOf(
  db: Reads,
  ids: number[],
): Promise<Map<number, { shown: Older[]; next: number | null }>> {
  const out = new Map(ids.map((id) => [id, { shown: [] as Older[], next: null as number | null }]));
  let tips = new Map(ids.map((id) => [id, id]));
  for (let step = 0; step <= WHY_LIMITS.older && tips.size; step++) {
    const rows = await replacedNow(db, [...tips.keys()]);
    const moved = new Map<number, number>();
    for (const r of rows) {
      const root = tips.get(r.from_unit);
      const chain = root === undefined ? undefined : out.get(root);
      if (root === undefined || !chain) continue;
      if (step === WHY_LIMITS.older) chain.next = r.unit.id;
      else {
        chain.shown.push({ unit: r.unit, since: r.started_at });
        moved.set(r.unit.id, root);
      }
    }
    tips = moved;
  }
  return out;
}

const day = (at: string) => at.slice(0, 10);
/** Ids looked up at a time, well under the number of parameters SQLite takes in one statement (32,766) */
const IDS = 1000;
const NO_WORDS = "no quoted words kept";
/** What a quote was cited for, the words that say why an option was turned down first */
const ROLE_ORDER: Record<string, number> = { rejects: 0, explains: 1 };

/** Every record of a batch as text, with the parts it is made of read together */
async function blocks(
  db: Reads,
  projectId: number,
  t: WhyTarget,
  units: Unit[],
  section: number,
): Promise<{ text: string; ai: boolean }[]> {
  const ids = units.map((u) => u.id);
  const older =
    section === CURRENT ? await olderOf(db, ids) : new Map<number, { shown: Older[]; next: number | null }>();
  const olderIds = [...older.values()].flatMap((o) => o.shown.map((x) => x.unit.id));
  const every = [...new Set([...ids, ...olderIds])];
  const [options, evidence, adoption, whose, places, conflicts, successors, states] = await Promise.all([
    db
      .selectFrom("unit_option")
      .select(["id", "unit_id", "text", "outcome", "why", "reconsider_when"])
      .where("unit_id", "in", every)
      .where("outcome", "in", ["rejected", "deferred"])
      .orderBy("unit_id")
      .orderBy("position")
      .execute(),
    db
      .selectFrom("unit_evidence")
      .select([
        "id",
        "unit_id",
        "option_id",
        "role",
        "source_id",
        "span_start",
        "span_end",
        "reported_speaker",
      ])
      .where("unit_id", "in", every)
      .where("retracted_at", "is", null)
      .orderBy("added_at")
      .orderBy("id")
      .execute(),
    db
      .selectFrom("unit_adoption as a")
      .select(["id", "unit_id", "route", "source_id", "span_start", "span_end"])
      .where("unit_id", "in", every)
      .where("retracted_at", "is", null)
      // An AI's adoption counts only while the same words stand as what decided it (unit_support in db/schema.sql)
      .where(
        sql<SqlBool>`(a.route <> 'agent' or exists (select 1 from unit_evidence e where e.unit_id = a.unit_id and e.option_id is null
          and e.role = 'decides' and e.source_id = a.source_id and e.span_start = a.span_start and e.span_end = a.span_end
          and e.retracted_at is null))`,
      )
      .orderBy("added_at")
      .orderBy("id")
      .execute(),
    authorityOf(db, every),
    inSection(db, projectId, t, section)
      .where("u.id", "in", ids)
      .select(["a.unit_id", "a.symbol", "a.role", "a.line_start", "a.line_end"])
      .orderBy("a.id")
      .execute(),
    db
      .selectFrom("unit_link as l")
      .innerJoin("unit as f", "f.id", "l.from_unit")
      .innerJoin("unit as o", "o.id", "l.to_unit")
      .select(["l.from_unit", "l.to_unit", "f.key as from_key", "o.key as to_key"])
      .where("l.kind", "=", "conflicts")
      .where("l.resolved_at", "is", null)
      .where((eb) => eb.or([eb("l.from_unit", "in", ids), eb("l.to_unit", "in", ids)]))
      .orderBy("l.from_unit")
      .orderBy("l.to_unit")
      .execute(),
    section === PAST
      ? db
          .selectFrom("unit_replacement as h")
          .innerJoin("unit as n", "n.id", "h.from_unit")
          .select(["h.to_unit", "h.started_at", "n.id", "n.key", "n.lifecycle"])
          .where("h.to_unit", "in", ids)
          .where("h.ended_at", "is", null)
          .execute()
      : [],
    section === PAST
      ? db
          .selectFrom("unit_state")
          .select(["unit_id", "to_state", "at", "reason"])
          .where("unit_id", "in", ids)
          .orderBy("id")
          .execute()
      : [],
  ]);

  // The adoption shown is one that gives the record the authority named beside it: the owner's once the owner adopted it, else the AI's
  const adopted = (id: number, by: Authority | undefined) =>
    adoption.find((a) => a.unit_id === id && (by === "agent") === (a.route === "agent"));
  const own = (id: number) => evidence.find((e) => e.unit_id === id && e.option_id === null);
  const against = (id: number) =>
    evidence
      // The owner's condition for coming back to an option is not why it was turned down
      .filter((e) => e.option_id === id && e.role !== "reconsiders")
      .toSorted((a, b) => (ROLE_ORDER[a.role] ?? 2) - (ROLE_ORDER[b.role] ?? 2))[0];
  const turnedDown = (id: number) => options.filter((o) => o.unit_id === id);
  const cited = {
    adoption: new Set(every.flatMap((id) => adopted(id, whose.get(id))?.id ?? [])),
    evidence: new Set([
      ...every.flatMap((id) => own(id)?.id ?? []),
      ...ids.flatMap((id) =>
        turnedDown(id)
          .slice(0, WHY_LIMITS.options)
          .flatMap((o) => against(o.id)?.id ?? []),
      ),
    ]),
  };
  // Only the quoted bytes are read: a source can be long, and a batch cites many
  const words = sql<string>`cast(substr(cast(s.text as blob), e.span_start + 1, e.span_end - e.span_start) as text)`;
  const who = [
    "s.author_kind",
    "s.author_login",
    "s.author_association",
    "s.created_at",
    "s.kind",
    "s.revision",
    "s.artifact",
  ] as const;
  const [said, agreed] = await Promise.all([
    cited.evidence.size
      ? db
          .selectFrom("unit_evidence as e")
          .innerJoin("source as s", "s.id", "e.source_id")
          .select(["e.id", "e.role", "e.source_id", ...who, words.as("words")])
          .where("e.id", "in", [...cited.evidence])
          .execute()
      : [],
    cited.adoption.size
      ? db
          .selectFrom("unit_adoption as e")
          .innerJoin("source as s", "s.id", "e.source_id")
          .select(["e.id", "e.source_id", ...who, words.as("words")])
          .where("e.id", "in", [...cited.adoption])
          .execute()
      : [],
  ]);
  const evidenceById = new Map(said.map((e) => [e.id, e]));
  const adoptionById = new Map(agreed.map((a) => [a.id, a]));
  type Said = Pick<
    Selectable<DB["source"]>,
    "author_kind" | "author_login" | "author_association" | "created_at" | "kind" | "revision" | "artifact"
  > & { source_id: number; words: string };
  type Cited = { unit_id: number; source_id: number; span_start: number; span_end: number };
  /**
   * Whom the record keeps the cited words as said by, when not their author, and whether that is all of them. A part counts too, since a long
   * quote is cut and what is shown of it can be that part alone
   */
  const reported = (c: Cited, words: string): { names: string; whole: boolean } | null => {
    const rest = Buffer.from(words);
    const names = new Set<string>();
    for (const e of evidence) {
      if (e.reported_speaker === null || e.unit_id !== c.unit_id || e.source_id !== c.source_id) continue;
      if (e.span_start >= c.span_end || e.span_end <= c.span_start) continue;
      names.add(e.reported_speaker);
      rest.fill(
        " ",
        Math.max(0, e.span_start - c.span_start),
        Math.min(rest.length, e.span_end - c.span_start),
      );
    }
    return names.size ? { names: [...names].join(" and "), whole: !rest.toString().trim() } : null;
  };
  /**
   * Whose words, then the words alone on the next line, kept to it by preview. They end where the line ends, so no mark in them can close
   * them and let the rest pass for someone else's
   */
  const quoted = (q: Said, c: Cited, as: string, indent: string) => {
    const by = preview(speaker(q), WHY_LIMITS.who);
    const whom = reported(c, q.words);
    const revision = q.revision > 1 ? ` revision ${q.revision}` : "";
    const from =
      q.kind === "file_excerpt"
        ? // Whose code it is and when it was written are not kept, only when the excerpt was
          `an excerpt of ${preview(q.artifact.replace(/^file:/, ""), WHY_LIMITS.symbol)}, kept ${day(q.created_at)}`
        : [
            // The text of an event is Sphica's, written from what GitHub reports
            q.kind === "pr_event" ? `Sphica's note of a PR event by ${by}` : by,
            ...(whom
              ? [` ${whom.whole ? "" : "partly "}reporting what ${preview(whom.names, WHY_LIMITS.who)} said`]
              : []),
            ...(q.kind === "session_message" || q.kind === "pr_event"
              ? []
              : [`, ${q.kind.replaceAll("_", " ").replace(/^pr\b/, "PR")}${revision}`]),
            // An edited text keeps the date of its first version, and when it was edited is not always known
            `, ${revision ? "first written " : ""}${day(q.created_at)}`,
          ].join("");
    return `${from}, s${q.source_id} (${as}):\n${indent}  | ${preview(q.words, WHY_LIMITS.quote)}`;
  };
  const fromEvidence = (id: number | undefined, indent: string) => {
    const e = id === undefined ? undefined : evidenceById.get(id);
    const c = evidence.find((x) => x.id === id);
    return e && c ? quoted(e, c, e.role, indent) : NO_WORDS;
  };
  /** The words that adopted a record, or, when none stand, the words it was drawn from. A dead end is never adopted */
  const wordsOf = (id: number, indent: string) => {
    const c = adopted(id, whose.get(id));
    const a = c && adoptionById.get(c.id);
    return a ? quoted(a, c, "adopted", indent) : fromEvidence(own(id)?.id, indent);
  };
  const named = (key: string, id: number) => `${keyShown(key, id, WHY_LIMITS.key)} (u${id})`;
  const kindOf = (u: Unit) =>
    [
      `${u.kind}${u.stance ? ` ${u.stance}` : ""}`,
      ...(u.kind === "dead_end" ? [] : [AUTHORITY[whose.get(u.id) ?? "none"]]),
      ...(u.unsourced ? ["unsourced: never used as fact"] : []),
    ].join(", ");
  const more = (n: number, what: string, id: number) => (n > 0 ? [`- ${n} more ${what}: read u${id}`] : []);

  return units.map((u) => {
    const at = places.filter((a) => a.unit_id === u.id);
    // Told apart by their whole names, before a name is cut to be shown
    const spots = [
      ...new Map(
        at
          .toSorted((a, b) => (a.symbol === null ? 1 : 0) - (b.symbol === null ? 1 : 0))
          .map((a) => {
            const lines = a.line_start
              ? `lines ${a.line_start}-${a.line_end ?? a.line_start} when recorded`
              : "";
            const role = u.kind === "dead_end" ? ` (${a.role})` : "";
            const rest = `${a.symbol && lines ? `, ${lines}` : ""}${role}`;
            // The name gives way to what follows it, so the whole place stays within its limit
            const shown = a.symbol
              ? preview(a.symbol, WHY_LIMITS.symbol - bytes(`…${rest}`))
              : lines || "no symbol named";
            return [JSON.stringify([a.symbol, lines, role]), `${shown}${rest}`] as const;
          }),
      ).values(),
    ];
    const out = [
      `### ${named(u.key, u.id)}: ${kindOf(u)}, saved ${day(u.created_at)}`,
      `Text: ${preview(u.text, WHY_LIMITS.text)}`,
      `Where in the file: ${spots.slice(0, WHY_LIMITS.places).join("; ")}${spots.length > WHY_LIMITS.places ? `; and ${spots.length - WHY_LIMITS.places} more: read u${u.id}` : ""}`,
      ...(u.why ? [`Why: ${preview(u.why, WHY_LIMITS.why)}`] : []),
      ...(u.scope_note ? [`Scope: ${preview(u.scope_note, WHY_LIMITS.note)}`] : []),
      ...(u.revisit_when ? [`Revisit when: ${preview(u.revisit_when, WHY_LIMITS.note)}`] : []),
      `Words: ${wordsOf(u.id, "")}`,
    ];
    if (section === PAST) {
      const by = successors.find((s) => s.to_unit === u.id);
      const last = states.findLast((s) => s.unit_id === u.id);
      out.push(
        by
          ? `Now: superseded by ${named(by.key, by.id)}, ${by.lifecycle}, since ${day(by.started_at)}`
          : `Now: ${u.lifecycle}${last ? ` since ${day(last.at)}, because ${preview(last.reason, WHY_LIMITS.note)}${reasonLimit(last.reason)}` : ""}`,
      );
    }
    const turned = turnedDown(u.id);
    if (turned.length) {
      out.push("Not chosen:");
      for (const o of turned.slice(0, WHY_LIMITS.options))
        out.push(
          `- ${o.outcome}: ${preview(o.text, WHY_LIMITS.optionText)}${o.why ? `. Because: ${preview(o.why, WHY_LIMITS.optionWhy)}` : ""}`,
          `  Words: ${fromEvidence(against(o.id)?.id, "  ")}`,
          // As in read and view look, a condition whose words from the owner are gone is kept, and marked
          ...(o.reconsider_when
            ? [
                `  Reconsider when: ${preview(o.reconsider_when, WHY_LIMITS.note)}${evidence.some((e) => e.option_id === o.id && e.role === "reconsiders") ? "" : ` [${UNSUPPORTED}]`}`,
              ]
            : []),
        );
      out.push(...more(turned.length - WHY_LIMITS.options, "not chosen", u.id));
    }
    const chain = older.get(u.id);
    if (chain?.shown.length) {
      out.push("Replaced, nearest first:");
      for (const { unit, since } of chain.shown) {
        const n = turnedDown(unit.id).length;
        const omitted = [
          ...(unit.why ? ["its reason"] : []),
          ...(unit.scope_note ? ["its scope"] : []),
          ...(unit.revisit_when ? ["when to revisit it"] : []),
          ...(n ? [`${plural(n, "option")} not chosen`] : []),
        ];
        out.push(
          `- ${named(unit.key, unit.id)}, ${kindOf(unit)}, replaced on ${day(since)}: ${preview(unit.text, WHY_LIMITS.olderText)}`,
          `  Words: ${wordsOf(unit.id, "  ")}`,
          ...(omitted.length
            ? [
                `  Not shown: ${[omitted.slice(0, -1).join(", "), ...omitted.slice(-1)].filter(Boolean).join(" and ")}: read u${unit.id}`,
              ]
            : []),
        );
      }
      if (chain.next !== null) out.push(`- Older ones exist: read u${chain.next} with timeline: true`);
    }
    const clashes = conflicts.filter((l) => l.from_unit === u.id || l.to_unit === u.id);
    if (clashes.length)
      out.push(
        "Unresolved conflict with:",
        ...clashes
          .slice(0, WHY_LIMITS.conflicts)
          .map((l) =>
            l.from_unit === u.id ? `- ${named(l.to_key, l.to_unit)}` : `- ${named(l.from_key, l.from_unit)}`,
          ),
        ...more(clashes.length - WHY_LIMITS.conflicts, "conflicts", u.id),
      );
    return {
      text: out.join("\n"),
      ai: [u.id, ...(chain?.shown.map((o) => o.unit.id) ?? [])].some((id) => whose.get(id) === "agent"),
    };
  });
}

/** What the path is now, when it is not simply a file that is there */
const FILE_NOTE = {
  file: null,
  gone: "The file is not in the working tree now.",
  directory: "The path is a directory: pass a file.",
  unknown: "Whether the file is in the working tree could not be checked.",
} as const;

/** What the first page leaves out, which its records alone would not tell */
async function leftOut(db: Reads, projectId: number, t: WhyTarget): Promise<string[]> {
  const kinds = ["decision", "constraint", "dead_end"] as const;
  const shownIn = (at: WhyTarget) =>
    placed(db, projectId, at)
      .where("u.kind", "in", [...kinds])
      .where("u.lifecycle", "<>", "candidate")
      .where(applies)
      .select("u.id")
      .distinct();
  const [candidates, elsewhere] = await Promise.all([
    placed(db, projectId, t)
      .where("u.kind", "in", [...kinds])
      .where("u.lifecycle", "=", "candidate")
      .where(applies)
      .select((eb) => eb.fn.count<number>("u.id").distinct().as("n"))
      .executeTakeFirst(),
    t.symbol === undefined ? [] : shownIn({ path: t.path }).where("u.id", "not in", shownIn(t)).execute(),
  ]);
  const waiting = Number(candidates?.n ?? 0);
  const ids = elsewhere.map((r) => r.id);
  // One replaced by a decision at this symbol is shown under it
  let other = ids.length;
  for (let i = 0; i < ids.length; i += IDS)
    other -= (await shownAbove(db, projectId, t, ids.slice(i, i + IDS))).size;
  return [
    ...(waiting
      ? [`${plural(waiting, "candidate")} ${waiting === 1 ? "is" : "are"} left out: not in effect now.`]
      : []),
    ...(other
      ? [
          `${plural(other, "record")} at other symbols of the file ${other === 1 ? "is" : "are"} left out: call again without symbol to see ${other === 1 ? "it" : "them"}.`,
        ]
      : []),
  ];
}

/** Times a page is built again when something is written meanwhile, before it gives up. Every captured message is a write */
const TRIES = 5;

/**
 * A page of the history of one file, or of one symbol in it, from one moment. The page is read in separate statements, so one built while
 * anything was written is built again: it could show a record both in effect and not, or miss it.
 */
export async function whyOverview(
  db: Reads,
  projectId: number,
  root: string | null,
  t: WhyTarget,
  after?: string,
): Promise<{ text: string } | { error: string }> {
  let version = await dataVersion(db);
  for (let i = 0; i < TRIES; i++) {
    const page = await pageOf(db, projectId, root, t, after);
    const now = await dataVersion(db);
    if (now === version) return page;
    version = now;
  }
  return { error: "Records changed while the history was read. Call why again with the same arguments." };
}

/**
 * One reading of a page. Records are newest first within a section and never cut across pages, so a page always moves on by at least
 * one. Sphica's own words, with how to go on, stay outside the frame.
 */
async function pageOf(
  db: Reads,
  projectId: number,
  root: string | null,
  t: WhyTarget,
  after?: string,
): Promise<{ text: string } | { error: string }> {
  const target = targetId(projectId, t);
  const from = after === undefined ? null : whyCursor(after);
  if (after !== undefined && from?.target !== target)
    return { error: "after: not a cursor of this file and symbol; call why without after to start again" };

  const place = `${JSON.stringify(inline(t.path))}${t.symbol === undefined ? "" : `, symbol ${JSON.stringify(inline(t.symbol))}`}`;
  const kind = FILE_NOTE[pathKind(root, t.path)];
  const notes = from ? [] : await leftOut(db, projectId, t);
  const lead = [`History of ${place}.${kind ? ` ${kind}` : ""}`, ...notes].join("\n");
  const reply = (body: string[], ai: boolean, next: string | null) =>
    [
      lead,
      framed(body.join("\n")),
      ...(ai ? [AI_DECIDED] : []),
      "Text ending in … is cut, and only decisions made for this path and dead ends tied to it are listed, with what the decisions replaced. Words quoted from a source are each on a line of its own that starts with |, and end with that line. Read a record by its u<id> for all of it; search with related words and path finds decisions that only cite the file, implementations, findings, and questions.",
      next === null
        ? "Complete."
        : `More follow: call overview again with view "why", the same path and symbol, and after ${JSON.stringify(next)}. Records changed between pages can be missed or repeated.`,
    ].join("\n");

  const body: string[] = [];
  let ai = false;
  let last: { section: number; id: number } | null = null;
  const cursor = (at: { section: number; id: number }) => `w1.${target}.${at.section + 1}.${at.id}`;
  for (let section = from?.section ?? CURRENT; section < SECTIONS.length; section++) {
    let before = from?.section === section ? from.id : null;
    let titled = false;
    for (;;) {
      let query = inSection(db, projectId, t, section).select("u.id").distinct();
      if (before !== null) query = query.where("u.id", "<", before);
      const found = (await query.orderBy("u.id", "desc").limit(BATCH).execute()).map((r) => r.id);
      const end = found.at(-1);
      if (end === undefined) break;
      before = end;
      const hidden = section === PAST ? await shownAbove(db, projectId, t, found) : new Set<number>();
      const ids = found.filter((id) => !hidden.has(id));
      if (!ids.length) continue;
      const units = await db
        .selectFrom("unit")
        .selectAll()
        .where("id", "in", ids)
        .orderBy("id", "desc")
        .execute();
      const shown = await blocks(db, projectId, t, units, section);
      for (const [i, block] of shown.entries()) {
        const id = units[i]?.id ?? 0;
        const add = [...(titled ? [] : [`## ${SECTIONS[section]?.title}`]), block.text, ""];
        // Measured with the cursor, the longer of the two endings
        const size = bytes(reply([...body, ...add], ai || block.ai, cursor({ section, id })));
        if (last !== null && size > READ_BUDGET) return { text: reply(body, ai, cursor(last)) };
        body.push(...add);
        titled = true;
        ai ||= block.ai;
        last = { section, id };
      }
    }
  }
  if (last === null)
    return {
      text: [
        `History of ${place}.${kind ? ` ${kind}` : ""}`,
        ...(from
          ? ["Nothing follows."]
          : [
              "Nothing this view shows is tied to this place now: no decision or constraint that applies to it, and no dead end.",
              ...notes,
              "search with related words and path finds decisions that only cite the file; for records from before the file moved, search with its old path or without path; status says whether sessions still wait to be traced.",
            ]),
        "Complete.",
      ].join("\n"),
    };
  return { text: reply(body, ai, null) };
}
