// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Revision 15: one project per repository. Projects whose keys are one repository's become one, with everything both hold.

import type { HOSTS } from "./knowledge.ts";
import { sessionId } from "./knowledge.ts";
import { keyName, normalizeKey } from "./project.ts";
import type { MigrationIO } from "./reconcile.ts";
import { plural, skill } from "./text.ts";

type Project = { id: number; key: string; name: string; sessions: number };
type Line = { rule: string; item: string; action: string };
export type Merged = { notes: Line[]; stops: { rule: string; item: string }[] };

/** Every column that points at a table, read from the database so that none is missed */
const pointing = (io: MigrationIO, table: string) =>
  io.all(
    `select m.name as tbl, f."from" as col from sqlite_schema m, pragma_foreign_key_list(m.name) f where m.type = 'table' and f."table" = ?`,
    table,
  ) as { tbl: string; col: string }[];

/** Rows per table. The full-text tables are not STRICT, so they stay out */
const rowsOf = (io: MigrationIO): Map<string, number> =>
  new Map(
    (
      io.all("select name from pragma_table_list where schema = 'main' and strict = 1") as { name: string }[]
    ).map(({ name }) => [
      name,
      Number((io.all(`select count(*) as n from "${name}"`)[0] as { n: number }).n),
    ]),
  );

/** The first of key-2, key-3... neither project has. A field's name takes `_` and 40 characters, and trace reaches a work key of 64 */
function free(io: MigrationIO, table: string, column: string, ids: [number, number], key: string): string {
  for (let n = 2; ; n++) {
    const next =
      table === "field_def"
        ? `${key.slice(0, 36)}_${n}`
        : `${table === "work" ? key.slice(0, 60) : key}-${n}`;
    if (!io.all(`select 1 from ${table} where project_id in (?, ?) and ${column} = ?`, ...ids, next).length)
      return next;
  }
}

/**
 * Moves one project into another. Every trigger is off meanwhile, since they refuse to rewrite rows. What was said or recorded keeps its
 * words: a row changes only in what it belongs to and points at, in a key, name, or revision both projects used, and in the
 * start and branch of a session both held. Rows go only when the kept project holds the same one.
 */
function mergeInto(io: MigrationIO, keep: Project, from: Project, gone: Map<string, number>): Merged {
  const notes: Line[] = [];
  const twins = { session: 0, message: 0, "file excerpt": 0, edit: 0 };
  const drop = (table: string, id: number | string) => {
    io.run(`delete from ${table} where id = ?`, id);
    gone.set(table, (gone.get(table) ?? 0) + 1);
  };
  const repoint = (table: string, to: number | string, old: number | string) => {
    for (const { tbl, col } of pointing(io, table))
      io.run(`update "${tbl}" set "${col}" = ? where "${col}" = ?`, to, old);
  };
  const dropSource = (id: number, to: number) => {
    repoint("source", to, id);
    io.run(
      "delete from source_fts where rowid = ? and (select indexed from source where id = ?) = 1",
      id,
      id,
    );
    drop("source", id);
  };

  // A session can be in both: its remote was changed midway, or its history was read again under the other remote
  const twice = `from session a join session b on b.project_id = ? and b.host = a.host and b.external_id = a.external_id
    join source x on x.session_id = a.id join source y on y.session_id = b.id and y.external_id = x.external_id and y.revision = x.revision
    where a.project_id = ?`;
  const stops = (
    io.all(
      `select a.external_id as session, x.id as kept, y.id as moved ${twice} and (x.text is not y.text or x.author_kind is not y.author_kind) order by x.id`,
      from.id,
      keep.id,
    ) as { session: string; kept: number; moved: number }[]
  ).map((r) => ({
    rule: "a message two projects of one repository hold with different text",
    item: `session ${r.session}: source ${r.kept} in project ${keep.id}, source ${r.moved} in project ${from.id}`,
  }));
  if (stops.length) return { notes, stops };
  for (const r of io.all(`select x.id as kept, y.id as moved ${twice}`, from.id, keep.id) as {
    kept: number;
    moved: number;
  }[]) {
    dropSource(r.moved, r.kept);
    twins.message++;
  }

  for (const s of io.all(
    "select id, host, external_id, branch, started_at from session where project_id = ?",
    from.id,
  ) as {
    id: string;
    host: (typeof HOSTS)[number];
    external_id: string;
    branch: string | null;
    started_at: string;
  }[]) {
    const [there] = io.all(
      "select id from session where project_id = ? and host = ? and external_id = ?",
      keep.id,
      s.host,
      s.external_id,
    ) as { id: string }[];
    const id = there?.id ?? sessionId(keep.id, s.host, s.external_id);
    if (there) {
      for (const e of io.all(
        `select k.id as kept, m.id as moved from edit_observation m join edit_observation k on k.session_id = ?
          and coalesce(k.turn_id, '') = coalesce(m.turn_id, '') and k.path = m.path and k.via = m.via where m.session_id = ?`,
        id,
        s.id,
      ) as { kept: number; moved: number }[]) {
        repoint("edit_observation", e.kept, e.moved);
        drop("edit_observation", e.moved);
        twins.edit++;
      }
      io.run(
        "update session set started_at = min(started_at, ?), branch = coalesce(branch, ?) where id = ?",
        s.started_at,
        s.branch,
        id,
      );
      twins.session++;
    }
    repoint("session", id, s.id);
    io.run("update source set artifact = ? where session_id = ?", `session:${id}`, id);
    io.run(
      "update source_forgotten set artifact = ? where project_id = ? and artifact = ?",
      `session:${id}`,
      from.id,
      `session:${s.id}`,
    );
    io.run(
      "update extraction_run set target = ? where project_id = ? and target = ?",
      `session:${id}`,
      from.id,
      `session:${s.id}`,
    );
    if (there) drop("session", s.id);
    else io.run("update session set id = ? where id = ?", id, s.id);
  }

  // The same item outside a session (a file excerpt): the same text is one source, and other text is a later revision
  for (const x of io.all(
    `select id, kind, external_id from source x where project_id = ? and session_id is null and exists
      (select 1 from source k where k.project_id = ? and k.session_id is null and k.kind = x.kind and k.external_id = x.external_id)
      order by external_id, revision`,
    from.id,
    keep.id,
  ) as { id: number; kind: string; external_id: string }[]) {
    const [same] = io.all(
      `select k.id from source k join source x on x.id = ? where k.project_id = ? and k.session_id is null and k.kind = x.kind
        and k.external_id = x.external_id and k.text is x.text and k.author_kind is x.author_kind order by k.revision desc limit 1`,
      x.id,
      keep.id,
    ) as { id: number }[];
    if (same) {
      dropSource(x.id, same.id);
      twins["file excerpt"]++;
    } else {
      io.run(
        `update source set revision = 1 + (select max(revision) from (select revision from source where project_id in (?, ?)
          and session_id is null and kind = ? and external_id = ? union all select revision from source_forgotten
          where project_id in (?, ?) and kind = ? and external_id = ?)) where id = ?`,
        keep.id,
        from.id,
        x.kind,
        x.external_id,
        keep.id,
        from.id,
        x.kind,
        x.external_id,
        x.id,
      );
      notes.push({
        rule: "a file excerpt both projects held with different text",
        item: `source ${x.id} of project ${from.id}`,
        action: "now a later revision",
      });
    }
  }

  for (const [table, column, what] of [
    ["unit", "key", "record"],
    ["work", "key", "work item"],
    ["field_def", "name", "field"],
  ] as const)
    for (const r of io.all(
      `select m.id, k.id as other, m.${column} as key, ${table === "work" ? "m.updated_at > k.updated_at" : "0"} as newer
        from ${table} m join ${table} k on k.project_id = ? and k.${column} = m.${column} where m.project_id = ? order by m.id`,
      keep.id,
      from.id,
    ) as { id: number; other: number; key: string; newer: number }[]) {
      // Work under one key goes on in the item updated last; any other row of the kept project keeps its key
      const [id, project] = r.newer ? [r.other, keep.id] : [r.id, from.id];
      const next = free(io, table, column, [keep.id, from.id], r.key);
      io.run(`update ${table} set ${column} = ? where id = ?`, next, id);
      // A record is found by its fields' names, and the triggers that index it are off
      if (table === "field_def") {
        const named = "select unit_id from unit_field where field_def_id = ?";
        io.run(`delete from unit_fts where rowid in (${named})`, id);
        io.run(
          `insert into unit_fts (rowid, body, ident, alias) select id, body, ident, alias from unit_search_text where id in (${named})`,
          id,
        );
      }
      notes.push({
        rule: `a ${what} whose ${column} both projects used`,
        item: `${what} ${r.key} of project ${project}`,
        action: `now ${next}`,
      });
    }

  repoint("project", keep.id, from.id);
  drop("project", from.id);

  const held = Object.entries(twins).filter(([, n]) => n);
  if (held.length)
    notes.push({
      rule: "what both projects held",
      item: `${held.map(([what, n]) => plural(n, what)).join(", ")} of project ${from.id}`,
      action: `kept once, in project ${keep.id}`,
    });
  return { notes, stops };
}

/** Forget works in one project, so another can still hold the words. Only the owner's forget removes them for good */
const stillHeld = (io: MigrationIO, project: number): Line[] =>
  (
    io.all(
      `select distinct s.id from source_forgotten f join source s on s.project_id = f.project_id and s.artifact = f.artifact and s.kind = f.kind
        and s.external_id = f.external_id and s.content_hash = f.content_hash where f.project_id = ? order by s.id`,
      project,
    ) as { id: number }[]
  ).map((s) => ({
    rule: "words you forgot in one project that another still held",
    item: `s${s.id}`,
    action: `still in project ${project}; forget it with ${skill("forget")} too`,
  }));

/**
 * Gives every project its repository's one key, merging the projects that share it into the one with the most sessions. It runs inside
 * the migration's transaction with foreign keys off, and throws when a row it did not mean to remove is missing, which undoes everything.
 */
export function mergeProjects(io: MigrationIO): Merged {
  const notes: Line[] = [];
  const stops: Merged["stops"] = [];
  const groups = Map.groupBy(
    io.all(
      `select id, key, name, (select count(*) from session where project_id = p.id) as sessions from project p
        where key glob 'git:*' order by sessions desc, id`,
    ) as Project[],
    (p) => normalizeKey(p.key),
  );
  if ([...groups.values()].some((g) => g.length > 1)) {
    const triggers = io.all("select name, sql from sqlite_schema where type = 'trigger' order by rowid") as {
      name: string;
      sql: string;
    }[];
    for (const t of triggers) io.run(`drop trigger "${t.name}"`);
    const before = rowsOf(io);
    const gone = new Map<string, number>();
    for (const [key, [keep, ...others]] of groups) {
      if (!keep || !others.length) continue;
      for (const from of others) {
        const units = (
          io.all("select count(*) as n from unit where project_id = ?", from.id)[0] as { n: number }
        ).n;
        const got = mergeInto(io, keep, from, gone);
        stops.push(...got.stops);
        notes.push(
          {
            rule: "a project of a repository another project has too",
            item: `project ${from.id} ${from.key} (${plural(from.sessions, "session")}, ${plural(Number(units), "record")})`,
            action: `merged into project ${keep.id}, ${key}`,
          },
          ...got.notes,
        );
      }
      notes.push(...stillHeld(io, keep.id));
    }
    if (stops.length) return { notes, stops };
    for (const [table, n] of rowsOf(io))
      if (n !== (before.get(table) ?? 0) - (gone.get(table) ?? 0))
        throw new Error(`Merging the projects of one repository lost rows of ${table}; nothing was changed`);
    const astray = `select 1 from source where session_id is not null and artifact is not 'session:' || session_id
      union all select 1 from source s join session e on e.id = s.session_id where e.project_id <> s.project_id
      union all select 1 from extraction_run where session_id is not null and target glob 'session:*' and target is not 'session:' || session_id`;
    if (io.all(astray).length)
      throw new Error(
        "Merging the projects of one repository left a session's rows apart; nothing was changed",
      );
    for (const t of triggers) io.run(t.sql);
  }
  for (const [key, [p]] of groups) {
    if (!p) continue;
    const name = key === p.key && !key.startsWith("git:dev.azure.com/") ? p.name : keyName(key);
    if (key === p.key && name === p.name) continue;
    io.run("update project set key = ?, name = ? where id = ?", key, name, p.id);
    notes.push({
      rule: "a project now under its repository's one key",
      item: `project ${p.id} ${p.key}`,
      action: `now ${key} (${name})`,
    });
  }
  return { notes, stops };
}
