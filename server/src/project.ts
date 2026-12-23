// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Identifies projects.
//
// The key is the normalized git remote (`git:github.com/owner/repo`), so it is the same on every machine.
// Only projects without a remote are mapped to `local:<name>` through a per-machine table (~/.sphica/projects.json).
// Local paths are not stored in the database: they differ per machine, and the project is identified from the directory a command runs in.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { leaves } from "./anchors.ts";
import type { Reads } from "./db.ts";
import { replaceFile, withFileLock } from "./file-lock.ts";
import { originUrl, topLevel, unreadOf } from "./git.ts";
import { type HookRun, leftOf } from "./hook-log.ts";
import { outside } from "./panel.ts";
import { sphicaHome } from "./sqlite.ts";

export type Place = { key: string; root: string; name: string };

// Resolve the location on every call (so tests that replace HOME never touch the real table).
const localFile = (): string => path.join(sphicaHome(), "projects.json");
const LOCAL_KEY = /^[a-z0-9][a-z0-9._-]*$/;

/**
 * Splits a git remote across ssh / https, with or without .git, ports, and credentials. The path keeps the case it was written in, and so
 * does the host of an scp-like or ssh/git remote; the URL parser lowercases an http(s) host.
 * The URL parser splits the authority. Splitting it by hand leaves pieces of a password containing `@` in the key.
 * Capture spools keys in this form so a database whose project keys are not normalized yet finds its project; drop it once capture can no
 * longer write to such a database.
 */
function legacyRemote(url: string | null | undefined): string | null {
  const raw = String(url ?? "").trim();
  if (!raw) return null;
  // scp-like remotes (git@host:path) are not URLs, so handle them first.
  const scp = raw.match(/^(?:[^@/]+@)?([^:/]+):(?!\/)(.+?)(?:\.git)?$/);
  if (scp) return `${scp[1]}/${scp[2]}`;
  try {
    const u = new URL(raw);
    if (!u.hostname) return null;
    const p = u.pathname.replace(/\.git$/, "").replace(/^\/+|\/+$/g, "");
    return p ? `${u.hostname}/${p}` : u.hostname;
  } catch {
    return null;
  }
}

// ASCII only, like SQLite's lower(): the migration and the key triggers fold with it, and any other folding would disagree with them.
const fold = (s: string): string => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

/** Hosts whose owner and repository names are case-insensitive. Any other host may tell two repositories apart by case */
const FOLDED = new Set(["github.com", "gitlab.com", "dev.azure.com"]);

/** One percent-encoding per name: git remotes hold a space as %20 or as typed. A name that does not decode stays as written */
function encoded(name: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(name));
  } catch {
    return name;
  }
}

/**
 * The organization, project, and repository an Azure DevOps remote names, or null for a form not known here. A project that has the
 * repository's name can be left out before `_git`, and `_full` or `_optimized` before the repository picks how it is fetched.
 */
function azureRepo(host: string, rest: string): [string, string, string] | null {
  const parts = rest.split("/");
  if (parts.includes("")) return null;
  const old = /^([^.]+)\.visualstudio\.com$/.exec(host)?.[1];
  const ssh = host === "ssh.dev.azure.com" || old === "vs-ssh";
  if (ssh ? parts.shift() !== "v3" : !old && host !== "dev.azure.com") return null;
  const org = !ssh && old ? old : parts.shift();
  if (!ssh && old && parts[0]?.toLowerCase() === "defaultcollection") parts.shift();
  if (parts.length > 1 && /^_(?:full|optimized)$/i.test(parts.at(-2) ?? "")) parts.splice(-2, 1);
  const repo = parts.pop();
  if (!ssh && parts.pop()?.toLowerCase() !== "_git") return null;
  const project = parts.pop() ?? (ssh ? undefined : repo);
  return org && project && repo && !parts.length ? [org, project, repo] : null;
}

/**
 * The one key of a repository, from a `git:` key as its remote is written: the host in lowercase, the whole key on the hosts in FOLDED,
 * and the SSH and older forms of Azure DevOps and GitLab.com as their HTTPS form. Idempotent.
 */
export function normalizeKey(key: string): string {
  if (!key.startsWith("git:")) return key;
  const rest = key.slice(4);
  const cut = rest.indexOf("/");
  const given = fold(cut < 0 ? rest : rest.slice(0, cut));
  let host = given === "altssh.gitlab.com" ? "gitlab.com" : given;
  let tail = cut < 0 ? "" : rest.slice(cut);
  const azure = azureRepo(host, tail.slice(1));
  if (azure) {
    const [org, project, repo] = azure.map(encoded);
    host = "dev.azure.com";
    tail = `/${org}/${project}/_git/${repo}`;
  }
  return `git:${host}${FOLDED.has(host) ? fold(tail) : tail}`;
}

/** What a key is shown as: its path, without the `_git` every Azure DevOps key has */
export function keyName(key: string): string {
  const remote = key.slice(4);
  const name = remote.split("/").slice(1).join("/") || remote;
  return remote.startsWith("dev.azure.com/") ? name.replace("/_git/", "/") : name;
}

/** The remote as it appears in a project key: the same repository gives the same text however its remote is written. */
export function normalizeRemote(url: string | null | undefined): string | null {
  const r = legacyRemote(url);
  return r === null ? null : normalizeKey(`git:${r}`).slice(4);
}

/** A git answer, null when git gives none (outside git, no remote), or undefined when it did not answer in time */
const ask = (fn: (limits: { timeout: number }) => string, run?: HookRun): string | null | undefined => {
  try {
    return fn({ timeout: run ? leftOf(run.until.project, 5_000) : 5_000 }) || null;
  } catch (e) {
    if (unreadOf(e).unread !== "timeout") return null;
    run?.miss("project", "timeout");
    return undefined;
  }
};
const top = (dir: string, run?: HookRun) => ask((limits) => topLevel(dir, limits), run);

/** What ask gave, for a write that must not take "too slow" for "none" */
function answered(dir: string, got: string | null | undefined): string | null {
  if (got === undefined) throw new Error(`git did not answer in time in ${outside(dir)}. Try again.`);
  return got;
}

/** The table of named projects. **A broken file is not treated as empty** (writing it back empty would drop every other entry). */
function localMap(): Record<string, string> {
  let raw: string;
  try {
    raw = fs.readFileSync(localFile(), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw e;
  }
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    m = null;
  }
  if (
    !m ||
    typeof m !== "object" ||
    Array.isArray(m) ||
    Object.entries(m).some(
      ([root, name]) => !path.isAbsolute(root) || typeof name !== "string" || !LOCAL_KEY.test(name),
    )
  )
    throw new Error(
      `${localFile()} is not a valid JSON project table. Fix or delete it, then name the project again.`,
    );
  return m as Record<string, string>;
}

/** The repository root, or dir itself outside git. */
const rootOf = (dir: string): string => answered(dir, top(path.resolve(dir))) || path.resolve(dir);

/**
 * The project dir belongs to, or null (nothing is recorded).
 * **The root is the repository's top level**, so relative paths keep the same base when called from a subdirectory.
 * A hook passes its run, which limits the git reads. Null also when git did not answer in time.
 */
export function identify(dir: string, run?: HookRun): (Place & { legacyKey: string }) | null {
  run?.step("project");
  const given = path.resolve(dir);
  const found = top(given, run);
  // Too slow is not "outside git": the walk below would file a repository under the named folder it sits in
  if (found === undefined) return null;
  const root = found || given;
  const url = found ? ask((limits) => originUrl(root, limits), run) : null;
  if (url === undefined) return null;
  const legacy = legacyRemote(url);
  if (legacy) {
    const key = normalizeKey(`git:${legacy}`);
    return { key, legacyKey: `git:${legacy}`, root, name: keyName(key) };
  }
  // A project outside git is found by walking up to the named root, even from a subdirectory.
  const map = localMap();
  for (let d = root; ; d = path.dirname(d)) {
    const local = map[d];
    if (local && LOCAL_KEY.test(local))
      return { key: `local:${local}`, legacyKey: `local:${local}`, root: d, name: local };
    // Git gave no answer inside what looks like a repository (its config is broken, or it is not trusted): it is not the outer folder's
    if (found || path.dirname(d) === d || fs.existsSync(path.join(d, ".git"))) return null;
  }
}

/**
 * The session's directory Codex puts in a tool call's _meta when the server declares the `codex/sandbox-state-meta` capability
 * (codex-cli 0.157.1 starts plugin MCP servers in the plugin root, so this is its only workspace signal). Null when absent or not a file URL.
 */
export function hostWorkspace(meta: unknown): string | null {
  const state = (meta as Record<string, unknown> | undefined)?.["codex/sandbox-state-meta"];
  const cwd = (state as Record<string, unknown> | undefined)?.sandboxCwd;
  if (typeof cwd !== "string" || !cwd.startsWith("file:")) return null;
  try {
    return fileURLToPath(cwd);
  } catch {
    return null;
  }
}

/**
 * The project a record write goes to: the host's workspace (Claude Code's CLAUDE_PROJECT_DIR, or the directory Codex names in the
 * call), never another project a tool's cwd argument names. Null when the workspace is in no project.
 */
export function writePlace(workspace: string, cwd: string | undefined): Place | null {
  const here = identify(workspace);
  if (!here) return null;
  const asked = cwd ? identify(cwd) : null;
  if (asked && asked.key !== here.key)
    throw new Error(`${asked.name} is not the workspace this session writes to (${here.name})`);
  return here;
}

/** Rejects a name a project without a remote cannot take (before anything is written) */
export function checkLocalName(name: string): void {
  if (!LOCAL_KEY.test(name))
    throw new Error(`Use only lowercase letters, digits, and . _ - in the name: ${outside(name)}`);
}

/** The top of the git repository dir is in, or null outside git and when git did not answer in time */
export const repositoryRoot = (dir: string): string | null => top(path.resolve(dir)) ?? null;

/** Names a project without a remote on this machine. */
export function nameLocal(dir: string, name: string): Place {
  checkLocalName(name);
  // With a remote, the key comes from the remote and the named key is never looked up (the entry would be unreachable).
  const place = identify(dir);
  if (place?.key.startsWith("git:"))
    throw new Error(
      `${outside(place.root)} has a git remote, so its key is ${outside(place.key)}. Add it without --name.`,
    );
  const root = rootOf(dir);
  // identify gives null for a remote git was too slow to read, too
  if (!place)
    answered(
      dir,
      ask((limits) => originUrl(root, limits)),
    );
  // **Create the directory first.** init creates ~/.sphica/, but a user may name a project before that.
  // Writing without it fails with ENOENT, and the project cannot be named.
  fs.mkdirSync(path.dirname(localFile()), { recursive: true, mode: 0o700 });
  // Read under the lock: two inits that read before either writes would each drop the other's name. Readers take no lock, and the
  // replace shows them the old or the new table whole.
  withFileLock(`${localFile()}.lock`, () => {
    const m = localMap();
    m[root] = name;
    replaceFile(localFile(), `${JSON.stringify(m, null, 2)}\n`);
  });
  return { key: `local:${name}`, root, name };
}

/** The project id, or null (only init creates one). */
export async function projectId(db: Reads, key: string): Promise<number | null> {
  const r = await db.selectFrom("project").select("id").where("key", "=", key).executeTakeFirst();
  return r?.id ?? null;
}

/** A path relative to the project root, or null when it is outside the root or unreadable. */
export function relativeTo(root: string, file: string, cwd = root): string | null {
  const abs = path.resolve(cwd, file);
  const rel = path.relative(root, abs);
  // The database refuses a path with a control character (no filesystem call takes a NUL either)
  if (!rel || leaves(rel) || /\p{Cc}/u.test(rel)) return null;
  return rel.split(path.sep).join("/");
}

/** Codex apply_patch names the edited file in the patch header. Only the four header forms are read (not the body). */
export function patchPaths(patch: string): string[] {
  const out: string[] = [];
  for (const line of patch.split("\n")) {
    const m = line.match(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/);
    if (m?.[1]) out.push(m[1].trim());
  }
  return out;
}
