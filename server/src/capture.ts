#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Conversation recording. Called from hooks, it keeps your messages, the AI's last response, and touched files.
//
// **Recording hooks only write to a local queue.** A process detached by Stop sends it to the database in batches.
// While the database is unreachable the records stay queued and are resent idempotently next time (ids are derived from the input).
//
// **Prompts you did not type are never recorded as your messages.** In a prior case, prompts meant for another agent
// made up 97.2% of the database as "user messages". There are six checks, none of them guesses.
//   - turns inside a subagent carry agent_id in the hook input
//   - children started by Claude Code (claude -p or codex exec run from Bash) inherit SPHICA_PARENT_SESSION, which the parent's
//     SessionStart wrote to CLAUDE_ENV_FILE. If it differs from its own session id, it is a child
//     (to keep a launch from being recorded, set a value that matches no session. The value is that session's id so that, if this
//     variable ever reaches the hook's own environment, it matches your own session id and recording does not stop)
//   - another Codex started from a Codex shell inherits the parent's CODEX_THREAD_ID. If it differs from the hook input's session id, it is a child
//   - a Codex hook call counts only when the session log it names says it came from the session's own thread. A child thread without
//     agent_id (the built-in review) sends the same input, and a call whose log says neither is not recorded
//   - headless runs (claude -p) and Agent SDK runs have a CLAUDE_CODE_ENTRYPOINT starting with sdk- (sdk-cli, sdk-ts, sdk-py), checked
//     before the marker. Attended hosts set other values (cli, claude-desktop), so only sdk- values are excluded. An SDK agent started
//     outside the Bash tool that inherits cli and no marker cannot be told apart
//   - even within your session, background task completion and stop notices, and messages from channels, subagents, teammates,
//     or other sessions arrive at UserPromptSubmit (notices measured in 2.1.269). They are dropped by fixed shapes (INJECTED), after the
//     host's system-reminder blocks in front are removed (withoutHost)

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Kysely } from "kysely";
import { childThread, codexThread, ownThread } from "./codex-log.ts";
import type { DB } from "./db-types.ts";
import { openWriter } from "./db-write.ts";
import { dbFile, inTransaction, iso, sqliteCode } from "./db.ts";
import { type GitTime, type HookRun, quietRun, startRun } from "./hook-log.ts";
import { type Host, sessionId } from "./knowledge.ts";
import { marked, markOnce } from "./once.ts";
import { panel, plain } from "./panel.ts";
import { identify, normalizeKey, patchPaths, projectId, relativeTo } from "./project.ts";
import { sphicaHome } from "./sqlite.ts";
import { bytes, clean, head, mask, plural, reason, sha256, tail, withoutHost, skill } from "./text.ts";
import { changed, snapshot } from "./worktree.ts";

// Resolve the location on every call (so tests that replace HOME never touch the real queue).
export const spoolDir = (): string => path.join(sphicaHome(), "spool");
const stateFile = (): string => path.join(sphicaHome(), "capture.json");
/** Records the database rejected. Moved here instead of deleted, and counted by doctor (fix and move them back to resend). */
export const rejectedDir = (): string => path.join(spoolDir(), "rejected");
/**
 * Records of projects not registered yet. Kept here instead of deleted. The recording hooks queue without reading the database, so
 * whether a project is registered is known only when sending. Deleting them would lose the messages in between even after a later init.
 * The next send reads here too, so registering is enough for them to go in.
 */
export const unregisteredDir = (): string => path.join(spoolDir(), "unregistered");
/**
 * Record tool observations kept until the database has them, so a hook that could not write one leaves it for the next send. Their own
 * directory: an older send reads only the queue's top level and unregistered/, and would set aside a record with no project.
 */
export const callsDir = (): string => path.join(spoolDir(), "calls");
/** Observations no send can write, with the reason beside each. Apart from rejected/, whose records go back to the queue's top level */
export const callsRejectedDir = (): string => path.join(callsDir(), "rejected");
/** Limit for set-aside records: room to move machines and register without filling the disk. */
export const HOLD_DAYS = 30;
export const HOLD_MAX = 1000;
/**
 * Git's time in one recording call. Nothing can be queued before the project is known, so finding it has room for its two reads of 5
 * seconds each. The work tree only adds the changed files, so it gets what is left of 8 seconds: the owner waits for this hook.
 */
const GIT_TIME: GitTime = { project: 15_000, tree: 8_000 };
/** Session start only looks for a notice, inside the 10 seconds the host gives it */
const START_TIME: GitTime = { project: 4_000, tree: 4_000 };
/** Where each session's working tree stood when its running turn began. Turn start and end run in separate hook processes. */
const baselineDir = (): string => path.join(sphicaHome(), "worktree");

/** A queued record. Capture writes v:2; a v:1 record still in a queue from an older install is translated when sent (never silently dropped). */
export type Spooled =
  | {
      v: 2;
      kind: "message";
      host: Host;
      session: string;
      project: string;
      branch: string | null;
      turn: string;
      /** Unique within the session */
      id: string;
      speaker: "owner" | "assistant";
      body: string;
      truncated: boolean;
      redacted: boolean;
      originalBytes: number;
      at: string;
    }
  | {
      v: 2;
      kind: "edit";
      host: Host;
      session: string;
      project: string;
      branch: string | null;
      turn: string;
      /** The tool call that reported the edit */
      event: string | null;
      path: string;
      /** Reported by an edit tool, or seen changing in git status over the turn */
      via: "tool" | "status";
      at: string;
    };

type SpooledV1 =
  | {
      v: 1;
      kind: "message";
      speaker: "self" | "assistant";
      truncated: boolean;
      originalBytes: number;
      body: string;
    }
  | { v: 1; kind: "file"; action: string; path: string };

/** A record read from the queue in the current shape, or null when it is a v:1 record with nothing to keep (a read file). */
export function current(raw: unknown): Spooled | null {
  const r = raw as { v?: number } & Record<string, unknown>;
  // The send looks the project up by this key: a record without one is set aside instead of failing its whole batch
  if (typeof r.project !== "string") throw new Error("queue record without a project key");
  if (r.v === 2) return raw as Spooled;
  if (r.v !== 1) throw new Error(`unknown queue record version ${String(r.v)}`);
  const old = raw as SpooledV1 &
    Omit<Extract<Spooled, { kind: "edit" }>, "v" | "kind" | "event" | "path" | "via">;
  if (old.kind === "message")
    return {
      ...old,
      v: 2,
      kind: "message",
      speaker: old.speaker === "self" ? "owner" : "assistant",
      redacted: false,
    } as Spooled;
  if (old.action !== "edit") return null;
  return { ...old, v: 2, kind: "edit", event: null, path: old.path, via: "tool" } as Spooled;
}

/** Limit for one message. Beyond it only the start and end are kept (a huge log pasted by mistake never fills the database and index). */
export const MAX_MESSAGE = 128 * 1024;
const KEEP = 8 * 1024;
// Longer than the largest private key in use (RSA 16384 bits, about 12.4 KB)
const EDGE = 16 * 1024;

/**
 * Fits the size and masks keys. **Masking runs only on the two ends** — never run regexes over the whole of a huge input. A key split
 * where the reading stopped is not masked, and masking shrinks the text before it, so the EDGE masked bytes next to that place are kept
 * only as far as nothing was masked yet. Without cutting, the kept size equals the masked body (the table CHECK).
 */
export function fit(body: string): {
  body: string;
  truncated: boolean;
  redacted: boolean;
  originalBytes: number;
} {
  const all = bytes(body);
  if (all <= MAX_MESSAGE) {
    const kept = mask(body);
    return { body: kept, truncated: false, redacted: kept !== body, originalBytes: all };
  }
  const start = mask(head(body, MAX_MESSAGE / 2));
  const end = mask(tail(body, MAX_MESSAGE / 2));
  let first = 0;
  while (first < start.length && start[first] === body[first]) first++;
  let last = 0;
  while (last < end.length && end.at(-1 - last) === body.at(-1 - last)) last++;
  const room = (masked: string, plain: string) =>
    Math.min(KEEP, Math.max(bytes(masked) - EDGE, bytes(plain)));
  const a = head(start, room(start, start.slice(0, first)));
  const z = tail(end, room(end, end.slice(end.length - last)));
  const cut = all - bytes(a) - bytes(z);
  return {
    body: `${a}\n\n[${cut.toLocaleString("en-US")} bytes in the middle not saved]\n\n${z}`,
    truncated: true,
    // Masking leaves the text before its first mask as it was, so a kept part the message itself starts or ends with was not changed
    redacted: !body.startsWith(a) || !body.endsWith(z),
    originalBytes: all,
  };
}

/**
 * Prunes records that wait. Without a limit they fill the disk — used without registering, unsendable
 * records pile up forever. Names start with the time they were stored (ms), so name order is oldest first.
 */
function prune(held: string, removed: () => void = () => {}): void {
  let files: string[];
  try {
    files = fs
      .readdirSync(held)
      .filter((f) => f.endsWith(".json") && !f.startsWith("."))
      .sort();
  } catch {
    return; // not there yet
  }
  const cutoff = Date.now() - HOLD_DAYS * 24 * 60 * 60 * 1000;
  const stale = files.filter((f) => Number(f.split("-")[0]) < cutoff);
  const over = files.slice(0, Math.max(0, files.length - HOLD_MAX));
  for (const f of new Set([...stale, ...over])) {
    fs.rmSync(path.join(held, f), { force: true });
    removed();
  }
}

/**
 * Whether nothing is at the default path, where init creates the database. Anywhere else, or behind a link, the volume may only
 * be out of reach, and the records wait for it.
 */
function neverCreated(file: string): boolean {
  if (file !== path.join(sphicaHome(), "sphica.db")) return false;
  try {
    return fs.lstatSync(file, { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

/** Writes one queued file into dir and returns its path. Names start with the time they were stored (ms), so name order is oldest first. */
function put(dir: string, record: unknown): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 10)}.json`;
  const tmp = path.join(dir, `.${name}`);
  // Write under another name, then replace, so a half-written file is never sent.
  fs.writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, name));
  return path.join(dir, name);
}

export function spool(record: Spooled): void {
  put(spoolDir(), record);
}

/** The current branch. Reads HEAD without starting git (in a worktree .git is a file pointing to the real location). */
export const branchOf = (root: string): string | null => {
  try {
    const dotgit = path.join(root, ".git");
    const gitdir = fs.statSync(dotgit).isFile()
      ? path.resolve(
          root,
          fs
            .readFileSync(dotgit, "utf8")
            .match(/^gitdir: (.+)$/m)?.[1]
            ?.trim() ?? "",
        )
      : dotgit;
    const h = fs.readFileSync(path.join(gitdir, "HEAD"), "utf8").trim();
    return h.startsWith("ref: refs/heads/") ? h.slice("ref: refs/heads/".length) : null;
  } catch {
    return null;
  }
};

export type HookInput = {
  hook_event_name?: string;
  session_id?: string;
  prompt_id?: string;
  turn_id?: string;
  agent_id?: string;
  cwd?: string;
  /** Codex: the session's log, whose first line says what started the session */
  transcript_path?: string;
  prompt?: string;
  last_assistant_message?: string | null;
  tool_name?: string;
  tool_use_id?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
};

/**
 * Whether an agent started this process from its shell: it inherited a parent's marker that names another session. A child started from a
 * Codex shell inherits the parent's CODEX_THREAD_ID, while the hook input carries the child's own session id.
 */
export const startedByAgent = (session: string, parent?: string, codexParent?: string): boolean =>
  Boolean(codexParent && codexParent !== session) || Boolean(parent && parent !== session);

/** Whether this is your turn. Drops subagents, children started by agents, and headless and Agent SDK runs. */
export function isOwnerTurn(
  input: HookInput,
  parent = process.env.SPHICA_PARENT_SESSION,
  entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT,
  codexParent?: string,
): boolean {
  if (!input.session_id || input.agent_id) return false;
  // The SDK sets sdk-* only when the entrypoint is unset, so a matching marker with it is an SDK process that inherited the env file.
  if (entrypoint?.startsWith("sdk-")) return false;
  return !startedByAgent(input.session_id, parent, codexParent);
}

/**
 * Shapes of prompts that arrive without you typing them. Hook input has no origin marker (the transcript does; measured in 2.1.269), so they are dropped by shape:
 * background task completion notices, notices of stopping a background agent, and messages from channels, Slack, web fetch results, other sessions,
 * subagents, and teammates. Observed as arriving in Claude Code 2.1.270 (completion notices, stop notices, and messages exist in local transcripts).
 * The desktop app's side-session and CI monitor events (app 6.28899.6) arrive behind its own system-reminder blocks; those blocks are removed first (withoutHost),
 * and a prompt with nothing after them is not yours.
 * **Shapes not listed are recorded as your messages** (a prompt fired by `/loop` arrives as bare text and cannot be dropped).
 * When the version goes up, check hook input and transcripts again.
 * **Dropped by how they start.** Dropping a message you started with wrapper or notice wording beats mistaking machine text for yours
 * (some notices carry text after the closing tag. Across all local transcripts, none of your 830 inputs were dropped and all 227 marked notices and
 * messages were). Wording is dropped only when it matches up to the delimiter (`:` or `.`).
 */
const INJECTED = [
  /^<(?:task-notification|channel|cross-session-message|teammate-message|agent-message|slack-ping|slack-tag-message|fetched-web-content|remote-review|remote-review-progress|side-sessions-event|ci-monitor-event)[\s>]/,
  /^(?:\d+ background agents were stopped by the user:|Background agent ".*" was stopped by the user\.)/,
  /^(?:Another Claude|A peer) session sent a message(?: while you were working)?:/,
  // The desktop app's own template (6.28899.6) opening a session another session started: the task after it is that session's words
  /^Background \(from the session that started this one\):\n/,
];

/**
 * The words of a prompt the owner typed: without the host's reminders before them, or "" when nothing the owner wrote is left. Recording
 * a live prompt and bringing up records for it both go through here, so neither takes a notice or another agent's message for the owner's.
 */
export function ownerWords(prompt: string): string {
  const rest = withoutHost(prompt);
  // A reminder quoting its own closing tag ends early there. Its tail must not pass as the owner's words, so the whole prompt is dropped
  if (rest !== prompt && rest.includes("</system-reminder>")) return "";
  const words = rest.trimStart();
  return INJECTED.some((r) => r.test(words)) ? "" : words;
}

/**
 * The second half of message and response ids. **One turn id can carry several messages and responses** — messages typed while working arrive
 * with the running turn's id (143 of 148 in transcripts), and turns started by messages from other sessions reuse the previous turn's id
 * (all 127). Ids from the turn id alone collide on the unique constraint, and the later one is silently dropped.
 * **Built from the masked body** (building from the unmasked body would let weak keys be brute-forced by matching the masked body). The same
 * input arriving twice is one row. The same text twice in one turn (a repeated addition or response) has one id too, so the database
 * refuses the repeat when it carries another time.
 */
const digest = (s: string): string => sha256(s).toString("hex").slice(0, 16);

/**
 * The answers you chose in AskUserQuestion, and notes added to them. The questions are the model's words and are recorded as its message; only the answers are yours.
 * tool_response is `{ questions, answers: {question: answer}, annotations: {question: { notes }} }` (confirmed in real transcripts).
 * **Answers come only from tool_response.** tool_input is written by the model, so its values are never taken as your answers.
 */
export function answersOf(input: HookInput): { questions: string; answers: string } | null {
  const response = input.tool_response as
    | { answers?: Record<string, unknown>; annotations?: Record<string, { notes?: unknown }> }
    | undefined;
  const answers = response?.answers;
  if (!answers || typeof answers !== "object") return null;
  const pairs = Object.entries(answers);
  if (!pairs.length) return null;
  return {
    questions: pairs.map(([q], i) => `Q${i + 1}: ${q}`).join("\n\n"),
    answers: pairs
      .map(([q, a], i) => {
        const notes = response?.annotations?.[q]?.notes;
        const memo = typeof notes === "string" && notes.trim() ? `\nNotes: ${notes.trim()}` : "";
        return `A${i + 1}: ${Array.isArray(a) ? a.join(" / ") : String(a)}${memo}`;
      })
      .join("\n\n"),
  };
}

/**
 * The notice shown to you at session start when recording has stopped. **The queue never keeps growing silently.**
 * One of: no database, sends keep failing, or records the database rejected.
 */
export function captureNotice(file: string = dbFile()): string | null {
  if (!fs.existsSync(file))
    return panel(
      "sphica: no database yet",
      // Without a remote or a name given at init, a directory has no project to queue for
      [
        file,
        `Conversations in repositories with a remote wait in the queue${neverCreated(file) ? ` for up to ${HOLD_DAYS} days and ${HOLD_MAX.toLocaleString("en-US")} records` : ""}`,
      ],
      `Create it with ${skill("init")}`,
    );
  const s = readState();
  if (s.unreadable)
    return panel(
      "sphica: cannot read the recording queue",
      [spoolDir(), s.unreadable],
      `Check with ${skill("doctor")}`,
    );
  if (s.stuck)
    return panel(
      "sphica: cannot send recordings",
      [`${s.pending} pending / failed: ${plain(s.stuck.slice(0, 120))}`],
      `Check with ${skill("doctor")}`,
    );
  if (s.rejected)
    return panel(
      `sphica: the database rejected ${plural(s.rejected, "record")}`,
      // Paths go in the box lines: a newline in HOME must not forge a line outside the box.
      [rejectedDir(), `Move them back to ${spoolDir()} to resend`],
      `Fix them first, then check with ${skill("doctor")}`,
    );
  return null;
}

/** Repositories the owner was told about. In Sphica's own directory: the system empties the temporary one, and the notice would come back */
const toldDir = (): string => path.join(sphicaHome(), "told");

/** Whether the database holds the project. Unreadable counts as held: a notice that may be wrong is not worth giving */
async function isRegistered(key: string): Promise<boolean> {
  let db: ReturnType<typeof openWriter> | undefined;
  try {
    db = openWriter("capture");
    return (await projectId(db, key)) !== null;
  } catch {
    return true;
  } finally {
    await db?.destroy();
  }
}

/**
 * The notice, once per repository, that a repository is not registered. Recordings alone do not show it: those held before the
 * repository was registered stay until the next send.
 */
async function unregisteredNotice(cwd: string, run: HookRun): Promise<string | null> {
  const names = listQueue(unregisteredDir()).files ?? [];
  if (!names.length) return null;
  const place = identify(cwd, run);
  if (!place || marked("unregistered", place.key, toldDir())) return null;
  const waiting = names.filter((name) => {
    try {
      const { project } = JSON.parse(fs.readFileSync(path.join(unregisteredDir(), name), "utf8"));
      return typeof project === "string" && normalizeKey(project) === place.key;
    } catch {
      return false; // sent or dropped since listed, or unreadable, which doctor shows
    }
  }).length;
  if (!waiting || (await isRegistered(place.key))) return null;
  if (!markOnce("unregistered", place.key, toldDir())) return null;
  return panel(
    "sphica: this repository is not registered",
    [
      `${plural(waiting, "recording")} of its sessions ${waiting === 1 ? "waits" : "wait"}, and Sphica shows no past records here`,
      `They are dropped after ${HOLD_DAYS} days, or sooner when more than ${HOLD_MAX.toLocaleString("en-US")} wait over all unregistered repositories`,
    ],
    `Keep them with ${skill("init")}. This is said once for each repository`,
  );
}

/**
 * Where the working tree stood when a turn began: one file per turn, numbered by `seq`, never touched by another turn's hooks because
 * hooks run out of order. The rules and the gaps left open are in the knowledge-schema Skill ("Status edits and turn starts").
 */
type Start = {
  head: string | null;
  entries: Record<string, string> | null;
  running: boolean;
  turn: string;
  seq: number | null;
};

export const turnDir = (host: Host, session: string): string =>
  path.join(baselineDir(), digest(`${host}\0${session}`));
const startFile = (dir: string, turn: string): string => path.join(dir, `${digest(turn)}.json`);

const isStart = (v: unknown): v is Start => {
  const s = v as Start;
  return (
    !!s &&
    typeof s === "object" &&
    typeof s.turn === "string" &&
    typeof s.running === "boolean" &&
    (s.seq === null || Number.isSafeInteger(s.seq)) &&
    (s.entries === null || (typeof s.entries === "object" && !Array.isArray(s.entries))) &&
    (s.head === null || typeof s.head === "string")
  );
};

function readStart(file: string): Start | null {
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    return isStart(s) ? s : null;
  } catch {
    return null;
  }
}

/** Every starting point of a session, or null when one of them cannot be read. Temporary files start with a dot. */
function readStarts(dir: string): Start[] | null {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? [] : null;
  }
  const starts: Start[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const s = readStart(path.join(dir, name));
    if (!s) return null;
    starts.push(s);
  }
  return starts;
}

/** The turn with the highest number, or null when that cannot be told (an unreadable or unnumbered start, or a tie). */
function newestTurn(starts: Start[] | null): string | null {
  if (!starts?.length || starts.some((s) => s.seq === null)) return null;
  const top = Math.max(...starts.map((s) => s.seq as number));
  const at = starts.filter((s) => s.seq === top);
  return at.length === 1 ? (at[0]?.turn ?? null) : null;
}

function writeStart(dir: string, s: Start, file = startFile(dir, s.turn)): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Takes a turn's starting point and returns the step that saves it, or null when the turn is already running (a message typed while
 * it works). Split in two so tests can run another turn's hooks in between. A failed snapshot still saves the turn as the newest.
 */
export async function openTurn(
  dir: string,
  turn: string,
  root: string,
  run: HookRun = quietRun(GIT_TIME),
): Promise<(() => void) | null> {
  if (readStart(startFile(dir, turn))?.running) return null;
  const starts = readStarts(dir);
  const seq =
    starts && !starts.some((s) => s.seq === null)
      ? Math.max(0, ...starts.map((s) => s.seq as number)) + 1
      : null;
  const now = await snapshot(root, run);
  return () =>
    writeStart(dir, { head: now?.head ?? null, entries: now?.entries ?? null, running: true, turn, seq });
}

/**
 * Takes a turn's end snapshot and returns the step that gives the paths changed since its start (null: nothing to compare against).
 * The step reads the starts again after the snapshot, since a newer turn that began before it may have edits in the snapshot.
 */
export async function closeTurn(
  dir: string,
  turn: string,
  root: string,
  run: HookRun = quietRun(GIT_TIME),
): Promise<(() => string[]) | null> {
  const own = readStart(startFile(dir, turn));
  if (!own?.entries) return null;
  const before = { head: own.head, entries: own.entries };
  const now = await snapshot(root, run);
  return () => {
    // A prompt that reused the id while this Stop ran saved a new start: leave it, and its turn, alone
    if (
      newestTurn(readStarts(dir)) !== turn ||
      JSON.stringify(readStart(startFile(dir, turn))) !== JSON.stringify(own)
    )
      return [];
    // A failed snapshot keeps the start, so a Stop that follows in the same turn still compares from it
    writeStart(dir, { ...own, ...now, running: false });
    return now ? changed(root, before, now, run) : [];
  };
}

/** Ends a turn without looking at the tree (Codex's interrupt is cut off after at most 3 seconds). Nothing follows it to compare. */
function stopTurn(dir: string, turn: string): void {
  const own = readStart(startFile(dir, turn));
  if (own?.entries || own?.running) writeStart(dir, { ...own, head: null, entries: null, running: false });
}

/**
 * Drops a session's starting points once every one of them is older than HOLD_DAYS, never some of them: removing one while a hook
 * of that session is between reading and writing could leave an older turn as the newest.
 */
function pruneBaselines(): void {
  const cutoff = Date.now() - HOLD_DAYS * 24 * 60 * 60 * 1000;
  const fresh = (file: string) =>
    (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) >= cutoff;
  let names: string[];
  try {
    names = fs.readdirSync(baselineDir());
  } catch {
    return; // not there yet
  }
  for (const name of names) {
    const at = path.join(baselineDir(), name);
    // A single file per session is an older layout no turn reads; a session still on the older hooks may be using it
    if (!fs.statSync(at, { throwIfNoEntry: false })?.isDirectory()) {
      if (!fresh(at)) fs.rmSync(at, { force: true });
    } else {
      // An empty directory may be a session writing its first start
      const files = fs.readdirSync(at);
      if (files.length && !files.some((f) => fresh(path.join(at, f))))
        fs.rmSync(at, { recursive: true, force: true });
    }
  }
}

/** A starting point that cannot be read, written, or pruned costs only status edits, never the turn's messages, the send, or the notice. */
function attempt<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** attempt for a step that waits on git */
async function attemptAsync<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

/**
 * Whose turn a hook call is. Codex sends the same input for a person's own thread and for a child thread without an agent id (its
 * built-in review, whose prompt can carry a commit subject anyone wrote), so there the session log must say it is the session's own
 * thread; a log that does not say either way leaves the turn unconfirmed, and nothing of it is recorded as the owner's.
 */
function whoseTurn(host: Host, input: HookInput): "owner" | "other" | "unconfirmed" {
  if (!isOwnerTurn(input, undefined, undefined, host === "codex" ? process.env.CODEX_THREAD_ID : undefined))
    return "other";
  if (host !== "codex") return "owner";
  const thread = codexThread(input);
  if (ownThread(input, thread)) return "owner";
  return childThread(input, thread) === null ? "unconfirmed" : "other";
}

/**
 * Told once per session: without it, a Codex session Sphica cannot confirm as the owner's shows only as history that is missing later.
 * A session started with --ephemeral names no log at all, and its own prompts look the same as its review's.
 */
const unconfirmed = (input: HookInput): string | null =>
  !markOnce("unconfirmed", `codex\0${input.session_id}`)
    ? null
    : typeof input.transcript_path === "string"
      ? panel(
          "sphica: this Codex session is not recorded",
          ["Its session log does not show that these messages are yours"],
          "Update Sphica and Codex; if it stays, report it",
        )
      : panel(
          "sphica: this Codex session is not recorded",
          [
            "Codex named no session log (as with --ephemeral), so Sphica cannot confirm these messages are yours",
          ],
          "To record a session, start Codex without --ephemeral",
        );

/** The fields every queued record of one turn shares */
export type TurnBase = Pick<Spooled, "v" | "host" | "session" | "project" | "branch" | "turn">;

/** A message record as capture queues it, or null for an empty body. The import of past sessions builds its ids the same way */
export function messageOf(
  base: TurnBase,
  key: string,
  speaker: "owner" | "assistant",
  raw: string,
  at: string,
): Extract<Spooled, { kind: "message" }> | null {
  const kept = fit(clean(raw).trim());
  if (!kept.body.trim()) return null;
  return { ...base, at, kind: "message", id: `${key}:${digest(kept.body)}`, speaker, ...kept };
}

/**
 * The records of one AskUserQuestion: its questions as the reply's and the answers as the owner's, keyed by the tool use. The questions are
 * a millisecond before the answers, so they read first whatever order the spool files are sent in. The import builds them the same way
 */
export function askedOf(
  base: TurnBase,
  input: Pick<HookInput, "tool_response">,
  toolUse: string,
  at: string,
): Extract<Spooled, { kind: "message" }>[] {
  const said = answersOf(input);
  if (!said) return [];
  const id = `${base.turn}:ask:${toolUse}`;
  return [
    messageOf(base, `${id}:q`, "assistant", said.questions, new Date(Date.parse(at) - 1).toISOString()),
    messageOf(base, id, "owner", said.answers, at),
  ].filter((r) => r !== null);
}

/** One hook call. Whatever happens, work is never stopped (callers catch exceptions). */
export async function onHook(
  host: Host,
  input: HookInput,
  run: HookRun = quietRun(GIT_TIME),
): Promise<{ flush: boolean; notice?: string | null }> {
  const event = input.hook_event_name;
  const whose = whoseTurn(host, input);
  // Said on a prompt only: the other events of the same session would say it again
  if (whose !== "owner")
    return {
      flush: false,
      notice: whose === "unconfirmed" && event === "UserPromptSubmit" ? unconfirmed(input) : null,
    };
  if (event === "SessionStart") {
    // Pass this session's id on to children the agent starts from Bash.
    const file = process.env.CLAUDE_ENV_FILE;
    if (file && input.session_id && /^[A-Za-z0-9_-]+$/.test(input.session_id)) {
      fs.appendFileSync(file, `export SPHICA_PARENT_SESSION=${input.session_id}\n`);
    }
    // No starting point here: at startup this runs in the background and may finish after the first prompt's, and after a compaction
    // the running turn keeps its own.
    attempt(pruneBaselines);
    // A codex exec run shows its notice to nobody, and it is said only once
    const unseen = host === "codex" && codexThread(input)?.originator === "codex_exec";
    return {
      flush: false,
      notice: captureNotice() ?? (unseen ? null : await unregisteredNotice(input.cwd ?? process.cwd(), run)),
    };
  }
  // Interrupt is cut off after at most 3 seconds. No new records are made, so only the queue is sent without checking git or the project.
  if (event === "Interrupt") {
    const turn = input.prompt_id ?? input.turn_id;
    if (turn) attempt(() => stopTurn(turnDir(host, String(input.session_id)), turn));
    return { flush: true };
  }
  const place = identify(input.cwd ?? process.cwd(), run);
  if (!place) return { flush: false };
  run.step("queue");
  const turn = input.prompt_id ?? input.turn_id;
  if (!turn) return { flush: false };
  const at = new Date().toISOString();
  const base = {
    v: 2 as const,
    host,
    session: String(input.session_id),
    // The key as the remote is written: a database whose keys are not normalized yet finds its project by it, a normalized one through normalizeKey
    project: place.legacyKey,
    branch: branchOf(place.root),
    turn,
    at,
  };
  const say = (key: string, speaker: "owner" | "assistant", raw: string, when = at) => {
    const record = messageOf(base, key, speaker, raw, when);
    if (record) spool(record);
  };

  const dir = turnDir(host, base.session);
  if (event === "UserPromptSubmit" && input.prompt) {
    const prompt = ownerWords(input.prompt);
    if (prompt) say(`${turn}:owner`, "owner", prompt);
  }
  // Any prompt, a notice too, starts a turn unless its turn is already running. Between turns, the owner's own edits are not the turn's.
  // After the message is queued: a slow git status past its deadline must not cost the owner's words.
  if (event === "UserPromptSubmit")
    await attemptAsync(async () => (await openTurn(dir, turn, place.root, run))?.());
  if (event === "Stop") {
    if (input.last_assistant_message) say(`${turn}:assistant`, "assistant", input.last_assistant_message);
    // A turn whose start snapshot failed has nothing to compare, but still ends here so a reused id snapshots again
    const paths = await attemptAsync(async () => {
      const finish = await closeTurn(dir, turn, place.root, run);
      if (finish) return finish();
      stopTurn(dir, turn);
      return [];
    });
    for (const p of paths ?? []) spool({ ...base, kind: "edit", event: null, path: p, via: "status" });
    return { flush: true };
  }
  if (event === "PostToolUse") {
    const tool = input.tool_name ?? "";
    const ti = input.tool_input ?? {};
    if (tool === "AskUserQuestion") {
      for (const r of askedOf(base, input, input.tool_use_id ?? at, at)) spool(r);
      return { flush: false };
    }
    // Read files are not recorded. They still arrive from hook settings written by older installs.
    if (tool === "Read") return { flush: false };
    const cwd = input.cwd ?? place.root;
    const files = (
      tool === "apply_patch"
        ? patchPaths(String(ti.command ?? ""))
        : [ti.file_path, ti.notebook_path].filter((p): p is string => typeof p === "string")
    ).flatMap((p) => relativeTo(place.root, p, cwd) ?? []);
    for (const p of files)
      spool({ ...base, kind: "edit", event: input.tool_use_id ?? null, path: p, via: "tool" });
  }
  return { flush: false };
}

/** pruned is the last time held records expired and how many: kept until a later prune removes some, so doctor can show it */
type State = {
  flushedAt?: string;
  error?: string | null;
  deferred?: number;
  pruned?: { at: string; count: number };
};

/** The state file, each field read with a type check (so doctor and the SessionStart warning survive it being edited from outside). */
function readStateFile(): State {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    if (parsed && typeof parsed === "object") raw = parsed as Record<string, unknown>;
  } catch {
    // Not sent yet, or half-written and unreadable
  }
  const p = raw.pruned as { at?: unknown; count?: unknown } | undefined;
  return {
    flushedAt: typeof raw.flushedAt === "string" ? raw.flushedAt : undefined,
    // error is a string on send failure and null on success. An empty reason still counts as a failure.
    error: typeof raw.error === "string" ? raw.error || "unknown failure" : null,
    deferred: typeof raw.deferred === "number" ? raw.deferred : undefined,
    pruned:
      p && typeof p.at === "string" && typeof p.count === "number" ? { at: p.at, count: p.count } : undefined,
  };
}

function writeState(s: State): void {
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ ...s, pruned: s.pruned ?? readStateFile().pruned }));
  } catch {
    // Recording continues even if the state cannot be written
  }
}

/**
 * The queue and send state. `stuck` is the last failure when sending is failing, set only while a failure remains and records wait
 * (once the queue empties, the failure is in the past). The session start warning and doctor share this check.
 */
export function readState(): State & {
  pending: number | null;
  rejected: number | null;
  unregistered: number | null;
  /** The error code when the queue itself cannot be read; its counts are then null, never 0 */
  unreadable: string | null;
  stuck: string | null;
} {
  const queue = listQueue(spoolDir());
  const counts = {
    pending: queue.files?.length ?? null,
    rejected: listQueue(rejectedDir()).files?.length ?? null,
    unregistered: listQueue(unregisteredDir()).files?.length ?? null,
  };
  const state = readStateFile();
  const stuck = state.error && (counts.pending ?? 0) > 0 ? state.error : null;
  return { ...state, ...counts, unreadable: queue.code, stuck };
}

/** A queue directory's records and its dot-named temporary files. A directory not made yet is empty; one that cannot be read is null. */
function listQueue(dir: string): { files: string[] | null; temp: string[]; code: string | null } {
  try {
    const names = fs.readdirSync(dir);
    return {
      files: names.filter((f) => f.endsWith(".json") && !f.startsWith(".")),
      temp: names.filter((f) => f.endsWith(".json") && f.startsWith(".")),
      code: null,
    };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "unknown";
    return code === "ENOENT" ? { files: [], temp: [], code: null } : { files: null, temp: [], code };
  }
}

/** A temporary file younger than this may be a write still going on, so only older ones count as left behind. */
const TEMP_AGE_MS = 60_000;
const REASON = /^[a-z]+(-[a-z]+)?(:[A-Z]+)?$/;

type DirReport = {
  files: number | null;
  code: string | null;
  temp: { count: number; oldestMs: number; bytes: number };
};

/**
 * What doctor shows of the queue: each directory's records and temporary files left behind, why records were set aside, the held
 * recordings by project, the observations waiting to be resent, and the last prune. Reads every held file, so only doctor calls it.
 */
export function queueReport(now: number = Date.now()) {
  const dirs = {
    queue: spoolDir(),
    calls: callsDir(),
    rejected: rejectedDir(),
    unregistered: unregisteredDir(),
    callsRejected: callsRejectedDir(),
  };
  const listed = Object.fromEntries(Object.entries(dirs).map(([k, d]) => [k, listQueue(d)])) as Record<
    keyof typeof dirs,
    ReturnType<typeof listQueue>
  >;
  const report = (k: keyof typeof dirs): DirReport => {
    const temp = { count: 0, oldestMs: 0, bytes: 0 };
    for (const name of listed[k].temp)
      try {
        const st = fs.statSync(path.join(dirs[k], name));
        const age = now - st.mtimeMs;
        if (age < TEMP_AGE_MS) continue;
        temp.count++;
        temp.bytes += st.size;
        temp.oldestMs = Math.max(temp.oldestMs, age);
      } catch {
        // gone since listed
      }
    return { files: listed[k].files?.length ?? null, code: listed[k].code, temp };
  };
  const reasons = (k: "rejected" | "callsRejected") => {
    const out: Record<string, number> = {};
    for (const name of listed[k].files ?? []) {
      let why = "unknown";
      try {
        const text = fs.readFileSync(path.join(dirs[k], `${name}.reason`), "utf8");
        if (REASON.test(text)) why = text;
      } catch {
        // set aside before reasons were kept, or the reason could not be written
      }
      out[why] = (out[why] ?? 0) + 1;
    }
    return out;
  };
  const read = (dir: string, name: string): unknown => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    } catch {
      return null;
    }
  };
  const held = new Map<string, { count: number; oldestMs: number }>();
  for (const name of listed.unregistered.files ?? []) {
    const key = (read(dirs.unregistered, name) as { project?: unknown } | null)?.project;
    const project = typeof key === "string" ? key : "unreadable";
    const age = Math.max(0, now - (Number(name.split("-")[0]) || now));
    const h = held.get(project) ?? { count: 0, oldestMs: 0 };
    held.set(project, { count: h.count + 1, oldestMs: Math.max(h.oldestMs, age) });
  }
  const waiting = new Set<string>();
  for (const name of listed.calls.files ?? []) {
    const o = observation(read(dirs.calls, name));
    if (o) waiting.add(o.toolUse);
  }
  return {
    dirs: Object.fromEntries(Object.keys(dirs).map((k) => [k, report(k as keyof typeof dirs)])) as Record<
      keyof typeof dirs,
      DirReport
    >,
    rejected: reasons("rejected"),
    callsRejected: reasons("callsRejected"),
    held: [...held]
      .map(([project, h]) => ({ project, ...h }))
      .sort((a, b) => a.project.localeCompare(b.project)),
    waiting,
    pruned: readStateFile().pruned,
  };
}

/**
 * Never run two at once. The lock is created exclusively (`wx`) with the holder's pid inside. If it cannot be taken, it reads it and
 * breaks and retakes it once when the holder is gone or it is older than 5 minutes (a send killed when `-p` ends would leave the lock
 * and the next send would silently do nothing; this happened). A lock just created without a pid yet is treated as alive.
 */
function lock(): (() => void) | null {
  const file = path.join(spoolDir(), ".lock");
  fs.mkdirSync(spoolDir(), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 });
      // Remove only its own lock (if it was deemed stale and retaken by another send, that lock is not removed).
      return () => {
        try {
          if (fs.readFileSync(file, "utf8") === String(process.pid)) fs.rmSync(file, { force: true });
        } catch {
          // already gone
        }
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (!st) continue;
    const holder = Number(fs.readFileSync(file, "utf8") || 0);
    const fresh = Date.now() - st.mtimeMs < 5 * 60_000;
    const alive = (() => {
      if (holder <= 0) return fresh; // half-written
      try {
        return process.kill(holder, 0);
      } catch {
        return false;
      }
    })();
    if (alive && fresh) return null;
    fs.rmSync(file, { force: true });
  }
  return null;
}

const BATCH = 500;
/** How long one send keeps going. Checked only between batches, so a batch can run past it (SQLite's busy wait, the one-by-one resend). */
const FLUSH_BUDGET_MS = 30_000; // the detached send; far under the 5-minute stale lock
export const TOOL_FLUSH_BUDGET_MS = 2_000; // sends an MCP tool waits for
// Keep the number of variables per statement well below SQLite's limit (32,766). Messages have 11 columns.
const ROWS = 1000;
export const chunks = <T>(xs: T[], n = ROWS): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

/**
 * The project each spooled key names: the key itself, else the only project whose key normalizes as it does. Two such projects (a split
 * not migrated yet) leave the record held, since writing into either could keep the migration from merging them. Looked up inside the
 * write's transaction, so a migration that removes or renames a project cannot come between the lookup and the write.
 */
async function projectsOf(trx: Kysely<DB>, keys: string[]): Promise<Map<string, number>> {
  if (!keys.length) return new Map();
  const all = await trx.selectFrom("project").select(["id", "key"]).execute();
  const exact = new Map(all.map((p) => [p.key, p.id]));
  const normal = Map.groupBy(all, (p) => normalizeKey(p.key));
  const found = new Map<string, number>();
  for (const k of keys) {
    const same = normal.get(normalizeKey(k));
    const id = exact.get(k) ?? (same?.length === 1 ? same[0]?.id : undefined);
    if (id !== undefined) found.set(k, id);
  }
  return found;
}

export async function write(
  db: Kysely<DB>,
  batch: Spooled[],
): Promise<{ sent: number; strayed: Set<Spooled> }> {
  return inTransaction(db, async (trx) => {
    const projects = await projectsOf(
      trx,
      batch.map((r) => r.project),
    );
    const sessions = new Map<
      string,
      { project: number; host: Host; session: string; branch: string | null; at: string }
    >();
    for (const r of batch) {
      const p = projects.get(r.project);
      if (p === undefined) continue;
      const id = sessionId(p, r.host, r.session);
      const prev = sessions.get(id);
      if (!prev || Date.parse(r.at) < Date.parse(prev.at))
        sessions.set(id, { project: p, host: r.host, session: r.session, branch: r.branch, at: r.at });
    }
    for (const part of chunks([...sessions]))
      await trx
        .insertInto("capture_session")
        .values(
          part.map(([id, v]) => ({
            id,
            project_id: v.project,
            host: v.host,
            external_id: v.session,
            branch: v.branch,
            started_at: iso(v.at),
          })),
        )
        .execute();
    const messages = batch.flatMap((m) => {
      const p = m.kind === "message" ? projects.get(m.project) : undefined;
      if (m.kind !== "message" || p === undefined) return [];
      return [{ m, session: sessionId(p, m.host, m.session) }];
    });
    const present = async () => {
      let n = 0;
      for (const part of chunks(messages))
        for (const [session, ids] of Map.groupBy(part, (x) => x.session))
          n += (
            await trx
              .selectFrom("source")
              .select("id")
              .where("kind", "=", "session_message")
              .where("session_id", "=", session)
              .where(
                "external_id",
                "in",
                ids.map((x) => x.m.id),
              )
              .execute()
          ).length;
      return n;
    };
    const before = await present();
    const now = iso(Date.now());
    for (const part of chunks(messages))
      await trx
        .insertInto("capture_message")
        .values(
          part.map((x) => ({
            external_id: x.m.id,
            session_id: x.session,
            turn_id: x.m.turn,
            speaker: x.m.speaker,
            created_at: iso(x.m.at),
            captured_at: now,
            text: x.m.body,
            truncated: x.m.truncated ? 1 : 0,
            redacted: x.m.redacted ? 1 : 0,
            original_bytes: x.m.originalBytes,
            content_hash: sha256(x.m.body),
          })),
        )
        .execute();
    const after = await present();
    const edits = batch.flatMap((r) => {
      const p = r.kind === "edit" ? projects.get(r.project) : undefined;
      if (r.kind !== "edit" || p === undefined) return [];
      return [
        {
          session_id: sessionId(p, r.host, r.session),
          turn_id: r.turn,
          tool_event_id: r.event,
          path: r.path,
          via: r.via,
          observed_at: iso(r.at),
        },
      ];
    });
    for (const part of chunks(edits)) await trx.insertInto("capture_edit").values(part).execute();
    return { sent: after - before, strayed: new Set(batch.filter((r) => !projects.has(r.project))) };
  });
}

/**
 * Whether the record itself caused the failure. What SQLite rejected by constraint, type, or size (CONSTRAINT / MISMATCH / TOOBIG / RANGE)
 * fails the same way when resent. Lock, I/O, and file failures resend the whole batch.
 */
const REJECTED = new Set([18, 19, 20, 25]);
const rejected = (e: unknown): boolean => REJECTED.has(sqliteCode(e) ?? -1);

/** Queued records in `from`, oldest first (names start with the time they were stored). */
export const queued = (from: string): { name: string; from: string }[] => {
  try {
    return fs
      .readdirSync(from)
      .filter((f) => f.endsWith(".json") && !f.startsWith("."))
      .sort()
      .map((name) => ({ name, from }));
  } catch {
    return []; // not there yet
  }
};

const CODE_NAMES: Record<number, string> = { 18: "TOOBIG", 19: "CONSTRAINT", 20: "MISMATCH", 25: "RANGE" };

/** Moves a queued file into dir with a short reason beside it: a code, never the record's text or an error message. */
function setAside(from: string, name: string, dir: string, reason: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.renameSync(path.join(from, name), path.join(dir, name));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return; // a concurrent send moved it first
    throw e;
  }
  try {
    fs.writeFileSync(path.join(dir, `${name}.reason`), reason, { mode: 0o600 });
  } catch {
    // Without its reason doctor shows it as unknown; the record itself is kept
  }
}

/**
 * Sends one batch. Records of unregistered projects are moved to unregistered/, records the database rejects to rejected/, the rest deleted.
 * **One invalid record never stops later records.** When the batch fails on a bad value it resends one by one.
 */
async function sendBatch(
  db: Kysely<DB>,
  names: { name: string; from: string }[],
): Promise<{ sent: number; rejected: number }> {
  const held = unregisteredDir();
  const records: { name: string; from: string; r: Spooled }[] = [];
  for (const { name, from } of names) {
    let raw: unknown;
    let r: Spooled | null;
    try {
      raw = JSON.parse(fs.readFileSync(path.join(from, name), "utf8"));
    } catch {
      // Set aside for the owner to see, never deleted
      setAside(from, name, rejectedDir(), "unreadable");
      continue;
    }
    try {
      r = current(raw);
    } catch {
      setAside(
        from,
        name,
        rejectedDir(),
        typeof (raw as { project?: unknown })?.project === "string" ? "version" : "no-project",
      );
      continue;
    }
    if (r) records.push({ name, from, r });
    else fs.rmSync(path.join(from, name), { force: true }); // a v:1 read record: reads are not kept
  }
  let sent = 0;
  let strayed: typeof records = [];
  const bad: ((typeof records)[number] & { why: string })[] = [];
  try {
    const out = await write(
      db,
      records.map((x) => x.r),
    );
    sent = out.sent;
    strayed = records.filter((x) => out.strayed.has(x.r));
  } catch (e) {
    if (!rejected(e)) throw e;
    // One at a time, each looking its project up again: the failed batch's lookup was rolled back with it
    for (const x of records) {
      try {
        const out = await write(db, [x.r]);
        sent += out.sent;
        if (out.strayed.size) strayed.push(x);
      } catch (e2) {
        if (!rejected(e2)) throw e2;
        bad.push({ ...x, why: `sqlite:${CODE_NAMES[sqliteCode(e2) ?? -1] ?? "unknown"}` });
      }
    }
  }
  for (const x of bad) setAside(x.from, x.name, rejectedDir(), x.why);
  if (strayed.length) {
    fs.mkdirSync(held, { recursive: true, mode: 0o700 });
    for (const x of strayed) {
      if (x.from === held) continue; // already set aside
      try {
        fs.renameSync(path.join(x.from, x.name), path.join(held, x.name));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; // a concurrent send moved it first
      }
    }
  }
  const moved = new Set([...bad, ...strayed].map((x) => x.name));
  for (const x of records) if (!moved.has(x.name)) fs.rmSync(path.join(x.from, x.name), { force: true });
  return { sent, rejected: bad.length };
}

/**
 * Writes one batch of observations from calls/, removing each file only after the database has it. Only content that can never be written
 * is set aside; a file that cannot be read, moved, or removed stays for the next send. False when the database itself failed (an older
 * revision without the view, a busy lock): the rest stay too, and the send goes on to the queue.
 */
async function sendObservations(db: Kysely<DB>, names: { name: string; from: string }[]): Promise<boolean> {
  // One that cannot be moved either stays in calls/, so the next send tries it again
  const aside = (name: string, why: string) => {
    try {
      setAside(callsDir(), name, callsRejectedDir(), why);
    } catch {
      // left where it is
    }
  };
  const rows: { name: string; o: Observation }[] = [];
  for (const { name, from } of names) {
    let text: string;
    try {
      text = fs.readFileSync(path.join(from, name), "utf8");
    } catch {
      // Gone (its hook wrote it and removed it) or not readable now
      continue;
    }
    let o: Observation | null = null;
    let why = "unreadable";
    try {
      o = observation(JSON.parse(text));
      why = "shape";
    } catch {
      // not JSON
    }
    if (o) rows.push({ name, o });
    else aside(name, why);
  }
  if (!rows.length) return true;
  const insert = (part: typeof rows) =>
    db
      .insertInto("capture_tool_call")
      .values(part.map((x) => observationRow(x.o)))
      .execute();
  const bad = new Map<string, string>();
  try {
    await insert(rows);
  } catch (e) {
    if (!rejected(e)) return false;
    for (const x of rows)
      try {
        await insert([x]);
      } catch (e2) {
        if (!rejected(e2)) return false;
        bad.set(x.name, `sqlite:${CODE_NAMES[sqliteCode(e2) ?? -1] ?? "unknown"}`);
      }
  }
  for (const x of rows) {
    const why = bad.get(x.name);
    if (why) aside(x.name, why);
    else
      try {
        fs.rmSync(path.join(callsDir(), x.name), { force: true });
      } catch {
        // Written already: the next send writes it again, which adds nothing
      }
  }
  return true;
}

/**
 * Sends the queue to the database. **The connection is capture, and this only adds rows.** Sending the same thing twice adds no rows.
 * Records of unregistered projects are held (only projects registered with init are recorded); the first lock hold looks at
 * the held records and then the kept record tool observations present when it starts once, so they never take the place of queued records. The queue is then sent in batches
 * until it is empty or `budgetMs` is spent, at least one batch of it per call. A send that finds the lock taken waits for it within its budget,
 * and after unlocking a send looks at the queue again, so a holder that runs out of time does not leave records behind.
 * Failures such as a lost connection keep the batch queued for the next send.
 *
 * sent is the number of new messages (resent ones are not counted), deferred the held records left. busy means the lock never came free.
 */
export async function flush(
  file: string = dbFile(),
  budgetMs: number = FLUSH_BUDGET_MS,
): Promise<{ sent: number; deferred: number; rejected: number; busy?: boolean }> {
  const deadline = Date.now() + budgetMs;
  const dir = spoolDir();
  const held = unregisteredDir();
  const total = { sent: 0, deferred: 0, rejected: 0 };
  let batches = 0;
  let queueBatches = 0;
  // Summed over every lock hold of this send, so a later hold's state never undercounts an earlier hold's prune
  let removed = 0;
  const pruned = () => (removed ? { at: new Date().toISOString(), count: removed } : undefined);
  for (let first = true; ; first = false) {
    let unlock = lock();
    while (!unlock && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
      if (Date.now() < deadline) unlock = lock();
    }
    if (!unlock) return first ? { ...total, busy: true } : total;
    let client: Kysely<DB> | null = null;
    const send = async (names: { name: string; from: string }[]) => {
      // Checks the generation only (db-write.ts): a revision change within a generation never stops recording.
      client ??= openWriter("capture", file);
      const r = await sendBatch(client, names);
      total.sent += r.sent;
      total.rejected += r.rejected;
      batches++;
    };
    const late = () => batches > 0 && Date.now() >= deadline;
    const sentBefore = batches;
    try {
      if (first) {
        // Expired held records are dropped before they could be sent. Records held during this send are not in the list.
        prune(held, () => removed++);
        // Nothing can be sent until init, which may never come
        if (neverCreated(file)) prune(dir, () => removed++);
        for (const part of chunks(queued(held), BATCH)) {
          if (late()) break;
          await send(part);
        }
        for (const part of chunks(queued(callsDir()), BATCH)) {
          if (late()) break;
          client ??= openWriter("capture", file);
          if (!(await sendObservations(client, part))) break;
          batches++;
        }
      }
      while (queueBatches === 0 || !late()) {
        const part = queued(dir).slice(0, BATCH);
        if (part.length === 0) break;
        await send(part);
        queueBatches++;
      }
      prune(held, () => removed++);
      total.deferred = queued(held).length;
      // Written before unlocking, so it never overwrites the state of a send that ran after this one. With nothing sent, the last send time stays.
      if (batches > sentBefore)
        writeState({
          flushedAt: new Date().toISOString(),
          error: null,
          deferred: total.deferred,
          pruned: pruned(),
        });
      else if (removed) writeState({ ...readStateFile(), pruned: pruned() });
    } catch (e) {
      writeState({ flushedAt: new Date().toISOString(), error: reason(e).slice(0, 300), pruned: pruned() });
      throw e;
    } finally {
      await (client as Kysely<DB> | null)?.destroy().catch(() => {});
      unlock();
    }
    if (Date.now() >= deadline || queued(dir).length === 0) return total;
  }
}

/** Reads hook input. Converting chunk by chunk garbles multibyte characters split at the boundary, so it is read as text. */
export async function readInput(stream: NodeJS.ReadableStream): Promise<HookInput> {
  stream.setEncoding("utf8");
  let raw = "";
  for await (const chunk of stream) raw += chunk;
  return JSON.parse(raw || "{}") as HookInput;
}

/** Claude Code's names for the record server's tools */
const RECORD_TOOLS = "mcp__plugin_sphica_record__";
/** How long the record tools' hook waits for a save holding the lock. The tool waits too, so this stays under the hook's timeout */
const OBSERVE_WAIT_MS = 5000;

/** A host's id or short name: anything else is never stored as sent */
const hostId = (v: unknown) => (typeof v === "string" && /^[\x21-\x7e]{1,200}$/.test(v) ? v : null);

/** A record tool call as the hook saw it: what the hook writes to the database and keeps in calls/ until the database has it. */
export type Observation = {
  v: 1;
  host: "claude-code";
  session: string;
  turn: string | null;
  toolUse: string;
  tool: string;
  owner: 0 | 1;
  at: string;
};
const OBSERVATION_KEYS = ["at", "host", "owner", "session", "tool", "toolUse", "turn", "v"].join();

/**
 * The observation in raw, or null unless it is exactly what the hook writes. Never repaired: a file changed into another valid shape
 * would place a call in a turn the hook never saw. The time is a 4-digit year, as SQLite's date functions read it.
 */
export function observation(raw: unknown): Observation | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).sort().join() !== OBSERVATION_KEYS) return null;
  if (o.v !== 1 || o.host !== "claude-code" || !hostId(o.session) || !hostId(o.toolUse)) return null;
  if (!hostId(o.tool)?.startsWith(RECORD_TOOLS)) return null;
  if (o.turn !== null && !hostId(o.turn)) return null;
  if (o.owner !== 0 && o.owner !== 1) return null;
  const at =
    typeof o.at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(o.at) ? o.at : null;
  if (!at || Number.isNaN(Date.parse(at)) || new Date(at).toISOString() !== at) return null;
  return o as Observation;
}

const observationRow = (o: Observation) => ({
  host: o.host,
  session_external: o.session,
  turn_id: o.turn,
  tool_use_id: o.toolUse,
  tool_name: o.tool,
  owner_turn: o.owner,
  observed_at: o.at,
});

/**
 * Logs a record tool call's session and turn before the tool runs, written straight to the database: the record server joins its own log
 * to this by tool use id, since Claude Code puts no turn in the MCP call. The same observation is kept in calls/ first and removed once
 * written, so one the hook could not write (the lock held past the wait, the hook stopped) is resent by the next send.
 */
export async function observeRecordCall(
  file: string,
  input: HookInput,
  owner: boolean,
  waitMs: number = OBSERVE_WAIT_MS,
): Promise<void> {
  // Out of bounds, the call goes unobserved, so the record server treats it as unplaced and adoption stays off
  const o = observation({
    v: 1,
    host: "claude-code",
    session: hostId(input.session_id),
    turn: hostId(input.prompt_id),
    toolUse: hostId(input.tool_use_id),
    tool: hostId(input.tool_name),
    owner: owner ? 1 : 0,
    at: iso(Date.now()),
  });
  if (!o) return;
  let kept: string | null = null;
  try {
    kept = put(callsDir(), o);
  } catch {
    // Not kept: the write below still goes ahead, so a call the database can take is still observed
  }
  const cap = openWriter("capture", file, waitMs);
  try {
    await cap.insertInto("capture_tool_call").values(observationRow(o)).execute();
  } finally {
    await cap.destroy().catch(() => {});
  }
  if (kept)
    try {
      fs.rmSync(kept, { force: true });
    } catch {
      // Left behind, the next send writes it again, which adds nothing
    }
}

async function main(): Promise<void> {
  if (process.argv[2] === "--flush") {
    await flush();
    return;
  }
  const input = await readInput(process.stdin);
  const host: Host = process.argv[2] === "codex" ? "codex" : "claude-code";
  const time = input.hook_event_name === "SessionStart" ? START_TIME : GIT_TIME;
  const run = startRun("capture", host, input.hook_event_name, time);
  try {
    await record(host, input, run);
  } finally {
    run.end();
  }
}

/** What one hook call does with its input, and the send it starts */
async function record(host: Host, input: HookInput, run: HookRun): Promise<void> {
  if (host === "claude-code" && input.hook_event_name === "PreToolUse") {
    run.step("database");
    await observeRecordCall(dbFile(), input, isOwnerTurn(input));
    return;
  }
  // Stop needs JSON on success. Return it first so a failed recording never breaks the hook contract.
  if (host === "codex" && input.hook_event_name === "Stop") process.stdout.write("{}");
  const { flush: send, notice } = await onHook(host, input, run);
  // systemMessage is a warning you see; it does not enter the model's context.
  if (notice) process.stdout.write(JSON.stringify({ systemMessage: notice }));
  // Sending happens in a process detached from the session. As the hook's own process, the host would kill it at session end
  // (officially so with `-p`), and the last turn would not arrive until the next send. On Windows a detached child opens its own
  // console window unless hidden.
  if (send)
    spawn(process.execPath, [process.argv[1] ?? "", "--flush"], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
}

// Runs only when started as a hook (tests and the CLI use only the functions).
if (process.argv[1] && /capture\.(ts|js)$/.test(process.argv[1])) {
  main().catch(() => {
    // Even if recording fails, work does not stop. Unsent records stay in the queue.
  });
}
