// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// How long each delivery hook (the bundled deliver.js, a fresh process per call as the hosts run it), capture's drain, overview's delivery
// view over a 90-day log, its why view of a file many decisions name, and its change view of a branch of many files take as records grow. Every reply is checked for what it must hold, so one that fails quietly never passes as fast.
// node server/evals/scale/run.ts [--sizes 359,1000] [--no-stress] [--no-drain] [--no-delivery-view] [--no-why-view] [--no-change-view]; timings belong to the machine printed first.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { inTransaction } from "../../src/db.ts";
import { deliveryOverview } from "../../src/delivery-view.ts";
import { checkRecord, saveRecord, type Target } from "../../src/record.ts";
import { READ_BUDGET } from "../../src/reply-budget.ts";
import { bytes } from "../../src/text.ts";
import { openRun } from "../../src/trace.ts";
import {
  hash,
  insert,
  manyAdopted,
  message,
  plan,
  project,
  session,
  statements,
  type TempDb,
  tempDb,
} from "../../test/temp-db.ts";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const HOOK = path.join(ROOT, "plugin", "dist", "deliver.js");
const MCP = path.join(ROOT, "plugin", "dist", "mcp.js");
const RUNS = 5;
const BAR_MS = 1000;
const PER_SAVE = 50;
const KEY = "git:github.com/o/r";

// Never the owner's ~/.sphica: the drain below and everything this process opens use a home of its own
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-scale-")));
const home = path.join(base, "home");
// The children's temp directory sits beside their home: the git worker refuses a home inside the temp directory
const tmp = path.join(base, "tmp");
for (const dir of [home, tmp]) fs.mkdirSync(dir);
process.env.SPHICA_HOME = path.join(home, ".sphica");
const { flush, spoolDir } = await import("../../src/capture.ts");

/** Each Claude Code delivery hook's time limit in ms, read from the shipped hooks.json */
function limits(): Record<string, number> {
  const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin", "hooks", "hooks.json"), "utf8"))
    .hooks as Record<string, { hooks: { args?: string[]; timeout?: number }[] }[]>;
  const out: Record<string, number> = {};
  for (const [event, groups] of Object.entries(hooks))
    for (const h of groups.flatMap((g) => g.hooks))
      if (h.args?.some((a) => a.endsWith("dist/deliver.js")) && h.timeout) out[event] = h.timeout * 1000;
  return out;
}

type Unit = Record<string, unknown>;
type Fixture = {
  name: string;
  units: number;
  /** Keys the cases expect, filled while seeding */
  keys: Record<string, string>;
  db: TempDb;
  repo: string;
  projectId: number;
};

const constraint = (i: number, quote: string, extra: Unit = {}): Unit => ({
  key: `k${i}`,
  kind: "constraint",
  stance: "do",
  text: quote,
  aliases: ["scale", "benchmark"],
  ...extra,
});

/** The shape the pilot measured: a constraint with two anchored paths (one with a symbol) and two rejected options */
const uniform = (i: number): Unit =>
  constraint(i, `Rule ${i}: keep module${i} pure.`, {
    options: [
      { text: `option alpha${i}`, outcome: "rejected" },
      { text: `option beta${i}`, outcome: "rejected" },
    ],
    anchors: [
      { path: `src/mod${i}/a.ts`, symbol: `fnAlpha${i}`, role: "applies_to" },
      { path: `src/mod${i}/b.ts`, role: "applies_to" },
    ],
  });

const LONG = (i: number, j: number) => `long option ${i}-${j} `.padEnd(500, "x");

/**
 * The stress shape, per record index: 5 % share one path, 1 % carry 20 anchors and 12 options of 500 characters, 10 % are broad
 * constraints, 10 % location-free don't/defer decisions (what review matches by option), 5 % dead ends anchored to a command, 1 in 500
 * conflicts with a record of the previous save (never the last record, which the cases name); the rest are uniform.
 */
function stress(i: number, prefix: (b: number) => string): Unit {
  const r = i % 100;
  if (r < 5)
    return constraint(i, `Rule ${i}: guard the shared module.`, {
      anchors: [
        { path: "src/shared/hot.ts", role: "applies_to" },
        { path: `src/mod${i}/a.ts`, role: "applies_to" },
      ],
    });
  if (r === 5)
    return constraint(i, `Rule ${i}: keep the wide module stable.`, {
      anchors: Array.from({ length: 20 }, (_, j) => ({ path: `src/wide${i}/f${j}.ts`, role: "applies_to" })),
      options: Array.from({ length: 12 }, (_, j) => ({ text: LONG(i, j), outcome: "rejected" })),
    });
  if (r < 16) return constraint(i, `Rule ${i}: write every log line in English.`);
  if (r >= 26 && r < 31)
    return {
      key: `k${i}`,
      kind: "dead_end",
      text: `Rule ${i}: running tool${i} with --flag${i} fails on the runners.`,
      // Real anchors share their program, so every one of them passes the program test of a shell call that runs it
      commands: [`npm run tool${i} --flag${i}`],
      aliases: ["scale", "benchmark"],
    };
  if (r < 26)
    return {
      key: `k${i}`,
      kind: "decision",
      stance: r % 2 ? "dont" : "defer",
      text: `Rule ${i}: no vendor${i} client.`,
      options: [{ text: `vendor${i}client`, outcome: "rejected" }],
      aliases: ["scale", "benchmark"],
    };
  const u = uniform(i);
  if (i % 500 === 250 && i >= PER_SAVE)
    u.conflicts = [`${prefix(Math.floor((i - PER_SAVE) / PER_SAVE))}k${i - PER_SAVE}`];
  return u;
}

/** Saves n records through the real check and save path, PER_SAVE at a time, each quoting its own owner message */
async function seed(db: TempDb, projectId: number, n: number, shape: (i: number) => Unit): Promise<void> {
  const prefix = (b: number) => `trace:ext-b${b}/`;
  for (let b = 0; b * PER_SAVE < n; b++) {
    const units: Unit[] = [];
    for (let i = b * PER_SAVE; i < Math.min(n, (b + 1) * PER_SAVE); i++) {
      const u = shape(i);
      const quote = String(u.text);
      const m = message(db, projectId, { id: `m${i}`, text: `${quote} That is settled.` });
      units.push({
        ...u,
        evidence: [{ source: `s${m}`, quote, role: "states" }],
        ...(u.kind === "dead_end" ? {} : { adoption: [{ source: `s${m}`, quote }] }),
      });
    }
    const target: Target = {
      projectId,
      origin: "trace",
      prefix: prefix(b),
      sessionId: "s1",
      root: null,
      sources: null,
    };
    await inTransaction(db.ingest, async (trx) => {
      const run = await openRun(trx, {
        projectId,
        origin: "trace",
        target: "session:s1",
        sessionId: "s1",
        draftId: `d${b}`,
      });
      return saveRecord(trx, target, run, await checkRecord(trx, target, { units }), []);
    });
  }
}

/** A checkout whose origin is the project, with a default branch to compare against and a change touching anchored files */
function checkout(changed: string[], added: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-scale-repo-")));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/o/r.git");
  git("config", "user.email", "scale@example.invalid");
  git("config", "user.name", "scale");
  for (const rel of changed) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), "export {};\n");
  }
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  for (const rel of changed) fs.appendFileSync(path.join(dir, rel), `${added}\n`);
  return dir;
}

async function build(name: string, n: number, kind: "uniform" | "stress"): Promise<Fixture> {
  const db = tempDb();
  const p = project(db, KEY, "o/r");
  const last = n - 1;
  // The last record is uniform in both shapes (99 % 100 is uniform), so the prompt, read, edit, and shell cases name it
  const shape = kind === "uniform" ? uniform : (i: number) => stress(i, (b) => `trace:ext-b${b}/`);
  await seed(db, p, n, shape);
  const keys: Record<string, string> = { last: `trace:ext-b${Math.floor(last / PER_SAVE)}/k${last}` };
  let added = "// nothing to match";
  const changed = [`src/mod${last}/a.ts`];
  if (kind === "stress") {
    // A location-free don't record review must find through an added line, and a broad constraint session start shows
    const free = [...Array(n).keys()].reverse().find((i) => i % 100 >= 16 && i % 100 < 26) ?? 0;
    const broad = [...Array(n).keys()].reverse().find((i) => i % 100 >= 6 && i % 100 < 16) ?? 0;
    const dead = [...Array(n).keys()].reverse().find((i) => i % 100 >= 26 && i % 100 < 31) ?? 0;
    keys.free = `trace:ext-b${Math.floor(free / PER_SAVE)}/k${free}`;
    keys.dead = `trace:ext-b${Math.floor(dead / PER_SAVE)}/k${dead}`;
    keys.deadIndex = String(dead);
    keys.broad = `trace:ext-b${Math.floor(broad / PER_SAVE)}/k${broad}`;
    // Only the last record's file changes: review shows five records in id order, and the 500 sharing hot.ts would fill them
    added = `const c = vendor${free}client;`;
    // A history of other sessions and their deliveries, as a project used for months has
    db.owner.exec("begin");
    const now = Date.now();
    for (let s = 0; s < 2000; s++) session(db, p, `h${s}`);
    for (let d = 0; d < 50_000; d++)
      insert(db, "delivery", {
        session_id: `h${d % 2000}`,
        event: d % 3 ? "pre_read" : "prompt",
        outcome: "emitted",
        eligible: 1,
        omitted: 0,
        chars: 200,
        at: new Date(now - (d % 1440) * 60_000).toISOString(),
      });
    db.owner.exec("commit");
  }
  return { name, units: n, keys, db, repo: checkout(changed, added), projectId: p };
}

type Case = {
  name: string;
  event: string;
  input: Record<string, unknown>;
  /** Keys every reply must name; empty means the reply must be empty */
  expect: (f: Fixture) => string[];
  /** Only for one shape */
  only?: "stress";
  /** Several calls in one session (a read budget being spent), timed per call */
  calls?: number;
  /** The shell command, when the case runs one of its own */
  command?: (f: Fixture) => string;
  /** The first call of each session must be stopped (denied), not only name the record */
  stops?: true;
};

const reviewed = (f: Fixture) => [f.keys.last ?? "", ...(f.keys.free ? [f.keys.free] : [])];

const CASES: Case[] = [
  {
    name: "prompt, naming a symbol and a path",
    event: "UserPromptSubmit",
    input: {},
    expect: (f) => [f.keys.last ?? ""],
  },
  {
    name: "prompt, naming nothing",
    event: "UserPromptSubmit",
    input: { prompt: "今日の天気は？ What should we work on next?" },
    expect: () => [],
  },
  {
    name: "prompt, 4 KB naming nothing",
    event: "UserPromptSubmit",
    input: { prompt: "Please look at the overall design and tell me what you think. ".repeat(66) },
    expect: () => [],
  },
  {
    name: "read an anchored file",
    event: "PreToolUse",
    input: { tool_name: "Read" },
    expect: (f) => [f.keys.last ?? ""],
  },
  {
    name: "edit an anchored file",
    event: "PreToolUse",
    input: { tool_name: "Edit" },
    expect: (f) => [f.keys.last ?? ""],
  },
  {
    name: "shell command naming an anchored file",
    event: "PreToolUse",
    input: { tool_name: "Bash" },
    expect: (f) => [f.keys.last ?? ""],
  },
  {
    name: "shell command running a dead end's command (stopped)",
    event: "PreToolUse",
    input: { tool_name: "Bash" },
    command: (f) => `cd app && npm run tool${f.keys.deadIndex} --flag${f.keys.deadIndex} --verbose`,
    expect: (f) => [f.keys.dead ?? ""],
    stops: true,
    only: "stress",
  },
  {
    name: "shell command no record is about",
    event: "PreToolUse",
    input: { tool_name: "Bash" },
    command: () => "npm test -- --watch=false 2>&1 | tail -20",
    expect: () => [],
  },
  {
    name: "shell script of 500 npm lines no record is about",
    event: "PreToolUse",
    input: { tool_name: "Bash" },
    command: () => Array.from({ length: 500 }, (_, k) => `npm run task${k} --workspace app`).join("\n"),
    expect: () => [],
    only: "stress",
  },
  {
    name: "read a file 500 records share",
    event: "PreToolUse",
    input: { tool_name: "Read", tool_input: { file_path: "src/shared/hot.ts" } },
    expect: () => ["trace:ext-b"],
    only: "stress",
  },
  {
    name: "read 10 files in one session",
    event: "PreToolUse",
    input: { tool_name: "Read" },
    expect: (f) => [f.keys.last ?? ""],
    calls: 10,
    only: "stress",
  },
  {
    name: "review, typed slash command",
    event: "UserPromptExpansion",
    input: { expansion_type: "slash_command", command_name: "review", command_args: "" },
    expect: reviewed,
  },
  {
    name: "review, Skill tool",
    event: "PreToolUse",
    input: { tool_name: "Skill", tool_input: { skill: "review" } },
    expect: reviewed,
  },
  {
    name: "session start",
    event: "SessionStart",
    input: { source: "startup" },
    expect: (f) => (f.keys.broad ? [f.keys.broad] : []),
  },
  {
    name: "subagent start",
    event: "SubagentStart",
    input: { agent_id: "a1", agent_type: "Explore" },
    // A subagent starts with the search line only, never the broad constraints
    expect: () => ["search Sphica's past records"],
  },
];

/** The input for one call: the case's own fields, filled with the fixture's last record where a path or prompt is needed */
function inputOf(c: Case, f: Fixture, sessionId: string, call: number): Record<string, unknown> {
  const last = f.units - 1;
  const file = c.calls ? `src/mod${last - call}/a.ts` : `src/mod${last}/a.ts`;
  const tool = c.input.tool_name;
  const toolInput =
    (c.input.tool_input as Record<string, unknown> | undefined) ??
    (tool === "Bash"
      ? { command: c.command ? c.command(f) : `cat ${file} | head -20` }
      : tool === "Read" || tool === "Edit"
        ? { file_path: path.join(f.repo, file), old_string: "a", new_string: "b" }
        : undefined);
  const resolved =
    toolInput && typeof toolInput.file_path === "string" && !path.isAbsolute(toolInput.file_path)
      ? { ...toolInput, file_path: path.join(f.repo, toolInput.file_path) }
      : toolInput;
  return {
    hook_event_name: c.event,
    session_id: sessionId,
    cwd: f.repo,
    transcript_path: path.join(home, `${sessionId}.jsonl`),
    prompt: `fnAlpha${last} と src/mod${last}/b.ts を直したい`,
    ...c.input,
    ...(resolved ? { tool_input: resolved } : {}),
  };
}

/** The child's environment: nothing of the owner's Sphica, Codex, or Claude Code session, and a home and database of its own */
function env(f: Fixture, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env))
    if (!/^(SPHICA_|CODEX_|CLAUDE_)/.test(k) && k !== "HOME" && k !== "USERPROFILE") out[k] = v;
  return {
    ...out,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    SPHICA_HOME: path.join(home, ".sphica"),
    SPHICA_DB: f.db.file,
    ...extra,
  };
}

type Call = { ms: number; problem: string | null };

/** One hook call in a fresh process, killed at its time limit */
function call(
  input: Record<string, unknown>,
  f: Fixture,
  limitMs: number,
  extra: NodeJS.ProcessEnv = {},
): Promise<Call & { text: string; stopped: boolean }> {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(process.execPath, [HOOK], {
      cwd: f.repo,
      env: env(f, extra),
      stdio: ["pipe", "pipe", "ignore"],
    });
    let out = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, limitMs);
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.on("close", () => {
      clearTimeout(timer);
      const ms = performance.now() - start;
      if (killed) return resolve({ ms, problem: "timeout", text: "", stopped: false });
      if (!out) return resolve({ ms, problem: null, text: "", stopped: false });
      try {
        // A stopped call carries its records as the reason, not as context
        const o = JSON.parse(out)?.hookSpecificOutput;
        const text = String(o?.additionalContext ?? o?.permissionDecisionReason ?? "");
        resolve({ ms, problem: null, text, stopped: o?.permissionDecision === "deny" });
      } catch {
        resolve({ ms, problem: "invalid output", text: "", stopped: false });
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

/** What is wrong with a reply, or null */
function judge(text: string, expected: string[]): string | null {
  if (text.includes("Sphica unavailable")) return "unavailable";
  if (!expected.length) return null;
  const missing = expected.filter((k) => !text.includes(k));
  return missing.length ? `missing ${missing.join(", ")}` : null;
}

type Row = { fixture: string; case: string; median: number; max: number; problems: string[] };

async function measure(f: Fixture, timeouts: Record<string, number>): Promise<Row[]> {
  const rows: Row[] = [];
  for (const c of CASES) {
    if (c.only && !f.name.startsWith(c.only)) continue;
    const limit = timeouts[c.event] ?? 5000;
    const times: number[] = [];
    const problems: string[] = [];
    for (let r = 0; r < RUNS; r++) {
      const sessionId = `${f.name}-${c.name}-${r}`.replace(/[^\w-]/g, "_");
      for (let k = 0; k < (c.calls ?? 1); k++) {
        const got = await call(inputOf(c, f, sessionId, k), f, limit);
        times.push(got.ms);
        // Only the first read of a session has to name its record: later ones may be spent by the budget
        const problem = got.problem ?? judge(got.text, k === 0 ? c.expect(f) : []);
        if (problem) problems.push(problem);
        if (c.stops && k === 0 && !got.stopped) problems.push("not stopped");
        if (!c.expect(f).length && !c.calls && got.text && c.event === "UserPromptSubmit")
          problems.push("a prompt naming nothing delivered");
        if (!c.expect(f).length && c.command && (got.text || got.stopped))
          problems.push("a command no record is about delivered");
      }
    }
    times.sort((a, b) => a - b);
    rows.push({
      fixture: f.name,
      case: c.name,
      median: Math.round(times[Math.floor(times.length / 2)] ?? 0),
      max: Math.round(times.at(-1) ?? 0),
      problems: [...new Set(problems)],
    });
  }
  return rows;
}

type Drain = { queued: number; ms: number; sent: number; left: number; rows: number; listings: number };

/** Capture's send of a queue of k messages left by an outage, in this process with its own SPHICA_HOME */
async function drain(k: number): Promise<Drain> {
  const db = tempDb();
  project(db, KEY, "o/r");
  const dir = spoolDir();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const t = Date.now();
  for (let i = 0; i < k; i++) {
    const body = `message ${i} `.repeat(40);
    fs.writeFileSync(
      path.join(dir, `${t}-1-${String(i).padStart(8, "0")}.json`),
      JSON.stringify({
        v: 2,
        kind: "message",
        host: "claude-code",
        session: `s${i % 50}`,
        project: KEY,
        branch: null,
        at: "2026-09-13T00:00:00.000Z",
        turn: `t${i}`,
        id: `t${i}:owner:${i.toString(16).padStart(16, "0")}`,
        speaker: i % 2 ? "assistant" : "owner",
        body,
        truncated: false,
        redacted: false,
        originalBytes: Buffer.byteLength(body),
      }),
    );
  }
  const readdir = fs.readdirSync;
  let listings = 0;
  fs.readdirSync = ((...a: Parameters<typeof readdir>) => {
    if (String(a[0]) === dir) listings++;
    return readdir(...a);
  }) as typeof readdir;
  try {
    const start = performance.now();
    const r = await flush(db.file);
    const ms = Math.round(performance.now() - start);
    const left = readdir(dir).filter((n) => String(n).endsWith(".json")).length;
    const rows = Number(
      db.owner.prepare("select count(*) as n from source where kind = 'session_message'").get()?.n ?? 0,
    );
    return { queued: k, ms, sent: r.sent, left, rows, listings };
  } finally {
    fs.readdirSync = readdir;
    await db.done();
  }
}

/** The 90-day log the delivery view reads: records, sessions, delivery rows with their records, and assistant replies of a few KB, besides
 * the replies that name a record delivered just before */
const VIEW_LOG = { records: 2000, sessions: 500, deliveries: 20_000, replies: 5000, popular: 50 } as const;

/**
 * overview's delivery view over VIEW_LOG through the bundled read server, a fresh process per run, timing the tool call. The reply must
 * frame the 90-day page within READ_BUDGET, rank records, and find the replies that name popular keys. Also returns each query's plan.
 */
async function deliveryView(): Promise<{ row: Row; plans: string[] }> {
  const db = tempDb();
  const repo = checkout(["README.md"], "");
  try {
    const p = project(db, KEY, "o/r");
    manyAdopted(db, p, VIEW_LOG.records, (i) => ({
      key: `trace:ext-v/k${i}`,
      kind: "constraint",
      stance: "do",
    }));
    const units = db.owner.prepare("select id, key from unit where project_id = ? order by id").all(p) as {
      id: number;
      key: string;
    }[];
    const key = (i: number) => units[i % units.length] ?? { id: 0, key: "" };
    // Spread so a row's records do not follow its event, outcome, or session
    const spread = (n: number, m: number) => Math.floor((((n * 2654435761) % 2 ** 32) / 2 ** 32) * m);
    const span = 90 * 24 * 60 * 60 * 1000 - 60 * 60 * 1000;
    const end = Date.now();
    const o = db.owner;
    const delivery = o.prepare(
      "insert into delivery (session_id, agent_id, event, outcome, reason, path, eligible, omitted, chars, at) values (?, ?, ?, ?, ?, ?, ?, ?, 0, ?) returning id",
    );
    const unit = o.prepare("insert into delivery_unit (delivery_id, unit_id) values (?, ?)");
    const filler = "Checked the module and ran the tests; nothing else changed here. ".repeat(48);
    o.exec("begin");
    for (let s = 0; s < VIEW_LOG.sessions; s++) session(db, p, `v${s}`);
    const mentions: { session: string; at: string; key: string }[] = [];
    const events = ["pre_read", "pre_read", "pre_edit", "prompt", "session_start"];
    for (let d = 0; d < VIEW_LOG.deliveries; d++) {
      const event = events[d % events.length] ?? "pre_read";
      const emitted = d % 5 !== 3;
      const id = Number(
        delivery.get(
          `v${d % VIEW_LOG.sessions}`,
          d % 7 === 0 ? `agent-${d % 13}` : null,
          event,
          emitted ? "emitted" : "nothing",
          event === "session_start" ? (d % 7 === 0 ? "subagent" : "startup") : null,
          event === "pre_read" || event === "pre_edit" ? `src/mod${d % 300}/a.ts` : null,
          d % 3,
          d % 3,
          new Date(end - (d * span) / VIEW_LOG.deliveries).toISOString(),
        )?.id,
      );
      if (emitted && d % 4 !== 0) {
        // Every 40th row's popular record is named a minute later in the same session
        if (d % 40 === 1)
          mentions.push({
            session: `v${d % VIEW_LOG.sessions}`,
            at: new Date(end - (d * span) / VIEW_LOG.deliveries + 60_000).toISOString(),
            key: key(spread(d, VIEW_LOG.popular)).key,
          });
        unit.run(id, key(spread(d, VIEW_LOG.popular)).id);
        unit.run(id, key(VIEW_LOG.popular + spread(d + 1, VIEW_LOG.records - VIEW_LOG.popular)).id);
      }
    }
    const replies = [
      ...Array.from({ length: VIEW_LOG.replies }, (_, r) => ({
        session: `v${r % VIEW_LOG.sessions}`,
        at: new Date(end - (r * span) / VIEW_LOG.replies).toISOString(),
        text: filler,
      })),
      ...mentions.map((m) => ({ session: m.session, at: m.at, text: `${filler} That follows ${m.key}.` })),
    ];
    for (const [r, m] of replies.entries())
      insert(db, "source", {
        project_id: p,
        kind: "session_message",
        artifact: `session:${m.session}`,
        external_id: `t${r}:assistant:${r}`,
        revision: 1,
        session_id: m.session,
        author_kind: "assistant",
        created_at: m.at,
        available_at: m.at,
        captured_at: m.at,
        text: m.text,
        original_bytes: Buffer.byteLength(m.text),
        content_hash: hash(r % 256),
        indexed: 0,
      });
    o.exec("commit");
    const times: number[] = [];
    const problems: string[] = [];
    for (let r = 0; r < RUNS; r++) {
      const client = new Client({ name: "scale", version: "0" });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [MCP],
          env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SPHICA_DB: db.file },
          stderr: "ignore",
        }),
      );
      try {
        const start = performance.now();
        const got = await client.callTool({
          name: "overview",
          arguments: { view: "delivery", days: 90, cwd: repo },
        });
        times.push(performance.now() - start);
        const text = (got.content as { text: string }[])[0]?.text ?? "";
        if (got.isError) problems.push(`error: ${text.slice(0, 120)}`);
        if (bytes(text) > READ_BUDGET) problems.push(`${bytes(text)} bytes`);
        if (!text.includes("# Delivery log of the last 90 days")) problems.push("no heading");
        const first = /## Records delivered most\n- trace:ext-v\/k(\d+) \(u/.exec(text)?.[1];
        if (first === undefined || Number(first) >= VIEW_LOG.popular)
          problems.push("a popular record not ranked first");
        if (!/named later in [1-9]\d* of those sessions/.test(text))
          problems.push("no reply named a popular key");
      } finally {
        await client.close();
      }
    }
    times.sort((a, b) => a - b);
    // The log is one fixture, so the bar applies to it as it is
    if ((times.at(-1) ?? 0) > BAR_MS) problems.push(`over the ${BAR_MS} ms bar`);
    const seen = await statements(() => deliveryOverview(db.reader, p, 90));
    const plans = [...new Set(seen)]
      .filter((q) => /from "(delivery|delivery_unit|source)"/.test(q))
      .map((q) => `${q.slice(0, 160)}\n    ${plan(db, q)}`);
    return {
      row: {
        fixture: `delivery log ${VIEW_LOG.deliveries} rows, ${VIEW_LOG.replies} replies, 90 days`,
        case: "overview delivery",
        median: Math.round(times[Math.floor(times.length / 2)] ?? 0),
        max: Math.round(times.at(-1) ?? 0),
        problems: [...new Set(problems)],
      },
      plans,
    };
  } finally {
    await db.done();
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

/** One file named by many decisions, each with rejected options, and by many more anchors since retired, which the path's index leaves out */
const WHY_FILE = { path: "src/hot.ts", records: 500, retired: 5000 } as const;

/** overview's view why of that file: its first page, and the page its cursor leads to, each from a fresh server */
async function whyView(): Promise<Row[]> {
  const db = tempDb();
  const repo = checkout(["README.md"], "");
  try {
    const p = project(db, KEY);
    manyAdopted(db, p, WHY_FILE.records + WHY_FILE.retired, (i) => ({
      key: `why/${i}`,
      kind: "decision",
      stance: "do",
      anchor: { path: WHY_FILE.path },
      option: LONG(i, 0),
    }));
    db.owner
      .prepare(
        "update unit_anchor set retired_at = ? where unit_id in (select id from unit order by id limit ?)",
      )
      .run(new Date(Date.now() + 1000).toISOString(), WHY_FILE.retired);
    const pages = { first: [] as number[], next: [] as number[] };
    const problems = { first: new Set<string>(), next: new Set<string>() };
    for (let r = 0; r < RUNS; r++) {
      let after: string | undefined;
      const seen = new Set<string>();
      for (const page of ["first", "next"] as const) {
        const client = new Client({ name: "scale", version: "0" });
        await client.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [MCP],
            env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SPHICA_DB: db.file },
            stderr: "ignore",
          }),
        );
        try {
          const start = performance.now();
          const got = await client.callTool({
            name: "overview",
            arguments: { view: "why", path: WHY_FILE.path, cwd: repo, ...(after ? { after } : {}) },
          });
          pages[page].push(performance.now() - start);
          const text = (got.content as { text: string }[])[0]?.text ?? "";
          if (got.isError) problems[page].add(`error: ${text.slice(0, 120)}`);
          if (bytes(text) > READ_BUDGET) problems[page].add(`${bytes(text)} bytes`);
          if (!text.includes("## Decisions and constraints in effect\n### "))
            problems[page].add("no records");
          // The next page must be another one, or its time is only the first page's again
          for (const [, id = ""] of text.matchAll(/^### \S+ \((u\d+)\)/gm)) {
            if (seen.has(id)) problems[page].add("a record shown twice");
            seen.add(id);
          }
          after = /and after "(w1\.[^"]+)"/.exec(text)?.[1];
          if (!after) problems[page].add("no cursor to go on with");
        } finally {
          await client.close();
        }
      }
    }
    return (["first", "next"] as const).map((page) => {
      const times = pages[page].toSorted((a, b) => a - b);
      if ((times.at(-1) ?? 0) > BAR_MS) problems[page].add(`over the ${BAR_MS} ms bar`);
      return {
        fixture: `${WHY_FILE.records} decisions on one file, ${WHY_FILE.retired} moved away`,
        case: `overview why, ${page} page`,
        median: Math.round(times[Math.floor(times.length / 2)] ?? 0),
        max: Math.round(times.at(-1) ?? 0),
        problems: [...problems[page]],
      };
    });
  } finally {
    await db.done();
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

/** A branch that changed many files, in a project with many records, few of them tied to one of those files */
const CHANGE = { files: 3000, records: 10_000, tied: 500 } as const;

/** overview's view change of that branch: its first page, from a fresh server */
async function changeView(): Promise<Row> {
  const db = tempDb();
  const files = Array.from({ length: CHANGE.files }, (_, i) => `src/new/${i}.ts`);
  const repo = checkout(files, "x\n");
  const problems = new Set<string>();
  const times: number[] = [];
  try {
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
        stdio: "ignore",
      });
    git("add", "-A");
    git("commit", "-q", "-m", "work");
    const p = project(db, KEY);
    manyAdopted(db, p, CHANGE.records, (i) => ({
      key: `change/${i}`,
      kind: "decision",
      stance: "do",
      anchor: { path: i < CHANGE.tied ? `src/new/${i}.ts` : `src/old/${i}.ts` },
    }));
    for (let r = 0; r < RUNS; r++) {
      const client = new Client({ name: "scale", version: "0" });
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [MCP],
          env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SPHICA_DB: db.file },
          stderr: "ignore",
        }),
      );
      try {
        const start = performance.now();
        const got = await client.callTool({ name: "overview", arguments: { view: "change", cwd: repo } });
        times.push(performance.now() - start);
        const text = (got.content as { text: string }[])[0]?.text ?? "";
        if (got.isError) problems.add(`error: ${text.slice(0, 120)}`);
        if (bytes(text) > READ_BUDGET) problems.add(`${bytes(text)} bytes`);
        if (!text.includes(`made for a changed file (${CHANGE.tied})\n### `)) problems.add("no records");
      } finally {
        await client.close();
      }
    }
    times.sort((a, b) => a - b);
    if ((times.at(-1) ?? 0) > BAR_MS) problems.add(`over the ${BAR_MS} ms bar`);
    return {
      fixture: `${CHANGE.files} files changed, ${CHANGE.records} records`,
      case: "overview change, first page",
      median: Math.round(times[Math.floor(times.length / 2)] ?? 0),
      max: Math.round(times.at(-1) ?? 0),
      problems: [...problems],
    };
  } finally {
    await db.done();
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

const { values } = parseArgs({
  options: {
    sizes: { type: "string", default: "359,1000,3000,10000,30000" },
    "no-stress": { type: "boolean", default: false },
    "no-drain": { type: "boolean", default: false },
    "no-delivery-view": { type: "boolean", default: false },
    "no-why-view": { type: "boolean", default: false },
    "no-change-view": { type: "boolean", default: false },
  },
});
const sizes = values.sizes.split(",").map(Number);

execFileSync(process.execPath, [path.join(ROOT, "scripts", "bundle.mjs")], { cwd: ROOT, stdio: "ignore" });
const commit = execFileSync("git", ["-C", ROOT, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["-C", ROOT, "status", "--porcelain", "--", "server/src"], {
  encoding: "utf8",
}).trim();
console.log(
  `Commit ${commit}${dirty ? " with uncommitted server/src changes" : ""}, node ${process.version}, ${os.type()} ${os.release()} ${os.arch()}, ${os.cpus()[0]?.model ?? "unknown CPU"} x${os.cpus().length}`,
);
console.log(
  `Bundled ${path.relative(ROOT, HOOK)} in a fresh process per call, ${RUNS} runs per case, bar ${BAR_MS} ms at 10,000 records`,
);

const timeouts = limits();
const rows: Row[] = [];
const fixtures: [string, number, "uniform" | "stress"][] = [
  ...sizes.map((n): [string, number, "uniform"] => [`uniform ${n}`, n, "uniform"]),
  ...(values["no-stress"] ? [] : [["stress 10000", 10_000, "stress"] as [string, number, "stress"]]),
];
for (const [name, n, kind] of fixtures) {
  const f = await build(name, n, kind);
  try {
    rows.push(...(await measure(f, timeouts)));
  } finally {
    await f.db.done();
    fs.rmSync(f.repo, { recursive: true, force: true });
  }
}

let plans: string[] = [];
if (!values["no-delivery-view"]) {
  const v = await deliveryView();
  rows.push(v.row);
  plans = v.plans;
}

if (!values["no-why-view"]) rows.push(...(await whyView()));
if (!values["no-change-view"]) rows.push(await changeView());

console.log("\n| fixture | case | median ms | max ms | problems |\n|---|---|---|---|---|");
for (const r of rows)
  console.log(`| ${r.fixture} | ${r.case} | ${r.median} | ${r.max} | ${r.problems.join("; ") || "none"} |`);

if (plans.length)
  console.log(`\nQuery plans of the delivery view:\n${plans.map((q) => `- ${q}`).join("\n")}`);

let failed = rows.some((r) => r.problems.length);
if (!values["no-drain"]) {
  console.log("\n| queued | ms | sent | left | rows | queue listings |\n|---|---|---|---|---|---|");
  for (const k of [1000, 10_000, 50_000]) {
    const d = await drain(k);
    console.log(`| ${d.queued} | ${d.ms} | ${d.sent} | ${d.left} | ${d.rows} | ${d.listings} |`);
    if (d.sent !== k || d.left !== 0 || d.rows !== k) failed = true;
  }
}
fs.rmSync(base, { recursive: true, force: true });
process.exitCode = failed ? 1 : 0;
