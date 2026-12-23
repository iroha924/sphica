#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The program behind the init, doctor, and uninstall Skills: `node dist/cli.js <command>`.
//
// **Each command declares the flags it accepts** (COMMANDS), so another command's flag (`doctor --yes`) or an extra argument
// (`doctor garbage`) fails before anything runs. Usage text is built from these declarations and never written separately.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { bindOwner, dbInit, inspect, reindex } from "./admin.ts";
import { leaves } from "./anchors.ts";
import { type Audit, auditClosing, auditQuotes, auditSections } from "./audit-quotes.ts";
import {
  callsDir,
  callsRejectedDir,
  flush,
  queueReport,
  readState,
  rejectedDir,
  spool,
  spoolDir,
  unregisteredDir,
} from "./capture.ts";
import { withDb } from "./cli/common.ts";
import { closing, failure, indent, section, steps, stopped, title } from "./cli/view.ts";
import { dbFile, inTransaction, type Reads, SCHEMA_REVISION } from "./db.ts";
import { refusalText, workerPlace } from "./git.ts";
import { ghUser } from "./github.ts";
import { readLogs, unrecorded, written } from "./history.ts";
import { hookReport } from "./hook-log.ts";
import { type Mark, mark, outside, pad, plain, width } from "./panel.ts";
import { observe, removalSteps, ROOT, report, UPDATE_NOTE, versionAt } from "./plugin.ts";
import { checkLocalName, identify, nameLocal, repositoryRoot } from "./project.ts";
import { splitLine } from "./split-check.ts";
import { requireRuntime, sphicaHome } from "./sqlite.ts";
import { plural, reason, skill } from "./text.ts";

/** The reason as shown. A file error quotes its path, which a checkout may have chosen; our own messages keep their lines */
const told = (e: unknown): string =>
  e instanceof Error && "path" in e ? outside(reason(e)) : plain(reason(e));

/**
 * Record tool calls no hook or host placed, by project and host: the same conditions as the view agent_ineligible_source, under which
 * no reply of that host from the first such call on is adopted as an AI decision. waiting holds the tool use ids kept in calls/.
 */
async function adoptionStops(
  db: Reads,
  waiting: Set<string>,
  say: (m: Mark, label: string, text: string) => void,
): Promise<void> {
  const calls = await db
    .selectFrom("record_call as c")
    .innerJoin("project as p", "p.id", "c.project_id")
    .select(["p.id", "p.name", "p.key", "c.host", "c.tool_use_id", "c.called_at"])
    .where((eb) =>
      eb.or([
        eb("c.host", "is", null),
        eb.and([eb("c.host", "=", "codex"), eb("c.caller_session", "is", null)]),
        eb.and([
          eb("c.host", "=", "claude-code"),
          eb.not(
            eb.exists(
              eb
                .selectFrom("tool_call_observation as o")
                .select("o.id")
                .where("o.host", "=", "claude-code")
                .whereRef("o.tool_use_id", "=", "c.tool_use_id"),
            ),
          ),
        ]),
      ]),
    )
    .orderBy("p.name")
    .orderBy("c.called_at")
    .execute();
  // A joined observation with no turn still keeps every later reply of its session out
  const turnless = await db
    .selectFrom("tool_call_observation as o")
    .innerJoin("session as se", (j) =>
      j.on("se.host", "=", "claude-code").onRef("se.external_id", "=", "o.session_external"),
    )
    .innerJoin("project as p", "p.id", "se.project_id")
    .select((eb) => [
      "p.id",
      "p.name",
      "p.key",
      eb.fn.count<number>("se.id").distinct().as("sessions"),
      eb.fn.min("o.observed_at").as("first"),
    ])
    .where("o.host", "=", "claude-code")
    .where("o.turn_id", "is", null)
    .groupBy(["p.id", "p.name", "p.key"])
    .orderBy("p.name")
    .execute();
  const groups = new Map<string, typeof calls>();
  for (const c of calls) {
    const k = `${c.id}\u0000${c.host ?? ""}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  // Names need not be unique; the key tells two projects of one name apart
  const keys = new Map<string, Set<string>>();
  for (const c of [...calls, ...turnless]) keys.set(c.name, (keys.get(c.name) ?? new Set()).add(c.key));
  const named = (p: { name: string; key: string }) =>
    outside((keys.get(p.name)?.size ?? 0) > 1 ? `${p.name} (${p.key})` : p.name);
  for (const group of groups.values()) {
    const [first] = group;
    if (!first) continue;
    const from = new Date(first.called_at).toLocaleString("sv-SE");
    const n = group.length;
    const text =
      first.host === "claude-code"
        ? (() => {
            const resend = group.filter((c) => c.tool_use_id && waiting.has(c.tool_use_id)).length;
            return `Claude Code replies from ${from} on are not adopted as AI decisions: ${plural(n, "record tool call")} without a hook observation (${resend} waiting to be resent, ${n - resend} that cannot be)`;
          })()
        : first.host === "codex"
          ? `Codex replies from ${from} on are not adopted as AI decisions: ${plural(n, "record tool call")} that named no session`
          : `replies of every host from ${from} on are not adopted as AI decisions: ${plural(n, "record tool call")} that named no host`;
    say("warn", "AI adoption", `${named(first)}: ${text}`);
  }
  for (const t of turnless)
    say(
      "warn",
      "AI adoption",
      `${named(t)}: Claude Code replies in ${plural(Number(t.sessions), "session")} from ${new Date(t.first ?? "").toLocaleString("sv-SE")} on are not adopted as AI decisions: a record tool's hook did not know the turn`,
    );
}

async function doctor(cwd: string): Promise<void> {
  const issues: string[] = [];
  const count = (m: Mark, label: string) => {
    if (m === "warn" || m === "fail") issues.push(label);
    if (m === "fail") process.exitCode = 1;
  };
  const say = (m: Mark, label: string, text: string) => {
    count(m, label);
    console.log(indent(`  ${mark(m)} ${pad(label, 26)}${text}`));
  };
  console.log(title("sphica doctor"));
  // Print before the database. Version drift should be visible regardless of the database.
  const plugin = report(observe(identify(cwd)?.root ?? cwd));
  issues.push(...plugin.issues);
  if (plugin.failures.length) process.exitCode = 1;
  // Lines at column 0 are section headings; indented lines are their contents (the shape plugin.ts report builds)
  for (const line of plugin.lines) console.log(/^\S/.test(line) ? section(line) : indent(line));
  if (plugin.updates.length) console.log(steps("To update", plugin.updates, UPDATE_NOTE));
  console.log(section("DB", true));
  let runtime = true;
  try {
    requireRuntime();
    say("ok", "Node", process.version);
    const split = splitLine();
    say(split.mark, "Word splitting", split.text);
  } catch (e) {
    runtime = false;
    say("fail", "Node", plain(reason(e)));
  }
  // Reviews and rename notes read the work tree through the git worker, which refuses some places for its own directory.
  // Trying it makes that directory, so a home Sphica has never been set up in is left as it is
  const tree = fs.lstatSync(path.join(os.homedir(), ".sphica"), { throwIfNoEntry: false })
    ? repositoryRoot(cwd)
    : null;
  if (tree) {
    const place = await workerPlace(tree);
    if (place === "ready") say("ok", "Git worker", "ready");
    else if (place.unread === "refused")
      say(
        "warn",
        "Git worker",
        `would not start: ${refusalText(place.code)}. Reviews cannot read this work tree until that changes`,
      );
    else
      say(
        "warn",
        "Git worker",
        place.unread === "timeout" ? "did not answer in time" : "could not be started",
      );
  }
  const file = dbFile();
  let usable = false;
  if (!runtime) say("none", "DB", "cannot check until Node is upgraded");
  else if (!fs.existsSync(file))
    say("fail", "DB", `missing (${outside(file)}). Create it with ${skill("init")}`);
  else {
    try {
      const x = inspect(file);
      usable = x.revision === SCHEMA_REVISION;
      say("ok", "DB", `${outside(file)} (${(x.bytes / 1024 / 1024).toFixed(1)} MB)`);
      say(
        usable ? "ok" : "fail",
        "Schema version",
        usable
          ? `revision ${x.revision}`
          : `revision ${x.revision}, this Sphica expects ${SCHEMA_REVISION} (${x.revision < SCHEMA_REVISION ? `made by an older Sphica: run ${skill("init")} to migrate it` : "update the Sphica plugin"})`,
      );
      const broken = Object.entries(x.fts).filter(([, v]) => v !== null);
      say(
        broken.length ? "fail" : "ok",
        "Full-text index",
        broken.length
          ? `broken: ${broken.map(([k, v]) => `${k} (${plain(v ?? "")})`).join(" / ")}. Rebuild it with ${skill("doctor", "--reindex")}`
          : "healthy",
      );
    } catch (e) {
      say("fail", "DB", `cannot read: ${told(e)}`);
    }
  }
  const s = readState();
  if (s.unreadable)
    say("fail", "Recording", `the queue cannot be read (${outside(s.unreadable)}) at ${outside(spoolDir())}`);
  else
    say(
      s.stuck ? "fail" : "ok",
      "Recording",
      `${s.pending} pending${s.flushedAt ? ` / last sent ${new Date(s.flushedAt).toLocaleString("sv-SE")}` : ""}${
        s.stuck ? ` / failed: ${outside(s.stuck)} (sent again after the next turn)` : ""
      }`,
    );
  const h = hookReport();
  const counted = (of: Record<string, number>) =>
    Object.entries(of)
      .sort(([, a], [, b]) => b - a)
      .map(([what, n]) => `${what}: ${n}`)
      .join(" / ");
  const cut = Object.keys(h.cut).length > 0;
  const missed = Object.keys(h.missed).length > 0;
  say(
    // A named project outside git has no status to read, so a failed one alone is no fault
    cut || Object.keys(h.missed).some((k) => !k.endsWith("(failed)")) ? "warn" : h.runs ? "ok" : "none",
    "Hooks",
    h.runs === 0
      ? "no run logged in the last 7 days"
      : [
          `${plural(h.runs, "run")} logged in the last 7 days${h.slowest ? `, the slowest ${(h.slowest.ms / 1000).toFixed(1)} s (${h.slowest.what}, ${(h.slowest.stepMs / 1000).toFixed(1)} s of it on ${h.slowest.step})` : ""}`,
          ...(cut ? [`ended before they finished, at the step they were on: ${counted(h.cut)}`] : []),
          ...(missed ? [`steps that gave nothing: ${counted(h.missed)}`] : []),
        ].join(". "),
  );
  const q = queueReport();
  const dirOf = {
    queue: spoolDir(),
    calls: callsDir(),
    rejected: rejectedDir(),
    unregistered: unregisteredDir(),
    callsRejected: callsRejectedDir(),
  };
  const minutes = (ms: number) =>
    ms < 2 * 3_600_000
      ? `${Math.round(ms / 60_000)} min`
      : ms < 2 * 86_400_000
        ? `${Math.round(ms / 3_600_000)} h`
        : `${Math.round(ms / 86_400_000)} days`;
  const reasons = (r: Record<string, number>) =>
    Object.entries(r)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([why, n]) => `${outside(why)} ${n}`)
      .join(", ");
  for (const [k, d] of Object.entries(q.dirs) as [
    keyof typeof dirOf,
    (typeof q.dirs)[keyof typeof dirOf],
  ][]) {
    // The queue's own line says so already
    if (d.code && k !== "queue")
      say("fail", "Queue directory", `${outside(dirOf[k])} cannot be read (${outside(d.code)})`);
    if (d.temp.count)
      say(
        "warn",
        "Left-behind files",
        `${plural(d.temp.count, "temporary file")} older than a minute in ${outside(dirOf[k])} (oldest ${minutes(d.temp.oldestMs)}, ${d.temp.bytes} bytes): written but never put in the queue`,
      );
  }
  if (q.dirs.rejected.files)
    say(
      "warn",
      "Rejected records",
      `${plural(q.dirs.rejected.files, "record")} in ${outside(rejectedDir())}: ${reasons(q.rejected)}. Fix them, then move them back to ${outside(spoolDir())} to resend`,
    );
  if (q.held.length)
    say(
      "none",
      "Held recordings",
      `for projects not registered, in ${outside(unregisteredDir())}: ${q.held.map((h) => `${outside(h.project)} ${h.count} (oldest ${minutes(h.oldestMs)})`).join(" / ")}. Register a project with ${skill("init")} to send its recordings`,
    );
  if (q.pruned)
    say(
      "none",
      "Last prune",
      `${plural(q.pruned.count, "waiting recording")} dropped at ${new Date(q.pruned.at).toLocaleString("sv-SE")}`,
    );
  if (q.dirs.calls.files)
    say(
      "none",
      "Observations to resend",
      `${plural(q.dirs.calls.files, "record tool observation")} ${q.dirs.calls.files === 1 ? "waits" : "wait"} in ${outside(callsDir())} for the next send`,
    );
  if (q.dirs.callsRejected.files)
    say(
      "warn",
      "Observations not sent",
      `${plural(q.dirs.callsRejected.files, "file")} in ${outside(callsRejectedDir())}: ${reasons(q.callsRejected)}`,
    );
  if (usable) {
    try {
      await withDb("reader", async (db) => {
        // Unbound is not a fault: only harvest and glean need it, and only for pull requests where the owner is not a maintainer
        const owners = await db
          .selectFrom("owner_identity")
          .select(["external_id", "login"])
          .where("provider", "=", "github")
          .orderBy("bound_at")
          .execute();
        say(
          owners.length ? "ok" : "none",
          "GitHub owner",
          owners.length
            ? owners.map((o) => `${outside(o.login ?? "?")} (id ${outside(o.external_id)})`).join(" / ")
            : `none. Bind it with ${skill("init")} while gh is signed in`,
        );
        // Two keys holding the same words are allowed (a rewrite is saved as a successor); several live ones are usually a record saved twice
        const twice = await db
          .selectFrom("unit")
          .select("project_id")
          .where("lifecycle", "in", ["active", "candidate"])
          .groupBy(["project_id", "content_hash"])
          .having((eb) => eb.fn.countAll(), ">", 1)
          .execute();
        if (twice.length)
          say(
            "warn",
            "Records",
            `${plural(twice.length, "set")} of live records hold the same words. Read them with Sphica's read and withdraw the extra ones with ${skill("glean")}`,
          );
        await adoptionStops(db, q.waiting, say);
        const rows = await db
          .selectFrom("project as p")
          .select((eb) => [
            "p.name",
            eb
              .selectFrom("unit as u")
              .select((u) => u.fn.countAll<number>().as("n"))
              .whereRef("u.project_id", "=", "p.id")
              .as("records"),
            eb
              .selectFrom("extraction_run as r")
              .select((r) => r.fn.max("r.finished_at").as("at"))
              .whereRef("r.project_id", "=", "p.id")
              .where("r.status", "=", "saved")
              // A migration's own run is not an extraction
              .where("r.origin", "<>", "migration")
              .as("extracted"),
          ])
          .orderBy("p.name")
          .execute();
        if (rows.length) console.log(section("Projects", true));
        const column = Math.max(...rows.map((x) => width(outside(x.name)))) + 2;
        for (const x of rows)
          console.log(
            indent(
              `  ${mark("none")} ${pad(outside(x.name), column)}${plural(Number(x.records ?? 0), "record")}${
                x.extracted ? ` / last extraction ${new Date(x.extracted).toLocaleString("sv-SE")}` : ""
              }`,
            ),
          );
      });
    } catch (e) {
      say("fail", "DB", `cannot read: ${told(e)}`);
    }
  }
  // Count by rows, not unique names (multiple Codex caches or projects with the same name still count separately).
  console.log(
    `${closing(
      `${mark(issues.length ? "warn" : "ok")} ${
        issues.length
          ? `${issues.length} to fix: ${[...new Set(issues)]
              .map((name) => {
                const n = issues.filter((x) => x === name).length;
                return n > 1 ? `${name} ×${n}` : name;
              })
              .join(" / ")}`
          : "nothing to fix"
      }`,
    )}`,
  );
}

const GH_WHY = {
  missing: `gh could not be started. Install GitHub CLI, run gh auth login, then ${skill("init")} again`,
  failed: `gh api user failed (signed out or offline). Run gh auth login, then ${skill("init")} again`,
  unexpected: "unexpected response from gh api user",
} as const;

/**
 * Binds the GitHub account gh is signed in to as the owner's, so their words adopt in repositories they do not maintain.
 * Without gh the rest of Sphica works, so every outcome is one line and none fails init.
 */
async function bindGitHub(): Promise<void> {
  const user = await ghUser();
  const line = (m: Mark, text: string) => console.log(indent(`${mark(m)} ${text}`));
  if (!user.ok) {
    line("warn", `GitHub account not bound: ${GH_WHY[user.reason]}`);
    return;
  }
  const who = `${outside(user.login)} (id ${user.id})`;
  const b = bindOwner(user);
  if (b.kind === "bound") line("ok", `GitHub account ${who} bound as the owner`);
  else if (b.kind === "already") line("none", `GitHub account ${who} already bound`);
  else if (b.kind === "other")
    line(
      "warn",
      `gh is signed in as ${who}, but ${outside(b.login ?? "?")} (id ${outside(b.id)}) is bound as the owner; not added`,
    );
  else line("none", `GitHub account not bound: the database is revision ${b.revision}`);
}

/** How long one import may spend sending its records; a large history can take more than a hook's send */
const IMPORT_SEND_MS = 120_000;

/**
 * The repository's past sessions from both hosts' own logs, queued and sent the way live capture sends them. A session the database
 * holds, or one still waiting in the queue, is skipped whole, so running it again adds nothing. Prints counts, never a message.
 */
async function importPast(place: { key: string; legacyKey?: string; root: string }): Promise<void> {
  const { logs, unreadable, elsewhere } = await readLogs({
    key: place.legacyKey ?? place.key,
    match: place.key,
    root: place.root,
  });
  const left: Record<string, number> = {};
  for (const l of logs) if (l.excluded) left[l.excluded] = (left[l.excluded] ?? 0) + 1;
  const keys = [...new Set([place.key, place.legacyKey ?? place.key])];
  const { fresh, known, running } = await withDb("reader", (db) => unrecorded(db, logs, keys));
  // Counted once per message id, as the send writes a repeated one once
  const messages = new Set<string>();
  for (const log of fresh)
    for (const r of log.records) {
      spool(r);
      if (r.kind === "message") messages.add(`${r.host}\0${r.session}\0${r.id}`);
    }
  const queued = messages.size;
  const sent = fresh.length ? await flush(dbFile(), IMPORT_SEND_MS) : { sent: 0, deferred: 0, rejected: 0 };
  const done = fresh.length ? await withDb("reader", (db) => written(db, fresh, keys)) : 0;
  const out = [
    `${plural(fresh.length, "past session")} imported (${done} of ${queued} messages written)`,
    ...(known ? [`${known} already recorded, so not read again`] : []),
    ...(running ? [`${running} still waiting to be sent by recording, so left to it`] : []),
    ...Object.entries(left).map(([why, n]) => `${n} left out: ${why}`),
    ...(elsewhere ? [`${plural(elsewhere, "log")} of other directories not read`] : []),
    ...(unreadable ? [`${plural(unreadable, "log file")} could not be read`] : []),
  ];
  const short = done < queued || sent.rejected > 0;
  console.log(indent(`${mark(short ? "warn" : "ok")} ${out.join("; ")}`));
  if (short)
    console.log(
      indent(
        `${mark("warn")} ${sent.rejected ? `${plural(sent.rejected, "record")} rejected; ` : ""}the rest stays queued and is sent by the next hook. ${skill("doctor")} shows the queue`,
      ),
    );
}

/**
 * First-time setup: the database, then the project dir belongs to (a repository without a remote needs --name). Safe to run again.
 * A bad --name and a name that differs from the one already given stop before anything is written.
 */
async function init(flags: { cwd?: string; name?: string; history?: boolean }): Promise<void> {
  const cwd = flags.cwd ?? process.cwd();
  if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`${outside(cwd)} is not a directory`);
  const found = identify(cwd);
  if (flags.name !== undefined) {
    checkLocalName(flags.name);
    if (found?.key.startsWith("git:"))
      throw new Error(
        `${outside(found.root)} has a git remote, so its key is ${outside(found.key)}. Run init without --name`,
      );
    if (found && found.key !== `local:${flags.name}`)
      throw new Error(
        `${outside(found.root)} is already named ${outside(found.name)}. Its records stay under that name, so keep it`,
      );
  }
  await boxed("sphica init", async () => {
    dbInit();
    await bindGitHub();
    // A place already under this name (the named directory or one below it) is used as is, so the name table never gains a second place
    const place = flags.name !== undefined && !found ? nameLocal(cwd, flags.name) : found;
    if (!place) {
      const root = repositoryRoot(cwd);
      if (root)
        console.log(
          indent(
            `${mark("warn")} ${outside(root)} has no git remote. Register it with ${skill("init", "--name <name>")}`,
          ),
        );
      return;
    }
    await withDb("ingest", async (db) => {
      const added = await inTransaction(db, (trx) =>
        trx
          .insertInto("project")
          .values({ key: place.key, name: place.name })
          .onConflict((oc) => oc.column("key").doNothing())
          .returning("id")
          .executeTakeFirst(),
      );
      console.log(
        indent(
          `${mark(added ? "ok" : "none")} ${outside(place.name)} ${added ? "registered" : "already registered"} (${outside(place.key)}, ${outside(place.root)})`,
        ),
      );
      if (added && !flags.history)
        console.log(
          indent(
            `${mark("none")} past sessions in the hosts' logs can be imported with ${skill("init", "--history")}`,
          ),
        );
    });
    if (flags.history) await importPast(place);
  });
}

/**
 * Deletes ~/.sphica: the database, the recording queue, and the hooks' state. The plugin and the marketplace are the owner's to remove,
 * so only their commands are shown. The Skill asks the owner before it passes yes.
 */
async function uninstall(yes: boolean): Promise<void> {
  const home = sphicaHome();
  // Inside by path segments: ~/.sphica-old is a sibling, not a folder in ~/.sphica
  const inHome = (p: string) => {
    const rel = path.relative(home, path.resolve(p));
    return rel === "" || !leaves(rel);
  };
  const where = [
    home,
    ...(process.env.SPHICA_DB && !inHome(process.env.SPHICA_DB) ? [process.env.SPHICA_DB] : []),
  ];
  await boxed("sphica uninstall", async () => {
    // SPHICA_HOME may name any directory (tests and measurements set it); a recursive delete must never follow it
    if (process.env.SPHICA_HOME)
      throw new Error(
        "SPHICA_HOME is set; uninstall deletes only ~/.sphica. Unset SPHICA_HOME and run it again",
      );
    if (!fs.existsSync(home)) console.log(indent(`${mark("none")} ${outside(home)} does not exist`));
    else {
      if (!yes)
        throw new Error(`This deletes ${outside(home)} and every record in it. Pass --yes to go ahead`);
      fs.rmSync(home, { recursive: true, force: true });
      console.log(indent(`${mark("ok")} deleted ${outside(home)}`));
    }
    if (where.length > 1)
      console.log(
        indent(
          `${mark("warn")} SPHICA_DB points outside it (${outside(where[1] ?? "")}); delete that file yourself`,
        ),
      );
    console.log(steps("To remove the rest", removalSteps(), "Sphica does not run these for you"));
  });
}

/**
 * doctor --audit-quotes: the saved rows that rest on words the quotation rule refuses. It opens the reader connection alone, so nothing
 * it finds, and nothing in the database, can make it write.
 */
async function auditReport(): Promise<void> {
  const head = "sphica doctor --audit-quotes";
  let audit: Audit;
  try {
    audit = await withDb("reader", (db) => auditQuotes(db));
  } catch (e) {
    console.log(failure(head, told(e)));
    process.exitCode = 1;
    return;
  }
  console.log(title(head));
  for (const lines of auditSections(audit)) console.log(indent(lines.join("\n")));
  console.log(closing(`${mark(audit.findings.length ? "warn" : "ok")} ${auditClosing(audit)}`));
}

/** Adds a heading and closing to admin.ts output lines. A failure closes the heading already printed */
async function boxed(head: string, fn: () => unknown): Promise<void> {
  console.log(title(head));
  try {
    await fn();
  } catch (e) {
    console.log(stopped(told(e)));
    process.exitCode = 1;
    return;
  }
  console.log(closing(`${mark("ok")} done`));
}

/** A flag takes the value it names, or none */
type Flag = { value?: string; brief: string };
type Given = Record<string, string | true | undefined>;
type Command = { brief: string; flags: Record<string, Flag>; run(given: Given): unknown };

const text = (v: string | true | undefined): string | undefined => (typeof v === "string" ? v : undefined);

// The Skills' flag tables and command lines name these (scripts/check-pairs.mjs compares them)
const COMMANDS = new Map<string, Command>([
  [
    "init",
    {
      brief: "Create or migrate the database, bind your GitHub account, and register the current repository",
      flags: {
        cwd: { value: "dir", brief: "The project directory (defaults to the current directory)" },
        name: { value: "name", brief: "Name a project without a git remote on this machine" },
        history: { brief: "Also import this repository's past sessions from the hosts' own logs" },
      },
      run: (f) => init({ cwd: text(f.cwd), name: text(f.name), history: f.history === true }),
    },
  ],
  [
    "doctor",
    {
      brief: "Check the plugin's versions, Node, the database, and recording",
      flags: {
        reindex: { brief: "Rebuild the full-text index, and clear deleted text left in the database file" },
        "audit-quotes": { brief: "List saved adoptions and reasons that rest on quoted words" },
      },
      run: (f) => {
        // The audit promises to write nothing, so it does not share a run with the one flag that writes
        if (f.reindex && f["audit-quotes"])
          throw new Error(
            "--audit-quotes only reads, so it cannot go with --reindex. Run them one at a time",
          );
        if (f["audit-quotes"]) return auditReport();
        return f.reindex ? boxed("sphica doctor --reindex", () => reindex()) : doctor(process.cwd());
      },
    },
  ],
  [
    "uninstall",
    {
      brief: "Delete this machine's Sphica data (~/.sphica) and show how to remove the plugin",
      flags: { yes: { brief: "Go ahead. Without it nothing is deleted" } },
      run: (f) => uninstall(f.yes === true),
    },
  ],
]);

/** The flags given, or an error naming the first argument the command does not take */
function parse(args: string[], flags: Command["flags"]): Given {
  const { tokens } = parseArgs({
    args,
    // Its own refusals quote what was typed in their own words, so the tokens are judged here
    strict: false,
    tokens: true,
    options: Object.fromEntries(
      Object.entries(flags).map(([name, f]) => [
        name,
        { type: f.value ? ("string" as const) : ("boolean" as const) },
      ]),
    ),
  });
  const given: Given = {};
  for (const t of tokens) {
    if (t.kind === "positional") throw new Error(`Extra argument: ${outside(t.value)}`);
    if (t.kind !== "option") continue;
    const flag = Object.hasOwn(flags, t.name) ? flags[t.name] : undefined;
    if (!flag || !t.rawName.startsWith("--")) throw new Error(`Unknown flag: ${outside(t.rawName)}`);
    if (given[t.name] !== undefined) throw new Error(`--${t.name} can be given only once`);
    if (!flag.value && t.value !== undefined) throw new Error(`--${t.name} takes no value`);
    // `--name --history` leaves the name out; a value that starts with - can still be given as --cwd=-x
    if (flag.value && (!t.value || (!t.inlineValue && t.value.startsWith("-"))))
      throw new Error(`--${t.name} needs a value`);
    given[t.name] = t.value ?? true;
  }
  return given;
}

const table = (rows: [string, string][]) => {
  const column = Math.max(...rows.map(([name]) => name.length)) + 2;
  return rows.map(([name, brief]) => `  ${name.padEnd(column)}${brief}`).join("\n");
};

const usage = (name?: string, command?: Command): string =>
  command
    ? `Usage: node cli.js ${name} [flags]\n\n${command.brief}\n\nFlags:\n${table(
        Object.entries(command.flags).map(([flag, f]) => [
          `--${flag}${f.value ? ` <${f.value}>` : ""}`,
          f.brief,
        ]),
      )}`
    : `Usage: node cli.js <command> [flags]\n\nCommands:\n${table(
        [...COMMANDS].map(([command, c]) => [command, c.brief]),
      )}\n\nEach command takes --help. --version shows the version and where it runs from`;

async function main([name, ...rest]: string[]): Promise<void> {
  // Built only from the command's own name, never from what was typed
  let heading = "sphica";
  try {
    if (name === undefined || name === "--help" || name === "-h") return console.log(usage());
    if (name === "--version" || name === "-v") return console.log(`${versionAt(ROOT) ?? "unknown"}  ${ROOT}`);
    const command = COMMANDS.get(name);
    if (!command)
      throw new Error(
        `Unknown ${name.startsWith("-") ? "flag" : "command"}: ${outside(name)}\n\nRun --help for usage`,
      );
    heading = `sphica ${name}`;
    if (rest.includes("--help") || rest.includes("-h")) return console.log(usage(name, command));
    await command.run(parse(rest, command.flags));
  } catch (e) {
    console.error(failure(heading, told(e), process.stderr));
    process.exitCode = 1;
  }
}

await main(process.argv.slice(2));
