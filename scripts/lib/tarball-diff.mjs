// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Whether a packed tarball ships the same files as a release (its plugin tag): paths, bytes, and the executable bit, with the version fields
// set aside. README.md is left out, since a change to it alone ships with the next release. Anything that cannot be compared is unknown.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fetchPluginTag, unpack } from "./plugin-tag.mjs";
import { pluginTag, withoutReleaseVersion } from "./release-scope.mjs";

/** Files whose version fields are set aside before comparing (paths inside the tarball, without `package/`) */
const VERSIONED = new Set(["package.json", ".claude-plugin/plugin.json", ".codex-plugin/plugin.json"]);
const IGNORED = new Set(["README.md"]);

/** Every regular file under dir, as forward-slash paths relative to it. A link or any other kind of entry is reported, never followed */
function files(dir) {
  const out = new Map();
  for (const rel of fs.readdirSync(dir, { recursive: true })) {
    const name = String(rel).split(path.sep).join("/");
    const stat = fs.lstatSync(path.join(dir, name));
    if (stat.isDirectory()) continue;
    out.set(name, stat.isFile() ? stat : null);
  }
  return out;
}

/** The paths that differ between two unpacked package roots, sorted. Empty means they ship the same files */
function differingPaths(aDir, bDir) {
  const [a, b] = [files(aDir), files(bDir)];
  const differs = [];
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    if (IGNORED.has(name)) continue;
    const [sa, sb] = [a.get(name), b.get(name)];
    if (!sa || !sb || (sa.mode & 0o111) !== (sb.mode & 0o111)) {
      differs.push(name);
      continue;
    }
    const [ta, tb] = [fs.readFileSync(path.join(aDir, name)), fs.readFileSync(path.join(bDir, name))];
    const same = VERSIONED.has(name)
      ? withoutReleaseVersion(ta.toString("utf8")) === withoutReleaseVersion(tb.toString("utf8"))
      : ta.equals(tb);
    if (!same) differs.push(name);
  }
  return differs.sort();
}

/** Writes the plugin files at a commit into dir with the system tar, and returns dir */
function checkout(git, commit, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const tar = `${dir}.tar`;
  git(["-c", "core.autocrlf=false", "archive", "--format=tar", "-o", tar, `${commit}:plugin`]);
  execFileSync("tar", ["xf", tar, "-C", dir]);
  return dir;
}

/**
 * Compares the packed tarball with version's plugin tag on the remote. work is an empty directory for both sets of files.
 * Returns { verdict: "same" | "differs" | "unknown", paths, reason, release }.
 */
export function verdictFor({ git, packed, version, work, remote = "origin" }) {
  const tag = pluginTag(version);
  const unknown = (reason, release = null) => ({ verdict: "unknown", paths: [], reason, release });
  let commit;
  try {
    commit = fetchPluginTag(git, version, remote);
  } catch {
    return unknown(`${remote} could not be read`);
  }
  if (!commit) return unknown(`${tag} does not exist`);
  const release = { version, commit };
  try {
    const paths = differingPaths(
      unpack(packed, path.join(work, "packed")),
      checkout(git, commit, path.join(work, "released")),
    );
    return paths.length
      ? { verdict: "differs", paths, reason: `${paths.length} shipped file(s) differ`, release }
      : { verdict: "same", paths, reason: "the shipped files match apart from the version", release };
  } catch (e) {
    return unknown(`the files could not be compared (${e instanceof Error ? e.message : e})`, release);
  }
}
