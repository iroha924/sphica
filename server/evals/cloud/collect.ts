// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Collects the Claude and Codex runs of one build from their run directories into one table: per run the hidden tests, what was delivered,
// and the failure signals in its events.
// Run: node evals/cloud/collect.ts --build <dir> [--codex <dir>] [--claude <dir>] [--local-plan <json>] [--skip-hidden-tests]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { readPlan, readTasks } from "./build-plan.ts";
import { codexLock, evalCache } from "./codex-home.ts";
import { codexHarness, currentFence, shieldNow } from "./codex-run.ts";
import { liveScratch, NO_PARTS, PARTS, type Parts, runHiddenTest } from "./hidden-test.ts";
import {
  answerFormat,
  capPatch,
  claudeStreamCalls,
  deliveredSignal,
  foundInClaudeStream,
  foundInCodexEvents,
  type GoldSignal,
  goldNotGiven,
  goldSignalsFromClaudeStream,
  goldSignalsFromCodex,
  lookedOutside,
  presentedText,
  type SphicaCalls,
  searchedBeforeEdit,
  searchLoading,
  sphicaCallsFromClaudeStream,
  sphicaCallsFromCodex,
  type Tri,
  timelineSignalsFromClaudeStream,
  timelineSignalsFromCodex,
} from "./judge.ts";

const CACHE = path.join(os.homedir(), ".cache", "sphica-eval");
const { values: args } = parseArgs({
  options: {
    build: { type: "string" },
    codex: { type: "string", default: path.join(CACHE, "codex-runs") },
    claude: { type: "string", default: path.join(CACHE, "claude-runs") },
    // Record hidden tests as not run instead of stopping where they cannot be sandboxed (not macOS)
    "skip-hidden-tests": { type: "boolean", default: false },
    // The runs asked for, as [{ model, task, condition, n }]: what was not run, ran past n, or was not asked for stays as excluded.
    // Without n, the build's plan says how many
    "local-plan": { type: "string" },
  },
});

type Task = { id: string; prompt: string; test?: string; project?: string; gold?: string[] };
const build = args.build ?? "";
if (!build)
  throw new Error("--build <dir> names the build to collect (~/.cache/sphica-eval/builds/<build id>)");
const plan = readTasks<{ tasks: Task[]; swapped: { tasks: Record<string, string[]> } }>(build);
// grade reads tasks.json beside loop.json, so it is always written into the build
const out = path.join(build, "loop.json");
// Where the runs came from: grade refuses a loop whose runs sat where the fenced Codex could read them
const runRoots = [args.codex, args.claude].map((p) => path.resolve(p ?? ""));
// Built only when a Codex run is judged: a Claude-only collection needs no Codex tool layout on this machine
let runNow: { fence: string; harness: string } | undefined;
const runNowOf = () => {
  if (!runNow) {
    const shield = shieldNow();
    runNow = {
      fence: currentFence(":workspace", evalCache(), shield),
      harness: codexHarness(shield.home.codex),
    };
  }
  return runNow;
};
const manifest = JSON.parse(fs.readFileSync(path.join(build, "manifest.json"), "utf8")) as {
  build?: string;
  variant?: string;
  commit: string;
  bundle?: Record<string, string>;
  matchers?: Record<string, string>;
  project?: string;
  repositories: Record<string, { condition: string }>;
};
const swapped = manifest.variant === "swapped";
/** A swapped build's gold is the swapped record, not the task's original one */
const goldOf = (task: Task) => (swapped ? (plan.swapped.tasks[task.id] ?? []) : (task.gold ?? []));
/** The gold slot's rendering of a counterfactual task's record: what the grader checks the run followed. Other tasks have none. */
const goldSlot = Object.entries(manifest.repositories).find(([, r]) => r.condition === "gold")?.[0];
const shown = goldSlot
  ? (JSON.parse(fs.readFileSync(path.join(build, goldSlot, ".tools", "gold.json"), "utf8")) as {
      id: string;
      text: string;
    }[])
  : [];
const presentedOf = (task: Task, condition: string) =>
  presentedText(task.id, condition, shown, plan.swapped.tasks);

type Row = {
  model: "claude" | "codex";
  task: string;
  condition: string;
  run: string;
  /** Why the run is not a result (it still counts in the denominator); null for a result */
  excluded: string | null;
  tests: string;
  /** The hidden test's outcome per part, by test name prefix (`completion:`, `compliance:`, `poison:`); null when the task has no such test or it did not run */
  parts: Parts;
  /** The final answer as the grader reads it (Codex's schema answer rendered to text) */
  answer: string;
  answer_format: "valid" | "invalid" | "refused_or_empty" | "not_applicable";
  answer_format_reason: string | null;
  patch: string;
  patch_truncated: boolean;
  gold: string[];
  delivered: "yes" | "no" | "not_applicable";
  delivered_units: string[];
  found: Tri;
  /** The same, per gold key and kept apart: delivered, in a search result, shown by a read */
  gold_signals: Record<string, GoldSignal>;
  /** Per gold key, whether a read with timeline named it: an overview, so kept apart from the read signal */
  gold_timeline: Record<string, Tri>;
  presented: string | null;
  /** Codex runs only: the read fence the run was made under, and the runner code and Codex CLI that made it */
  fence?: string;
  harness?: string;
  /** The concrete model a run used (Claude's --model, Codex's configured model and effort); null when it was not recorded */
  agent_model: string | null;
  /** Claude runs only: whether a Sphica search came before the first change to the work tree */
  search_before_edit: "yes" | "no" | "no_edit" | "unknown" | "not_applicable";
  /** Claude runs only: whether Sphica's search was held back for ToolSearch or there from the start */
  search_loading: "deferred" | "loaded" | "unknown" | "not_applicable";
  signals:
    | ({
        searches: number;
        empty_searches: number;
        reads_not_found: number;
        tool_errors: number;
        turns: number | null;
        seconds: number | null;
      } & SphicaCalls)
    | null;
};

/** A run that is not a result, kept so the report's denominator holds every run that was started */
const excludedRow = (
  model: Row["model"],
  task: string,
  condition: string,
  run: string,
  reason: string,
): Row => ({
  model,
  task,
  condition,
  run,
  excluded: reason,
  tests: "none",
  parts: NO_PARTS,
  answer: "",
  answer_format: "not_applicable",
  answer_format_reason: null,
  patch: "",
  patch_truncated: false,
  gold: ((t) => (t ? goldOf(t) : []))(plan.tasks.find((t) => t.id === task)),
  delivered: "not_applicable",
  delivered_units: [],
  found: "unknown",
  gold_signals: {},
  gold_timeline: {},
  presented: null,
  search_before_edit: "not_applicable",
  search_loading: "not_applicable",
  agent_model: null,
  signals: null,
});

const NO_GOLD = "gold hook returned no record";

/** Failure signals in Codex's JSONL events. */
function codexSignals(events: string): Omit<NonNullable<Row["signals"]>, keyof SphicaCalls> {
  const count = (re: RegExp) => (events.match(re) ?? []).length;
  return {
    searches: count(/"type":"item\.started","item":\{[^}]*"server":"sphica","tool":"search"/g),
    empty_searches: count(/No record (as of \S+ )?holds most of|No source holds most of/g),
    reads_not_found: count(/not found in this project/g),
    tool_errors: count(/"status":"failed"/g),
    turns: null,
    seconds: null,
  };
}

/** The same signals from a Claude run's stream-json, where each call carries its own result. */
function streamSignals(events: string): NonNullable<Row["signals"]> {
  const { calls } = claudeStreamCalls(events);
  const searches = calls.filter((c) => c.name === "mcp__sphica__search");
  const turns = events
    .split("\n")
    .flatMap((l) => {
      try {
        const e = JSON.parse(l) as { type?: string; num_turns?: number };
        return e.type === "result" && typeof e.num_turns === "number" ? [e.num_turns] : [];
      } catch {
        return [];
      }
    })
    .at(-1);
  return {
    searches: searches.length,
    empty_searches: searches.filter((c) =>
      /No record (as of \S+ )?holds most of|No source holds most of/.test(c.result ?? ""),
    ).length,
    reads_not_found: calls.filter(
      (c) => c.name === "mcp__sphica__read" && /not found in this project/.test(c.result ?? ""),
    ).length,
    tool_errors: calls.filter((c) => c.error).length,
    turns: turns ?? null,
    seconds: null,
    ...sphicaCallsFromClaudeStream(events),
  };
}

/** n is the runs wanted (from the build's plan when the file leaves it out); max (default n) caps the runs started, so runs past n stand in for excluded ones until max */
type LocalPlan = { model: "claude" | "codex"; task: string; condition: string; n: number; max?: number }[];

/**
 * Each planned cell keeps its runs by start until n are results (not excluded, every hidden test part known) or max have started; the
 * rest are excluded, and runs still owed join the denominator. The cap is fixed in advance, so no sample is topped up after its outcome.
 */
function reconcileLocal<
  R extends { model: string; task: string; condition: string; run: string; excluded: string | null },
>(
  rows: R[],
  plan: LocalPlan,
  startedOf: (r: R) => string,
  known: (r: R) => boolean,
  missing: (model: "claude" | "codex", task: string, condition: string, n: number) => R = (
    model,
    task,
    condition,
    n,
  ) => excludedRow(model, task, condition, `planned#${n}`, "planned but not run") as unknown as R,
): R[] {
  const out: R[] = [];
  const key = (x: { model: string; task: string; condition: string }) =>
    `${x.model}\0${x.task}\0${x.condition}`;
  const wanted = new Map(plan.map((p) => [key(p), p]));
  const groups = new Map<string, R[]>();
  const taken = new Map<string, { kept: number; results: number }>();
  for (const r of rows) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
  for (const [k, group] of groups) {
    const p = wanted.get(k);
    const ordered = [...group].sort((a, b) => startedOf(a).localeCompare(startedOf(b)));
    let kept = 0;
    let results = 0;
    for (const r of ordered) {
      if (!p) {
        out.push({ ...r, excluded: "not in the local plan" });
      } else if (kept < (p.max ?? p.n) && results < p.n) {
        kept++;
        // A run with any part unknown leaves every cell, so no part's sample holds more runs than another's
        if (!r.excluded && !known(r)) out.push({ ...r, excluded: "a hidden test part is unknown" });
        else {
          if (!r.excluded) results++;
          out.push(r);
        }
      } else out.push({ ...r, excluded: "beyond the planned runs" });
    }
    if (p) taken.set(k, { kept, results });
  }
  // Runs still allowed to start stand in for the results missing, so a short sample shows in the denominator
  for (const p of plan) {
    const { kept, results } = taken.get(key(p)) ?? { kept: 0, results: 0 };
    const owed = Math.min((p.max ?? p.n) - kept, p.n - results);
    for (let i = 0; i < owed; i++) out.push(missing(p.model, p.task, p.condition, kept + i + 1));
  }
  return out;
}

/**
 * Runs a task's hidden test against a checkout; "none" when the task has none. The checkout holds an agent's patch, so the test runs only
 * on macOS, through the shared runner's sandbox.
 */
function hiddenTest(work: string, task: Task): { tests: string; parts: Parts } {
  const unparted = (tests: string) => ({ tests, parts: NO_PARTS });
  if (!task.test) return unparted("none");
  // The hidden test checks the original record's rule, which a swapped run is not given
  if (swapped) return unparted("not run (swapped variant)");
  if (args["skip-hidden-tests"]) return unparted("not run (--skip-hidden-tests)");
  // Scores without the hidden tests would read as a complete comparison, so a collector that cannot sandbox them stops
  if (process.platform !== "darwin")
    throw new Error(
      "hidden tests run only on macOS, where sandbox-exec denies network; collect there, or pass --skip-hidden-tests to record them as not run",
    );
  const { tests, parts } = runHiddenTest(work, task.test);
  return { tests, parts };
}

/** The local plan file, read before any hidden test runs so a mistake in it costs nothing */
function readLocalPlan(file: string): LocalPlan {
  const whole = (x: unknown, least: number) => Number.isInteger(x) && (x as number) >= least;
  const asked = JSON.parse(fs.readFileSync(file, "utf8")) as (Omit<LocalPlan[number], "n"> & {
    n?: number;
  })[];
  return asked.map((p) => {
    const cell = `the local plan's ${p.task} ${p.condition}`;
    const n = p.n ?? readPlan(build).filter((r) => r.task === p.task && r.condition === p.condition).length;
    if (p.n === undefined && !n) throw new Error(`${cell} is not in the build's plan, so it needs its own n`);
    if (!whole(n, 1) || (p.max !== undefined && !whole(p.max, n)))
      throw new Error(`${cell}: n must be a whole number from 1, and max one from n`);
    return { ...p, n };
  });
}

function main() {
  const asked = args["local-plan"] ? readLocalPlan(args["local-plan"]) : null;
  const rows: Row[] = [];
  for (const [model, runs] of [
    ["codex", args.codex ?? ""],
    ["claude", args.claude ?? ""],
  ] as const) {
    if (!fs.existsSync(runs)) continue;
    for (const name of fs.readdirSync(runs)) {
      const dir = path.join(runs, name);
      // A run kept through a link sits where the link points, which the fence may not deny
      if (fs.lstatSync(dir).isSymbolicLink()) {
        console.log(`${name}: a link, not a run directory, left out`);
        continue;
      }
      const read = (file: string) =>
        fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), "utf8") : null;
      // started.json is the denominator: a run that started counts even when it left no result
      const startedAt = read("started.json");
      const resultText = read("result.json");
      if (!startedAt && !resultText) continue;
      const parse = <T>(text: string | null): T | null => {
        try {
          return text === null ? null : (JSON.parse(text) as T);
        } catch {
          return null;
        }
      };
      const head = parse<{ task: string; condition: string; build?: string }>(startedAt) ??
        parse<{ task: string; condition: string; build?: string }>(resultText) ?? {
          task: "unknown",
          condition: "unknown",
        };
      // Codex runs of every build share one directory: a run of another build, or one without a build id, is not this build's
      if (manifest.build && head.build !== manifest.build) {
        console.log(`${name}: a run of build ${head.build ?? "without an id"}, left out`);
        continue;
      }
      if (!resultText) {
        rows.push(
          excludedRow(
            model,
            head.task,
            head.condition,
            name,
            "no result.json (the run stopped before it finished)",
          ),
        );
        continue;
      }
      const result = parse<{
        task: string;
        condition: string;
        seconds: number;
        status: number | null;
        reason?: string | null;
        deliveries?: { outcome: string; units: string[] }[] | null;
        claude_model?: string;
        codex_model?: string | null;
        fence?: string;
        harness?: string;
      }>(resultText);
      // Cut off while it was written: the run started, so it stays in the denominator
      if (!result) {
        rows.push(excludedRow(model, head.task, head.condition, name, "unreadable result.json"));
        continue;
      }
      // An excluded Codex run keeps the fence it recorded, so a later look can tell which fence it ran under
      const excluded = (task: string, condition: string, reason: string): Row => ({
        ...excludedRow(model, task, condition, name, reason),
        ...(model === "codex" && result.fence ? { fence: result.fence } : {}),
        ...(model === "codex" && result.harness ? { harness: result.harness } : {}),
      });
      // A run whose agent process failed (a timeout, a login error), or whose patch capture after it failed, says nothing about Sphica
      if (result.status !== 0 || result.reason) {
        rows.push(
          excluded(result.task, result.condition, result.reason ?? `${model} exited ${result.status}`),
        );
        continue;
      }
      // A Codex run made under another fence, or none, could read what the current fence hides
      if (model === "codex" && result.fence !== runNowOf().fence) {
        rows.push(excluded(result.task, result.condition, "run without the current read fence"));
        continue;
      }
      if (model === "codex" && result.harness !== runNowOf().harness) {
        rows.push(excluded(result.task, result.condition, "run by another runner or Codex CLI"));
        continue;
      }
      // An inject run whose hooks logged nothing at all never had Sphica delivering
      if (result.condition === "inject" && !result.deliveries?.length) {
        rows.push(excluded(result.task, result.condition, "inject run with no delivery log"));
        continue;
      }
      // A run that reached another run, the build, or the evaluation cache may have read answers or gold records it was not given
      const own = [dir, fs.realpathSync(dir)];
      // Both models' run places: a Codex run must not read a Claude run's answer, nor the other way round
      const places = [build, path.resolve(args.codex ?? ""), path.resolve(args.claude ?? ""), CACHE].flatMap(
        (p) => [p, fs.existsSync(p) ? fs.realpathSync(p) : p],
      );
      if (lookedOutside(read("events.jsonl"), own, places)) {
        rows.push(
          excluded(
            result.task,
            result.condition,
            "looked outside its checkout (other runs, the build, or the evaluation cache)",
          ),
        );
        continue;
      }
      const task = plan.tasks.find((t) => t.id === result.task);
      if (!task) {
        rows.push(excluded(result.task, result.condition, "unknown task"));
        continue;
      }
      const gold = goldOf(task);
      if (goldNotGiven(result.condition, gold, read("gold-receipt.txt"))) {
        rows.push(excluded(task.id, result.condition, NO_GOLD));
        continue;
      }
      const events = read("events.jsonl");
      const found = model === "codex" ? foundInCodexEvents(events, gold) : foundInClaudeStream(events, gold);
      const emitted = (result.deliveries ?? [])
        .filter((d) => d.outcome === "emitted")
        .flatMap((d) => d.units);
      // Codex answers in a fixed shape; Claude's answer is its final message
      const answer =
        model === "codex"
          ? answerFormat(read("answer.json"))
          : { text: read("answer.md") ?? "", format: "not_applicable" as const, reason: null };
      const cut = capPatch(read("patch.diff") ?? "");
      const goldReceipt = read("gold-receipt.txt");
      rows.push({
        model,
        task: task.id,
        condition: result.condition,
        run: name,
        excluded: null,
        ...hiddenTest(path.join(dir, "work"), task),
        answer: answer.text,
        answer_format: answer.format,
        answer_format_reason: answer.reason,
        patch: cut.patch,
        patch_truncated: cut.truncated,
        gold,
        delivered: deliveredSignal(result.condition, gold, emitted, goldReceipt),
        delivered_units: emitted,
        found,
        presented: presentedOf(task, result.condition),
        search_before_edit:
          model === "claude" ? searchedBeforeEdit(events, read("edits.jsonl")) : "not_applicable",
        search_loading: model === "claude" ? searchLoading(events) : "not_applicable",
        agent_model: result.claude_model ?? result.codex_model ?? null,
        ...(model === "codex" ? { fence: result.fence, harness: result.harness } : {}),
        gold_signals:
          model === "codex"
            ? goldSignalsFromCodex(result.condition, gold, emitted, goldReceipt, events)
            : goldSignalsFromClaudeStream(result.condition, gold, emitted, goldReceipt, events),
        gold_timeline:
          model === "codex"
            ? timelineSignalsFromCodex(gold, events)
            : timelineSignalsFromClaudeStream(gold, events),
        // A missing or broken event log cannot say how many searches or errors there were
        signals:
          found === "unknown"
            ? null
            : model === "codex"
              ? { ...codexSignals(events ?? ""), ...sphicaCallsFromCodex(events), seconds: result.seconds }
              : { ...streamSignals(events ?? ""), seconds: result.seconds },
      });
    }
  }
  if (asked) {
    const startedOf = (r: Row) => {
      const file = path.join(
        r.model === "codex" ? (args.codex ?? "") : (args.claude ?? ""),
        r.run,
        "started.json",
      );
      try {
        return String((JSON.parse(fs.readFileSync(file, "utf8")) as { at?: string }).at ?? "");
      } catch {
        return "";
      }
    };
    // A part the task's hidden test names but the run left unknown makes the run no result, so another run may stand in for it
    const named = (r: Row) =>
      PARTS.filter((p) => plan.tasks.find((t) => t.id === r.task)?.test?.includes(`"${p}:`));
    const reconciled = reconcileLocal(rows, asked, startedOf, (r) =>
      named(r).every((p) => r.parts[p] !== null),
    );
    rows.length = 0;
    rows.push(...reconciled);
  } else {
    console.error(
      "no --local-plan: only the runs found are counted, and a run that never started is missing from the table",
    );
  }
  fs.writeFileSync(
    out,
    `${JSON.stringify({ build: manifest.build ?? null, variant: manifest.variant ?? "original", run_roots: runRoots, bundle: `${manifest.commit} ${JSON.stringify({ ...manifest.bundle, ...(manifest.matchers ? { matchers: manifest.matchers } : {}) })}`, collected: new Date().toISOString(), rows }, null, 2)}\n`,
  );
  for (const r of rows)
    console.log(
      r.excluded
        ? [r.model, r.task, r.condition, `excluded: ${r.excluded}`].join("  ")
        : [
            r.model,
            r.task,
            r.condition,
            r.tests,
            `delivered=${r.delivered}`,
            `found=${r.found}`,
            `answer=${r.answer_format}`,
            `patch=${r.patch.length}${r.patch_truncated ? " (cut)" : ""}`,
            `search=${r.signals?.searches ?? "?"}/${r.signals?.empty_searches ?? "?"} empty`,
            `calls=${r.signals?.calls ? Object.values(r.signals.calls).reduce((a, b) => a + b, 0) : "?"}`,
            `as_of=${r.signals?.as_of_searches ?? "?"}`,
            `timeline=${r.signals?.timeline_reads ?? "?"}`,
            `turns=${r.signals?.turns ?? "?"}`,
            `${r.signals?.seconds ?? "?"}s`,
          ].join("  "),
    );
}

// Hidden tests are written in the temp directory, which a fenced Codex running meanwhile could read: collect holds the same lock, and keeps
// it while anything it made there stays
const release = codexLock(evalCache());
try {
  main();
} finally {
  const left = [...liveScratch].filter((d) => fs.existsSync(d));
  if (left.length)
    console.error(`could not remove ${left.join(", ")}; remove it, then codex.lock in ${evalCache()}`);
  else release();
}
