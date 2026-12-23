// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// A log of what each hook run was doing and for how long, so a run the host cut off can be told from its last line. A killed process
// writes nothing at its end, so each step is written when it begins. It holds only fixed names and times: no session, path, or words.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sphicaHome } from "./sqlite.ts";

const HOOKS = ["capture", "deliver"] as const;
const HOSTS = ["claude-code", "codex"] as const;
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

/** One hook call: the time its git reads share, and where it notes what it is doing */
export type HookRun = {
  /** When (ms since the epoch) every git read of this call must have ended */
  readonly until: number;
  step(step: Step): void;
  /** A step that gave nothing, and why; the call goes on without it */
  miss(step: Step, why: Why): void;
  end(): void;
};

/** A run that is not logged */
export const quietRun = (budgetMs: number, started = Date.now()): HookRun => ({
  until: started + budgetMs,
  step() {},
  miss() {},
  end() {},
});

/** What is left of a run's time for one git read of at most max ms; 0 when none is */
export const leftOf = (run: Pick<HookRun, "until">, max: number): number =>
  Math.max(0, Math.min(max, Math.floor(run.until - Date.now())));

const logFile = (): string => path.join(sphicaHome(), "hooks.log");
/** At this size the log becomes hooks.log.1, replacing the one before, so the two never hold more than about twice this */
const MAX_LOG = 1024 * 1024;

/** A logged run, counted from when its process started. It never throws: a log that cannot be written costs only itself */
export function startRun(
  hook: (typeof HOOKS)[number],
  host: (typeof HOSTS)[number],
  event: string | undefined,
  budgetMs: number,
  started: number = performance.timeOrigin,
): HookRun {
  const id = randomBytes(6).toString("hex");
  const write = (line: Record<string, unknown>) => {
    try {
      fs.appendFileSync(
        logFile(),
        `${JSON.stringify({ id, ms: Math.max(0, Math.round(Date.now() - started)), ...line })}\n`,
        { mode: 0o600 },
      );
    } catch {
      // No Sphica directory yet, or a full disk
    }
  };
  try {
    if ((fs.statSync(logFile(), { throwIfNoEntry: false })?.size ?? 0) > MAX_LOG)
      fs.renameSync(logFile(), `${logFile()}.1`);
  } catch {
    // Another hook is moving it, or has it open on Windows: a later run moves it
  }
  write({
    at: new Date(started).toISOString(),
    hook,
    host,
    event: EVENTS.find((e) => e === event) ?? "other",
    step: "start",
  });
  return {
    until: started + budgetMs,
    step: (step) => write({ step }),
    miss: (step, why) => write({ miss: step, why }),
    end: () => write({ end: true }),
  };
}

/** A run with no end this long after its start was cut off: no host lets one of these hooks run longer than 30 seconds */
const OVER_MS = 60_000;
const DAYS = 7;

export type HookReport = {
  runs: number;
  /** Runs cut off and steps that gave nothing, counted by `<hook> <host> <event>, <step>` (and why) */
  cut: Record<string, number>;
  missed: Record<string, number>;
  slowest: { what: string; ms: number } | null;
};

/** What the log shows of the last 7 days. Lines of another shape are passed over: the file can be edited, and a write can be torn */
export function hookReport(now: number = Date.now()): HookReport {
  type Run = { what: string; at: number; step: Step; missed: string[]; ended: number | null };
  const runs = new Map<string, Run>();
  const one = <T extends string>(names: readonly T[], v: unknown) => names.find((n) => n === v);
  for (const file of [`${logFile()}.1`, logFile()]) {
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      // Not written yet
    }
    for (const line of text.split("\n")) {
      let x: Record<string, unknown> | null;
      try {
        x = JSON.parse(line) as Record<string, unknown> | null;
      } catch {
        continue;
      }
      if (typeof x?.id !== "string") continue;
      const step = one(STEPS, x.step);
      const run = runs.get(x.id);
      if (!run) {
        const hook = one(HOOKS, x.hook);
        const host = one(HOSTS, x.host);
        const event = one(EVENTS, x.event);
        const at = typeof x.at === "string" ? Date.parse(x.at) : Number.NaN;
        if (hook && host && event && step && now - at < DAYS * 86_400_000)
          runs.set(x.id, { what: `${hook} ${host} ${event}`, at, step, missed: [], ended: null });
        continue;
      }
      if (step) run.step = step;
      const miss = one(STEPS, x.miss);
      const why = one(WHYS, x.why);
      if (miss && why) run.missed.push(`${run.what}, ${miss} (${why})`);
      if (x.end === true && typeof x.ms === "number") run.ended = x.ms;
    }
  }
  const report: HookReport = { runs: runs.size, cut: {}, missed: {}, slowest: null };
  const add = (to: Record<string, number>, k: string) => {
    to[k] = (to[k] ?? 0) + 1;
  };
  for (const r of runs.values()) {
    for (const m of r.missed) add(report.missed, m);
    if (r.ended === null) {
      if (now - r.at > OVER_MS) add(report.cut, `${r.what}, ${r.step}`);
    } else if (r.ended > (report.slowest?.ms ?? -1)) report.slowest = { what: r.what, ms: r.ended };
  }
  return report;
}
