// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// What changed in the working tree during a turn, from git status at the turn's start and end. Catches edits the edit-tool hooks
// never see (shell commands, formatters) and files committed within the turn. An observation only: it never says who changed a file.
import fs from "node:fs";
import path from "node:path";
import { commitDiffNames, commitOf, isAncestor, unreadOf, worktreeStatus } from "./git.ts";
import { type HookRun, leftOf } from "./hook-log.ts";

/** The commit and a signature per changed path. A path missing from `entries` was clean. */
export type Snapshot = { head: string | null; entries: Record<string, string> };

/** Paths reported per turn at most. A generated tree or a mass rename is not worth a row per file. */
const MAX_PATHS = 200;

const MAX_OUTPUT = 16 * 1024 * 1024;
/** One read, the status with its isolated git directory included, ends within this and the run's own time, or it fails */
const READ_MS = 5_000;

/**
 * Paths git prints relative to the root. Ones the edit table would refuse (a backslash in a POSIX name, a control character) are
 * skipped here, so one odd file name cannot get its turn's record rejected.
 */
const usable = (p: string): boolean => p !== "" && !p.includes("\\") && !/\p{Cc}/u.test(p);

/**
 * Reads `git status --porcelain=v2 -z`. The signature is the entry without its path plus the file's size and mtime, so a second edit
 * to a file that was already dirty still counts as a change. Null when the run has no time left for it.
 */
export async function snapshot(root: string, run: HookRun): Promise<Snapshot | null> {
  run.step("worktree");
  // One deadline for the status and the HEAD read after it
  const deadline = leftOf(run, READ_MS);
  const until = Date.now() + deadline;
  const out = deadline > 0 ? await worktreeStatus(root, deadline) : ({ unread: "timeout" } as const);
  if (typeof out !== "string") {
    run.miss("worktree", out.unread);
    return null;
  }
  const fields = out.split("\0");
  const entries: Record<string, string> = {};
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i] ?? "";
    // Field counts before the path: ordinary 8, renamed or copied 9 (then the original path as its own field), unmerged 10, untracked 1
    const skip = { "1": 8, "2": 9, u: 10, "?": 1 }[f[0] ?? ""];
    if (!skip) continue;
    const parts = f.split(" ");
    const p = parts.slice(skip).join(" ");
    if (f[0] === "2") i++;
    if (!usable(p)) continue;
    // The entry itself, not what a symlink points to (a looping or dangling link must not stop recording)
    let st: fs.Stats | undefined;
    try {
      st = fs.lstatSync(path.join(root, p), { throwIfNoEntry: false });
    } catch {
      st = undefined;
    }
    entries[p] = `${parts.slice(0, skip).join(" ")} ${st ? `${st.size}:${st.mtimeMs}` : "gone"}`;
  }
  let head: string | null = null;
  try {
    const left = until - Date.now();
    if (left > 0) head = commitOf(root, "HEAD", { timeout: left }) || null;
  } catch {
    // no commit yet
  }
  return { head, entries };
}

/** Paths that changed between two snapshots of the same tree, plus the files of commits made in between (when history only moved forward). */
export function changed(root: string, before: Snapshot, after: Snapshot, run: HookRun): string[] {
  const paths = new Set<string>();
  for (const p of new Set([...Object.keys(before.entries), ...Object.keys(after.entries)]))
    if (before.entries[p] !== after.entries[p]) paths.add(p);
  if (before.head && after.head && before.head !== after.head) {
    run.step("changes");
    let between: string[] = [];
    // A read that fails adds none of the commits' files. Git reads a timeout of 0 as none at all, so no time left starts nothing
    try {
      const timeout = leftOf(run, READ_MS);
      if (timeout > 0 && isAncestor(root, before.head, after.head, { timeout })) {
        const left = leftOf(run, READ_MS);
        if (left > 0)
          between = commitDiffNames(root, before.head, after.head, { timeout: left, max: MAX_OUTPUT });
      }
      if (leftOf(run, READ_MS) === 0) run.miss("changes", "timeout");
    } catch (e) {
      const { unread } = unreadOf(e);
      run.miss("changes", unread);
    }
    for (const p of between) if (usable(p)) paths.add(p);
  }
  return [...paths].sort().slice(0, MAX_PATHS);
}
