// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// A log of what each hook run was doing and for how long, so a run the host cut off can be told from its last line. A killed process
// writes nothing at its end, so each step is written when it begins. It holds only fixed names and times: no session, path, or words.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type Host, HOSTS } from "./knowledge.ts";
import { sphicaHome } from "./sqlite.ts";

const HOOKS = ["capture", "deliver"] as const;
const EVENTS = [
  "SessionStart",
  "SubagentStart",
  "UserPromptSubmit",
  "UserPromptExpansion",
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "Interrupt",
  "other",
] as const;
/** project: git finds the repository. queue: the words are queued. worktree: git status. changes: the commits of the turn */
const STEPS = ["start", "project", "queue", "worktree", "changes", "database", "records"] as const;
const WHYS = ["timeout", "refused", "too_large", "failed"] as const;
type Step = (typeof STEPS)[number];
type Why = (typeof WHYS)[number];

/** How long, from a call's start, git may take: to find the project, and to read the work tree */
export type GitTime = { project: number; tree: number };

/** One hook call: until when its git reads may run, and where it notes what it is doing */
export type HookRun = {
  /** When (ms since the epoch) finding the project, and reading the work tree, must have ended */
  readonly until: { readonly project: number; readonly tree: number };
  step(step: Step): void;
  /** A step that gave nothing, and why; the call goes on without it */
  miss(step: Step, why: Why): void;
  end(): void;
};

const untilOf = (time: GitTime, started: number) => ({
  project: started + time.project,
  tree: started + time.tree,
});

/** A run that is not logged */
export const quietRun = (time: GitTime): HookRun => ({
  until: untilOf(time, Date.now()),
  step() {},
  miss() {},
  end() {},
});

/** What is left until a time for one git read of at most max ms; 0 when nothing is, which git.ts takes as a read out of time */
export const leftOf = (until: number, max: number): number =>
  Math.max(0, Math.min(max, Math.floor(until - Date.now())));

/** One file a day, named by its UTC date, so no hook ever moves a file another one writes to */
const logDir = (): string => path.join(sphicaHome(), "hook-log");
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.log$/;
/** A day's log takes no new run past this size (over ten thousand calls); runs already in it still finish theirs */
const MAX_DAY = 5 * 1024 * 1024;
const DAYS = 7;
const DAY_MS = 86_400_000;

/** Deletes the days no report reads any more */
function sweep(dir: string, now: number): void {
  for (const name of fs.readdirSync(dir)) {
    const day = DAY_FILE.exec(name)?.[1];
    if (!day || now - Date.parse(day) <= (DAYS + 1) * DAY_MS) continue;
    try {
      fs.rmSync(path.join(dir, name), { force: true });
    } catch {
      // Open elsewhere on Windows, or not a file: it stays, and today's log goes on
    }
  }
}

/** A logged run, counted from when its process started. It never throws: a log that cannot be written costs only itself */
export function startRun(
  hook: (typeof HOOKS)[number],
  host: Host,
  event: string | undefined,
  time: GitTime,
  started: number = performance.timeOrigin,
): HookRun {
  const id = randomBytes(6).toString("hex");
  const at = new Date(started).toISOString();
  const file = path.join(logDir(), `${at.slice(0, 10)}.log`);
  let open = false;
  try {
    // Without Sphica's own directory there is no log either
    if (fs.existsSync(sphicaHome())) {
      const size = fs.statSync(file, { throwIfNoEntry: false })?.size;
      if (size === undefined) {
        fs.mkdirSync(logDir(), { recursive: true, mode: 0o700 });
        sweep(logDir(), started);
      }
      open = (size ?? 0) <= MAX_DAY;
    }
  } catch {
    // Not a directory, or not readable: this run goes unlogged
  }
  const write = (line: Record<string, unknown>) => {
    if (!open) return;
    try {
      const ms = Math.max(0, Math.round(Date.now() - started));
      fs.appendFileSync(file, `${JSON.stringify({ id, ms, ...line })}\n`, { mode: 0o600 });
    } catch {
      // A full disk, or a log someone made read-only
    }
  };
  write({ at, hook, host, event: EVENTS.find((e) => e === event) ?? "other", step: "start" });
  return {
    until: untilOf(time, started),
    step: (step) => write({ step }),
    miss: (step, why) => write({ miss: step, why }),
    end: () => write({ end: true }),
  };
}

/** A run with no end this long after its start was cut off: what it waits for is over well before, whatever limit the host sets */
const OVER_MS = 60_000;

export type HookReport = {
  runs: number;
  /** Runs cut off and steps that gave nothing, counted by `<hook> <host> <event>, <step>` (and why) */
  cut: Record<string, number>;
  missed: Record<string, number>;
  /** The finished run that took longest, and the step it spent most of that on */
  slowest: { what: string; ms: number; step: Step; stepMs: number } | null;
};

type Logged = {
  what: string;
  at: number;
  /** The step it is on, and when that began */
  step: Step;
  since: number;
  longest: { step: Step; ms: number };
  missed: string[];
  ended: number | null;
};

/** The runs in one day's log. Lines of another shape are passed over: the file can be edited, and a write can be torn */
function runsOf(text: string): Logged[] {
  const runs = new Map<string, Logged>();
  const one = <T extends string>(names: readonly T[], v: unknown) => names.find((n) => n === v);
  for (const line of text.split("\n")) {
    let x: Record<string, unknown> | null;
    try {
      x = JSON.parse(line) as Record<string, unknown> | null;
    } catch {
      continue;
    }
    if (typeof x?.id !== "string" || typeof x.ms !== "number") continue;
    const step = one(STEPS, x.step);
    const run = runs.get(x.id);
    if (!run) {
      const hook = one(HOOKS, x.hook);
      const host = one(HOSTS, x.host);
      const event = one(EVENTS, x.event);
      const at = typeof x.at === "string" ? Date.parse(x.at) : Number.NaN;
      if (hook && host && event && step && !Number.isNaN(at))
        runs.set(x.id, {
          what: `${hook} ${host} ${event}`,
          at,
          step,
          since: 0,
          longest: { step, ms: 0 },
          missed: [],
          ended: null,
        });
      continue;
    }
    if (step || x.end === true) {
      if (x.ms - run.since > run.longest.ms) run.longest = { step: run.step, ms: x.ms - run.since };
      run.since = x.ms;
      if (step) run.step = step;
      else run.ended = x.ms;
    }
    const miss = one(STEPS, x.miss);
    const why = one(WHYS, x.why);
    if (miss && why) run.missed.push(`${run.what}, ${miss} (${why})`);
  }
  return [...runs.values()];
}

/** What the log shows of the last 7 days */
export function hookReport(now: number = Date.now()): HookReport {
  const report: HookReport = { runs: 0, cut: {}, missed: {}, slowest: null };
  const add = (to: Record<string, number>, k: string) => {
    to[k] = (to[k] ?? 0) + 1;
  };
  let names: string[] = [];
  try {
    names = fs.readdirSync(logDir()).filter((n) => DAY_FILE.test(n));
  } catch {
    // Nothing logged yet
  }
  for (const name of names) {
    let text = "";
    try {
      text = fs.readFileSync(path.join(logDir(), name), "utf8");
    } catch {
      // Swept by a hook a moment ago
    }
    for (const r of runsOf(text)) {
      if (now - r.at >= DAYS * DAY_MS) continue;
      report.runs++;
      for (const m of r.missed) add(report.missed, m);
      if (r.ended === null) {
        if (now - r.at > OVER_MS) add(report.cut, `${r.what}, ${r.step}`);
      } else if (r.ended > (report.slowest?.ms ?? -1))
        report.slowest = { what: r.what, ms: r.ended, step: r.longest.step, stepMs: r.longest.ms };
    }
  }
  return report;
}
