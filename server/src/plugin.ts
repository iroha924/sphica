// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Versions of the npm package and the distributed plugin, and where each one runs from.
//
// Claude Code and Codex both copy the plugin to `<cache>/<marketplace>/sphica/<version>/`
// and start MCP from there. Only Claude Code with a directory marketplace (observed in 2.1.268) and
// `--plugin-dir` read the working tree directly.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CODEX_TRUST_VERIFIED, type HookTrust, hookTrust, readHookStates } from "./codex-trust.ts";
import { listFiles } from "./git.ts";
import { caution, faint, type Mark, mark, outside, pad, width } from "./panel.ts";
import { readLimited } from "./read-limited.ts";

const MANIFEST = path.join(".claude-plugin", "plugin.json");
const PACKAGE = "package.json";
/** The marketplace the README installs from */
const MARKET = "sphica";
/** Stands for a name marketOf refuses, so a command never names a marketplace Sphica did not come from */
const UNNAMED = "<marketplace>";

/**
 * A version as text safe to print and to paste after `npm i -g sphica@`. It comes from files of whatever directory doctor runs in, and
 * from other programs, so anything else is read as no version. Sphica publishes no prereleases.
 */
const asVersion = (v: unknown): string | null =>
  typeof v === "string" && /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(v) ? v : null;

/** Far above any manifest */
const MANIFEST_MAX = 1024 * 1024;

/** A regular file's bytes, through a link too (some package managers link each file of an install) */
const readThrough = (file: string, limit: number) => readLimited(fs.realpathSync(file), limit);

function manifestVersion(file: string): string | null {
  try {
    const m = JSON.parse(String(readThrough(file, MANIFEST_MAX))) as { name?: unknown; version?: unknown };
    return m.name === "sphica" ? asVersion(m.version) : null;
  } catch {
    return null;
  }
}

/** The version when root is a sphica package. null for a removed cache, another plugin, or a manifest that cannot be trusted as one. */
export const versionAt = (root: string): string | null => manifestVersion(path.join(root, MANIFEST));

/** The version when root is the sphica npm package, or null as in versionAt. It can move independently of the plugin channel version. */
export const packageVersionAt = (root: string): string | null => manifestVersion(path.join(root, PACKAGE));

/** One that cannot be read counts as different. installed bounds the read, since the other side may be any checkout's */
function sameContents(file: string, installed: string): boolean {
  try {
    const limit = fs.statSync(installed).size;
    const bytes = readThrough(file, limit);
    const theirs = readThrough(installed, limit);
    return bytes !== null && theirs !== null && bytes.equals(theirs);
  } catch {
    return false;
  }
}

// The bundle runs from <root>/dist/*.js; tests and `node src/*.ts` run from server/src/.
const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT =
  [path.join(here, ".."), path.join(here, "..", "..", "plugin")].find((r) => versionAt(r) !== null) ??
  path.join(here, "..");

/**
 * Whether the directory it started from is still a live package.
 * Codex deletes the old version's cache immediately on update; Claude Code keeps it for about 14 days with `.orphaned_at`.
 * **`.orphaned_at` is only a hint.** The official docs describe the orphaned state; the file name is observed.
 * Its absence is not proof of being current.
 */
function rootState(root: string): "gone" | "orphaned" | "ok" {
  if (!fs.existsSync(path.join(root, MANIFEST))) return "gone";
  if (fs.existsSync(path.join(root, ".orphaned_at"))) return "orphaned";
  return "ok";
}

/** Keeps 0.10.9 < 0.10.18 from flipping under string comparison. */
export function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

// Markers Claude Code adds to the cache root (`.orphaned_at` on replaced versions, `.in_use/<pid>` on versions in use).
// **Listed by name.** Skipping everything starting with a dot would silently hide package differences such as `.mcp.json`.
const HOST_MARKS = new Set([".orphaned_at", ".in_use"]);

/**
 * Files the bundle creates and npm ships but git does not track.
 * **List files, not only directories** — forgetting the bundled notices made a healthy install show
 * "same version, different contents" (measured: comparing a package with itself differed only in THIRD_PARTY_NOTICES.md).
 */
const GENERATED = /^(dist|db)\/|^THIRD_PARTY_NOTICES\.md$|^README\.md$/;

/** Files the OS and editors create. Not tracked, and not packed by npm. */
const JUNK = /^\.DS_Store$|\.sw[a-p]$|~$/;

/**
 * Package files under root, named with `/` as git names them. Marker directories are not entered (they vanish if a session ends during
 * the scan). A directory that cannot be listed stands for its files: an error would carry its path, which a checkout chooses.
 */
function distributed(root: string, tracked: boolean): Map<string, string> {
  const name = (abs: string) => path.relative(root, abs).split(path.sep).join("/");
  const walk = (dir: string): string[] => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [name(dir)];
    }
    return entries.flatMap((e) => {
      if (dir === root && HOST_MARKS.has(e.name)) return [];
      const abs = path.join(dir, e.name);
      return e.isDirectory() ? walk(abs) : e.isFile() ? [name(abs)] : [];
    });
  };
  // The repository ships what git tracks plus what the bundle creates.
  // Ignored files and editor temporary files are not counted as differences.
  let rels: string[] | undefined;
  if (tracked) {
    try {
      rels = listFiles(root, "tracked").filter((rel) => fs.existsSync(path.join(root, rel)));
      // **Generated files are not tracked by git, but npm files ships them** (plugin/dist and plugin/db in .gitignore).
      // Comparing only tracked files would count everything installed but untracked as a difference and make a healthy install look broken.
      rels = [...rels, ...walk(root).filter((rel) => GENERATED.test(rel) && !JUNK.test(path.basename(rel)))];
    } catch {
      // Outside git (a repository taken from a tarball, for example) everything counts.
    }
  }
  rels ??= walk(root);
  return new Map(
    rels.filter((rel) => path.basename(rel) !== ".DS_Store").map((rel) => [rel, path.join(root, rel)]),
  );
}

/**
 * Files whose contents differ between two roots. **mtime is ignored** — rebundling the same content would be a false alarm.
 * `tracked` is set when a is the repository's working tree. Its README.md is not compared: a change to the README alone
 * ships with the next release, so the repository's copy may be ahead of an install at the same version.
 */
export function differingFiles(a: string, b: string, { tracked = false } = {}): string[] {
  const x = distributed(a, tracked);
  const y = distributed(b, false);
  return [...new Set([...x.keys(), ...y.keys()])]
    .filter((rel) => !(tracked && rel === "README.md"))
    .filter((rel) => {
      const p = x.get(rel);
      const q = y.get(rel);
      return !p || !q || !sameContents(p, q);
    })
    .sort();
}

export type McpProcess = { pid: number; started: Date; script: string };

/** Picks only `node …/dist/mcp.js` from the output of `LC_ALL=C ps -o pid=,lstart=,args=`. */
export function parsePs(out: string): McpProcess[] {
  const procs: McpProcess[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/);
    const script = m?.[3]?.match(/(?:^|\/)node\s+(.*\/dist\/mcp\.js)\s*$/)?.[1];
    if (m && script) procs.push({ pid: Number(m[1]), started: new Date(m[2] ?? ""), script });
  }
  return procs;
}

/**
 * Codex starts `./dist/mcp.js` with the plugin root as cwd, so relative paths are resolved against cwd.
 * **A cache recreated at the same path is not read as alive.** The process still holds the removed old directory
 * as its cwd, so Linux shows a ` (deleted)` marker and macOS an inode mismatch.
 */
function cwdOf(pid: number): { dir: string; replaced: boolean } | null {
  try {
    const link = fs.readlinkSync(`/proc/${pid}/cwd`);
    return { dir: link.replace(/ \(deleted\)$/, ""), replaced: link.endsWith(" (deleted)") };
  } catch {
    // No /proc (macOS).
  }
  try {
    const out = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
    });
    const field = (k: string) =>
      out
        .split("\n")
        .find((l) => l.startsWith(k))
        ?.slice(1);
    const dir = field("n");
    if (!dir) return null;
    let now: string | undefined;
    try {
      now = String(fs.statSync(dir).ino);
    } catch {
      // If it is gone, rootState() catches it.
    }
    const held = field("i");
    return { dir, replaced: now !== undefined && held !== undefined && now !== held };
  } catch {
    return null;
  }
}

/** The first Claude Code that runs exec-form hooks (`args`). */
const CLAUDE_CODE_MIN = "2.1.139";

const CACHED = /\/plugins\/cache\/[^/]+\/sphica\/[^/]+$/;

export type Install = {
  version: string | null;
  packageVersion?: string | null;
  root: string;
  /** The marketplace the host installed it from. Absent for the repository and the CLI, and when marketOf refuses the name */
  market?: string;
};
/** Something doctor could not inspect, and why. Kept apart from "not installed". */
type Unknown = { unknown: string };
type Running = {
  pid: number;
  started: Date;
  root: string | null;
  version: string | null;
  /** Started from a path that was recreated and runs on the contents of the removed old directory. */
  replaced?: boolean;
};

export type Seen = {
  /** The working tree's plugin/. Visible only when cwd or the CLI location is the sphica repository. */
  repository: Install | null;
  cli: Install;
  /**
   * The CLI installed with `npm i -g`. It can stay old apart from the running one (it updates separately from the plugin cache).
   * null when not installed.
   */
  global: Install | null | Unknown;
  /** null when not installed. */
  claude: Install | null | Unknown;
  /** User installs from other marketplaces than `claude`'s */
  claudeAlso?: Install[];
  /** The installed Claude Code itself (`claude --version`); absent when it could not be read. */
  claudeVersion?: string;
  codex: Install[];
  codexCache: string;
  /** Codex's trust in the installed Codex plugin's hooks, as the user config records it. Absent when no Codex install was found. */
  codexHooks?: { config: string; hooks: HookTrust[] } | Unknown;
  running: Running[] | Unknown;
};

const unknown = (i: unknown): i is Unknown => typeof i === "object" && i !== null && "unknown" in i;

/**
 * npm's own CLI script next to the running node, started through process.execPath: on Windows `npm` is a .cmd shim, which
 * execFile cannot start. null when node's layout has none there.
 */
export function npmCli(execPath: string, platform: NodeJS.Platform): string | null {
  const dir = path.dirname(execPath);
  const at =
    platform === "win32"
      ? path.join(dir, "node_modules", "npm", "bin", "npm-cli.js")
      : path.resolve(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
  return fs.existsSync(at) ? at : null;
}

/** The first `<name>.exe` on a Windows PATH. A .cmd of the same name is skipped: execFile cannot start it. */
export function findExe(name: string, pathEnv: string, platform: NodeJS.Platform): string | null {
  const sep = platform === "win32" ? ";" : path.delimiter;
  for (const dir of pathEnv.split(sep).filter(Boolean)) {
    const at = path.join(dir, `${name}.exe`);
    if (fs.existsSync(at)) return at;
  }
  return null;
}

const install = (root: string): Install => ({
  version: versionAt(root),
  packageVersion: packageVersionAt(root),
  root,
});

/** The marketplace in a plugin id. Only a plain name: it goes into commands the owner pastes into a shell. */
export const marketOf = (id: string): string | undefined => /^sphica@(\w[\w.-]*)$/.exec(id)?.[1];

/** Sphica's user installs in Claude Code, one per marketplace. Throws when claude cannot list them. */
function claudeInstalls(claudeExe: string): Install[] {
  const list = JSON.parse(
    execFileSync(claudeExe, ["plugin", "list", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 30_000,
    }),
  ) as { id: string; version?: string; installPath?: string; scope?: string }[];
  // The same id appears per scope. Only the user install is checked, matching the README install steps and `claude plugin update`
  // (user scope by default). project / local installs only affect sessions elsewhere. `enabled` is not read: it answers for the
  // directory doctor runs in, whose settings may be anyone's.
  return list.flatMap((p) =>
    p.id.startsWith("sphica@") && p.scope === "user" && p.installPath
      ? [{ version: asVersion(p.version), root: p.installPath, market: marketOf(p.id) }]
      : [],
  );
}

/** Codex's cache directory and the Sphica installs in it */
function codexInstalls(env: NodeJS.ProcessEnv): { codexHome: string; codexCache: string; codex: Install[] } {
  // `codex plugin list --json` takes 7 seconds and cannot tell the cache from the source, so the cache is read directly. Symlinks are
  // resolved as lsof does for the running MCP, on the CODEX_HOME side so it works even when the whole cache is gone.
  let codexHome = env.CODEX_HOME ?? path.join(os.homedir(), ".codex");
  try {
    codexHome = fs.realpathSync(codexHome);
  } catch {
    // When missing, the scan below is empty and reports "not found".
  }
  const codexCache = path.join(codexHome, "plugins", "cache");
  const codex = safeDirs(codexCache).flatMap((market) =>
    safeDirs(path.join(codexCache, market, "sphica")).map((v) => ({
      ...install(path.join(codexCache, market, "sphica", v)),
      market: marketOf(`sphica@${market}`),
    })),
  );
  return { codexHome, codexCache, codex };
}

/** The commands that remove what uninstall leaves to the owner, for where Sphica is installed on this machine */
export function removalSteps(env: NodeJS.ProcessEnv = process.env): Update[] {
  const exe =
    process.platform === "win32" ? findExe("claude", env.PATH ?? env.Path ?? "", process.platform) : "claude";
  let claude: Install[] | null = null;
  try {
    if (exe) claude = claudeInstalls(exe);
  } catch {
    // It stays null: not on PATH, or it cannot list
  }
  return removals(claude, codexInstalls(env).codex);
}

/**
 * With no install seen, the README's is assumed; `claude` is null when it could not be checked. Another marketplace carries other plugins
 * too, so only Sphica's own is removed with the plugin.
 */
export function removals(claude: Install[] | null, codex: Install[]): Update[] {
  const markets = (installs: Install[]) =>
    installs.length ? [...new Set(installs.map((i) => i.market ?? UNNAMED))] : [MARKET];
  const step = (who: string, cli: string, verb: string) => (market: string) => ({
    who,
    command: `${cli} plugin ${verb} sphica@${market}${market === MARKET ? ` && ${cli} plugin marketplace remove ${market}` : ""}`,
    after: null,
  });
  return [
    ...markets(claude ?? []).map(
      step(
        claude ? "Claude Code" : "Claude Code (could not check where it was installed from)",
        "claude",
        "uninstall",
      ),
    ),
    ...markets(codex).map(step("Codex", "codex", "remove")),
  ];
}

/** What doctor observes, external commands included. report() decides; tests build Seen and pass it. */
export function observe(
  cwdRoot: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath,
): Seen {
  const repository =
    [path.dirname(ROOT), cwdRoot]
      .filter((d) => fs.existsSync(path.join(d, ".claude-plugin", "marketplace.json")))
      .map((d) => install(path.join(d, "plugin")))
      .find((r) => r.version !== null) ?? null;

  let claude: Seen["claude"];
  let claudeAlso: Install[] = [];
  const claudeExe = platform === "win32" ? findExe("claude", env.PATH ?? env.Path ?? "", platform) : "claude";
  if (!claudeExe) claude = { unknown: "no claude.exe on PATH (an npm install puts claude.cmd there)" };
  else
    try {
      const [first, ...rest] = claudeInstalls(claudeExe);
      claude = first ?? null;
      claudeAlso = rest;
    } catch {
      claude = { unknown: "claude plugin list --json failed" };
    }

  let claudeVersion: string | undefined;
  if (claudeExe)
    try {
      const out = execFileSync(claudeExe, ["--version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 10_000,
      });
      claudeVersion = asVersion(/^\s*(\d+\.\d+\.\d+)/.exec(out)?.[1]) ?? undefined;
    } catch {
      // Not shown: the plugin row above already says whether claude could be inspected
    }

  const { codexHome, codexCache, codex } = codexInstalls(env);
  let codexHooks: Seen["codexHooks"];
  if (codex.length > 1) codexHooks = { unknown: "more than one Codex cache" };
  else if (codex[0])
    codexHooks = codexHookTrust(
      codex[0].root,
      // The cache directory's own name, not `market`: this looks the plugin up in Codex's config and is never pasted
      `sphica@${path.basename(path.dirname(path.dirname(codex[0].root)))}`,
      codexHome,
      platform,
      env,
      execPath,
    );

  let running: Seen["running"];
  if (platform === "win32") running = { unknown: "not checked on Windows" };
  else
    try {
      const out = execFileSync("ps", ["-U", String(process.getuid?.()), "-o", "pid=,lstart=,args="], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, LC_ALL: "C" },
        timeout: 10_000,
      });
      running = parsePs(out).flatMap((p): Running[] => {
        const cwd = path.isAbsolute(p.script) ? { dir: "/", replaced: false } : cwdOf(p.pid);
        if (!cwd) return [{ pid: p.pid, started: p.started, root: null, version: null }];
        const root = path.dirname(path.dirname(path.resolve(cwd.dir, p.script)));
        const cached = CACHED.test(root);
        const now = versionAt(root);
        // Skip dist/mcp.js of other plugins. A removed cache has no readable manifest, so it is recognized by its path.
        if (now === null && !cached) return [];
        // Shows the version at start. For removed or recreated caches, the directory name is that version. The working tree
        // changes after start, so when the bundle or manifest is newer than the start time, it cannot claim the current version.
        let version = cwd.replaced || now === null ? (cached ? asVersion(path.basename(root)) : null) : now;
        if (!cached && version !== null) {
          try {
            const touched = Math.max(
              ...[path.join("dist", "mcp.js"), MANIFEST].map((f) => fs.statSync(path.join(root, f)).mtimeMs),
            );
            if (touched > p.started.getTime()) version = null;
          } catch {
            version = null;
          }
        }
        return [{ pid: p.pid, started: p.started, root, version, replaced: cwd.replaced }];
      });
    } catch {
      running = { unknown: "ps failed" };
    }

  // **This is a separate path from the plugin cache.** `claude plugin update` does not update it, and on the day the database
  // revision goes up, only the old CLI fails with "expects revision N".
  let global: Seen["global"] = null;
  const cli = npmCli(execPath, platform);
  if (!cli && platform === "win32") global = { unknown: "no npm CLI next to node" };
  else
    try {
      const [cmd, args] = cli ? [execPath, [cli, "root", "-g"]] : ["npm", ["root", "-g"]];
      const out = execFileSync(cmd, args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 10_000,
      });
      const at = path.join(out.trim(), "sphica");
      if (fs.existsSync(at)) global = install(at);
    } catch {
      global = { unknown: "npm root -g failed" };
    }

  return {
    repository,
    cli: install(ROOT),
    global,
    claude,
    claudeAlso,
    claudeVersion,
    codex,
    codexCache,
    codexHooks,
    running,
  };
}

/**
 * The Codex that `codex` starts here, as [file, args] for `--version`. On Windows npm installs codex.cmd, which execFile cannot start,
 * so its codex.js runs through this node instead; the first hit on PATH wins, as it does for the user.
 */
export function codexCommand(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  execPath: string,
): [string, string[]] | null {
  if (platform !== "win32") return ["codex", ["--version"]];
  const exts = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  for (const dir of (env.PATH ?? env.Path ?? "").split(";").filter(Boolean))
    for (const ext of exts) {
      const at = path.join(dir, `codex${ext.toLowerCase()}`);
      if (!fs.existsSync(at)) continue;
      if (ext.toLowerCase() === ".exe") return [at, ["--version"]];
      const js = path.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
      return fs.existsSync(js) ? [execPath, [js, "--version"]] : null;
    }
  return null;
}

/** Reads only: the installed hooks file, Codex's version, and $CODEX_HOME/config.toml. Trust is changed only in Codex's /hooks. */
function codexHookTrust(
  root: string,
  pluginId: string,
  codexHome: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  execPath: string,
): NonNullable<Seen["codexHooks"]> {
  const command = codexCommand(platform, env, execPath);
  if (!command) return { unknown: "no codex.exe, or codex.js beside codex.cmd, on PATH" };
  let version: string | undefined;
  try {
    // Codex prepares files under CODEX_HOME even for --version, so it gets the same environment doctor was given
    const out = execFileSync(command[0], command[1], {
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
    });
    version = /^codex-cli (\d+\.\d+\.\d+)$/m.exec(out)?.[1];
  } catch {
    return { unknown: "codex --version failed" };
  }
  if (!version) return { unknown: "codex --version printed no version" };
  if (!CODEX_TRUST_VERIFIED.includes(version))
    return {
      unknown: `Codex ${version}; Sphica reads its hook trust only for ${CODEX_TRUST_VERIFIED.join(", ")}`,
    };
  let file: string;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, ".codex-plugin", "plugin.json"), "utf8")) as {
      hooks?: unknown;
    };
    if (typeof manifest.hooks !== "string")
      return { unknown: "the Codex plugin manifest names no hooks file" };
    file = path.resolve(root, manifest.hooks);
  } catch {
    return { unknown: "the Codex plugin manifest could not be read" };
  }
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
    return { unknown: "the hooks file is outside the plugin" };
  let hooksJson: string;
  try {
    hooksJson = fs.readFileSync(file, "utf8");
  } catch {
    return { unknown: "the hooks file could not be read" };
  }
  const config = path.join(codexHome, "config.toml");
  let toml: string | null;
  try {
    toml = fs.readFileSync(config, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return { unknown: "config.toml could not be read" };
    toml = null;
  }
  const states = readHookStates(toml);
  if (!(states instanceof Map)) return states;
  const trust = hookTrust(hooksJson, pluginId, relative.split(path.sep).join("/"), platform, states);
  return "unknown" in trust ? trust : { config, hooks: trust.hooks };
}

function safeDirs(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

// The official docs do not say `plugin update` refetches the marketplace, so it is refetched first.
// MCP servers still running after the update keep the old path. In an interactive Claude Code session
// /reload-plugins moves them to the new path (official plugins-reference). Codex needs to be reopened.
/** How to fix an old install: the command to run and what to do after it (after) */
const UPDATE = {
  claude: (market: string): Update => ({
    who: "Claude Code",
    command: `claude plugin marketplace update ${market} && claude plugin update sphica@${market}`,
    after: "run /reload-plugins in open sessions",
  }),
  codex: (market: string): Update => ({
    who: "Codex",
    command: `codex plugin marketplace upgrade ${market} && codex plugin add sphica@${market}`,
    after: "reopen Codex",
  }),
};

export type Update = { who: string; command: string; after: string | null };

/** A note at the end of the update steps: what decides the delivered contents */
export const UPDATE_NOTE =
  "Each host's marketplace source decides what is delivered. When it pulls from GitHub, unpushed changes do not arrive";
const RELOAD = { claude: "/reload-plugins or a new session", codex: "reopening Codex" };

/**
 * The plugin section of doctor. **The baseline is the repository** (or each host's installed version when absent); the running
 * CLI is never the baseline. Using the cached CLI on an old session's PATH as the baseline would call
 * the newer one "old".
 */
export function report(
  s: Seen,
  now = new Date(),
): { lines: string[]; issues: string[]; failures: string[]; updates: Update[] } {
  const lines: string[] = [];
  const issues: string[] = [];
  const failures: string[] = [];
  // By command, so several caches of one marketplace give one step
  const todo = new Map<string, Update>();
  const add = (u: Update) => todo.set(u.command, u);
  const home = os.homedir();
  const short = (p: string) => (p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);
  const put = (m: Mark, label: string, text: string) => {
    if (m === "warn" || m === "fail") issues.push(label);
    if (m === "fail") failures.push(label);
    lines.push(`  ${mark(m)} ${pad(label, 19)}${text}`);
  };
  // Paths, file names, and reasons come from outside, and none may pass for a row or a command of doctor's own
  const say = (m: Mark, label: string, text: string) => put(m, label, outside(text));
  // The reason goes on the next line aligned with the path column, not after the path (with a long path it wraps off the right edge)
  const row = (
    label: string,
    i: Install | null,
    note?: string,
    aside = "",
    // A version that cannot be read was compared with nothing
    m: Mark = note ? "warn" : i?.version ? "ok" : "none",
  ) => {
    const version = pad(i?.version ?? "unknown", 9);
    const indent = " ".repeat(2 + 2 + width(pad(label, 19)) + width(version));
    put(
      m,
      label,
      `${version}${i ? faint(outside(short(i.root))) : ""}${faint(aside)}${note ? `\n${indent}${caution(outside(note))}` : ""}`,
    );
  };
  const packageInstall = (i: Install): Install => ({ version: i.packageVersion ?? null, root: i.root });
  const packageBase = packageInstall(s.repository ?? s.cli);
  const packageAgainst = (i: Install): { note?: string; update?: boolean } => {
    const candidate = packageInstall(i);
    if (!candidate.version || !packageBase.version) return {};
    const c = compareVersions(candidate.version, packageBase.version);
    if (c < 0)
      return { note: `older than the repository npm package (${packageBase.version})`, update: true };
    if (c > 0 && s.repository) {
      return { note: `newer than the repository npm package (${packageBase.version}); the checkout is old` };
    }
    return {};
  };

  lines.push("npm package versions");
  if (s.repository) row("repository", packageInstall(s.repository));
  row("Running CLI", packageInstall(s.cli), packageAgainst(s.cli).note);
  if (unknown(s.global)) say("none", "npm i -g CLI", `unknown (${s.global.unknown})`);
  else if (s.global === null) say("none", "npm i -g CLI", "not installed");
  else if (s.global && path.resolve(s.global.root) !== path.resolve(s.cli.root)) {
    const { note, update } = packageAgainst(s.global);
    if (update)
      add({ who: "npm CLI", command: `npm i -g sphica@${packageBase.version ?? "<version>"}`, after: null });
    row("npm i -g CLI", packageInstall(s.global), note);
  }
  lines.push("");
  // **Usually there is no repository.** Users who installed from npm have no clone, and if comparison stopped there
  // nobody would report the CLI and plugin drifting apart after separate updates
  // (the CLI updates with `npm i -g`, the plugin with `claude plugin update`).
  const base = s.repository ?? (s.cli.version ? s.cli : null);
  const baseName = s.repository ? "repository" : "this CLI";

  /**
   * Differences from the baseline, and whether a host update fixes them. At the same version the contents are compared too (so changes made without a version bump are caught).
   * When the install is newer, or the same version with different contents, updating changes nothing, so no steps are shown
   * (the cache is copied again only when the version changes).
   */
  const against = (i: Install): { note?: string; update?: boolean } => {
    if (!fs.existsSync(i.root))
      return { note: "The install directory is gone. Skill paths are invalid too", update: true };
    if (!base?.version || !i.version) return {};
    const c = compareVersions(i.version, base.version);
    if (c < 0) return { note: `older than ${baseName} (${base.version})`, update: true };
    if (c > 0) {
      return {
        note: s.repository
          ? `newer than the repository (${base.version}); the repository checkout is old`
          : `newer than this CLI (${base.version}). Match the CLI with \`npm i -g sphica@${i.version}\``,
      };
    }
    if (path.resolve(i.root) === path.resolve(base.root)) return {};
    // `tracked` is set only when the baseline is the repository's working tree. Comparing two installs has
    // no notion of tracking; the shipped files are on both sides as is.
    const diff = differingFiles(base.root, i.root, { tracked: Boolean(s.repository) });
    if (!diff.length) return {};
    // A checkout chooses its file names, so one that could read as doctor's own text is not repeated
    const named = diff
      .slice(0, 3)
      .map((f) => (/^[\w./-]{1,80}$/.test(f) ? f : "a file with an unusual name"));
    const files = `${named.join(", ")}${diff.length > 3 ? " and more" : ""}`;
    return {
      note: s.repository
        ? `same version, different contents (${files}). Repository changes do not arrive until the version is bumped and merged to main`
        : `same version, different contents (${files}). Reinstall to match`,
    };
  };

  lines.push("Plugin channel versions");
  if (s.repository) row("repository", s.repository);
  else say("none", "repository", "not visible. Comparing against this CLI's version");

  row("Plugin in this CLI", s.cli, against(s.cli).note);

  if (unknown(s.claude)) say("none", "Claude Code", `unknown (${s.claude.unknown})`);
  else if (s.claude === null) say("none", "Claude Code", "not installed");
  else {
    const several = s.claudeAlso?.length
      ? "installed from several marketplaces. Claude Code decides which one it uses"
      : undefined;
    for (const i of [s.claude, ...(s.claudeAlso ?? [])]) {
      const { note, update } = against(i);
      if (update) add(UPDATE.claude(i.market ?? UNNAMED));
      row("Claude Code", i, note ?? several);
    }
  }

  // The hooks are exec form (args), which Claude Code before this version skips without a word
  if (s.claudeVersion)
    say(
      compareVersions(s.claudeVersion, CLAUDE_CODE_MIN) < 0 ? "fail" : "ok",
      "Claude Code app",
      compareVersions(s.claudeVersion, CLAUDE_CODE_MIN) < 0
        ? `${s.claudeVersion}. Sphica's hooks need ${CLAUDE_CODE_MIN} or later and do not run on this version: update Claude Code`
        : s.claudeVersion,
    );

  if (s.codex.length === 0) say("none", "Codex", `not found (looked in ${short(s.codexCache)})`);
  const apart = new Set(s.codex.map((x) => x.market)).size > 1;
  for (const x of s.codex) {
    // Reinstalling makes Codex delete the old version's cache (observed in codex-cli 0.153.4).
    const { note, update } = apart
      ? {
          note: `installed from several marketplaces. Codex decides which one it uses. If this is not yours: codex plugin remove sphica@${x.market ?? UNNAMED}`,
        }
      : s.codex.length > 1
        ? { note: "multiple caches. Codex decides which one it uses", update: true }
        : against(x);
    if (update) add(UPDATE.codex(x.market ?? UNNAMED));
    row("Codex", x, note);
  }

  // Codex skips a hook that is untrusted, modified since it was trusted, or disabled; capture of other hooks keeps running and hides it
  if (unknown(s.codexHooks))
    say("none", "Codex hooks", `unknown (${s.codexHooks.unknown}). Check /hooks in Codex`);
  else if (s.codexHooks) {
    const { hooks, config } = s.codexHooks;
    const count = (t: HookTrust["trust"]) => hooks.filter((h) => h.trust === t).length;
    const trusted = count("trusted");
    const disabled = hooks.filter((h) => !h.enabled).length;
    const summary = `${trusted} of ${hooks.length} trusted in ${short(config)}`;
    if (trusted === hooks.length && !disabled) say("ok", "Codex hooks", summary);
    else {
      const parts = [
        [count("modified"), "modified"],
        [count("untrusted"), "untrusted"],
        [disabled, "disabled"],
      ].filter(([n]) => n);
      const steps = [
        trusted < hooks.length ? "open /hooks in Codex and trust Sphica's hooks" : "",
        disabled ? "enable the disabled ones in /hooks if that was not intended" : "",
      ].filter(Boolean);
      say(
        "warn",
        "Codex hooks",
        `${summary}; ${parts.map(([n, w]) => `${n} ${w}`).join(", ")}. ${steps.join("; ")}`,
      );
    }
  }

  // The minimum without a visible repository: the same version with different contents on the two hosts. It does not claim which is older.
  const x = s.codex.length === 1 ? s.codex[0] : undefined;
  if (!base && s.claude && !unknown(s.claude) && x && s.claude.version === x.version) {
    if (fs.existsSync(s.claude.root) && differingFiles(s.claude.root, x.root).length) {
      say("warn", "Claude Code and Codex", "same version, different contents");
    }
  }

  if (unknown(s.running)) say("none", "Running MCP", `unknown (${s.running.unknown})`);
  else if (s.running.length === 0) say("none", "Running MCP", "none");
  for (const r of unknown(s.running) ? [] : s.running) {
    const when = r.started
      .toLocaleString("sv-SE")
      .slice(r.started.toDateString() === now.toDateString() ? 11 : 5, 16);
    const label = `MCP pid ${r.pid}`;
    const aside = ` (started ${when})`;
    if (!r.root) {
      row(label, null, "unknown start directory", aside, "none");
      continue;
    }
    const codex = r.root.startsWith(`${s.codexCache}/`);
    const candidates = codex
      ? s.codex
      : unknown(s.claude) || !s.claude
        ? []
        : [s.claude, ...(s.claudeAlso ?? [])];
    // Only the install of the same marketplace says whether this server is behind
    const installed = candidates.find((i) => path.dirname(i.root) === path.dirname(r.root ?? ""));
    const again = RELOAD[codex ? "codex" : "claude"];
    const state = rootState(r.root);
    let note: string | undefined;
    if (state === "gone")
      note = `The start directory is gone, and Skill paths are invalid too. Fix with ${again}`;
    else if (r.replaced)
      note = `The start directory was recreated in place, and it runs on the removed old version. Fix with ${again}`;
    else if (!CACHED.test(r.root)) {
      note =
        "reads this location directly, not a distributed cache (a directory marketplace or --plugin-dir)";
    } else if (state === "orphaned") note = `a version Claude Code replaced on update. Fix with ${again}`;
    else if (installed?.version && r.version) {
      if (compareVersions(r.version, installed.version) < 0)
        note = `older than the installed ${installed.version}. Fix with ${again}`;
    }
    const alone = !note && !installed && CACHED.test(r.root);
    row(
      label,
      { version: r.version, root: r.root },
      alone ? "no install of its marketplace is listed, so it was compared with none" : note,
      aside,
      alone ? "none" : undefined,
    );
  }

  return { lines, issues, failures, updates: [...todo.values()] };
}
