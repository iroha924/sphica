// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The plan of one build: the runs it asks for, one row per task, condition, and try. build.ts writes it, the runners refuse a task and
// condition it does not hold, and collect.ts takes a count from it where the local plan gives none.
import fs from "node:fs";
import path from "node:path";

export type PlanRow = {
  build: string;
  variant: string;
  task: string;
  condition: string;
  slot: string;
  try: number;
  prompt: string;
};

const planFile = (build: string) => path.join(build, "plan.json");

export function readPlan(build: string): PlanRow[] {
  const file = planFile(build);
  if (!fs.existsSync(file)) throw new Error(`no plan at ${file} (build.ts writes it)`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as PlanRow[];
}

export const writePlan = (build: string, rows: PlanRow[]) =>
  fs.writeFileSync(planFile(build), `${JSON.stringify(rows, null, 2)}\n`);

/**
 * The plan: each task's conditions times the tries. A task's `runs` sets the tries per condition, and `runs` is the default for the
 * rest. A swapped build plans only its gold rows, the only runs shown the swapped record and the only ones the counterfactual reads.
 */
export function planRows(
  build: string,
  variant: string,
  tasks: { id: string; prompt: string; conditions: string[]; runs?: Record<string, number> }[],
  runs: number,
  slotOf: (condition: string) => string,
): PlanRow[] {
  for (const t of tasks)
    for (const [condition, n] of Object.entries(t.runs ?? {}))
      if (!Number.isInteger(n) || n < 1)
        throw new Error(
          `${t.id}: runs for ${condition} must be a whole number of at least 1, not ${JSON.stringify(n)}`,
        );
  return tasks.flatMap((t) =>
    t.conditions
      .filter((condition) => variant !== "swapped" || condition === "gold")
      .flatMap((condition) =>
        Array.from({ length: t.runs?.[condition] ?? runs }, (_, i) => ({
          build,
          variant,
          task: t.id,
          condition,
          slot: slotOf(condition),
          try: i + 1,
          prompt: t.prompt,
        })),
      ),
  );
}

const tasksFile = (build: string) => path.join(build, "tasks.json");

/** The task definitions the build was made from: its runs are collected, graded, and reported against these, not the checkout's. */
export function readTasks<T>(build: string): T {
  const file = tasksFile(build);
  if (!fs.existsSync(file)) throw new Error(`no task definitions at ${file} (build.ts copies them)`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export const writeTasks = (build: string, tasks: unknown) =>
  fs.writeFileSync(tasksFile(build), `${JSON.stringify(tasks, null, 2)}\n`);
