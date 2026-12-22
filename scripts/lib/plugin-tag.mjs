// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The tag users install from (`plugin-v<version>`): a commit without a parent that holds the packed plugin under plugin/ and nothing else
// but a .gitattributes. main does not track the build, so the marketplace entry points at this tag.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { taggedVersion } from "./release-scope.mjs";

// Without it, a git with core.autocrlf rewrites the files' line endings when it installs them (Windows)
const ATTRIBUTES = "* -text\n";

/** Runs git in the repository at cwd and returns its output, trimmed */
export const gitIn =
  (cwd) =>
  (args, options = {}) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
      ...options,
    }).trim();

/** Every plugin-v tag on origin, as { version, commit }. Throws when origin cannot be read, so that is never taken for "none" */
export function pluginTags(git) {
  return git(["ls-remote", "origin", "refs/tags/plugin-v*"])
    .split("\n")
    .map((line) => line.split("\t"))
    .flatMap(([commit, ref]) => {
      const version = ref?.startsWith("refs/tags/") && taggedVersion(ref.slice("refs/tags/".length));
      return version ? [{ version, commit }] : [];
    });
}

/** The commit of a version's plugin tag, fetched from origin, or null when origin has none */
export function fetchPluginTag(git, version) {
  const found = pluginTags(git).find((tag) => tag.version === version);
  if (!found) return null;
  git(["fetch", "--quiet", "--no-tags", "origin", found.commit]);
  return found.commit;
}

/** Unpacks a tarball made by npm pack into dir, which must not exist yet, and returns the package root */
export function unpack(tgz, dir) {
  fs.mkdirSync(dir, { recursive: true });
  // Through stdin: a tar that is not bsdtar (Git for Windows ships one) reads the C: of a path as a host
  execFileSync("tar", ["xzf", "-"], { cwd: dir, input: fs.readFileSync(tgz) });
  return path.join(dir, "package");
}

/** The git tree a tarball's plugin tag holds, written to the repository's objects. work is an empty directory */
export function treeOf(git, tgz, work) {
  const tree = path.join(work, "tree");
  fs.mkdirSync(tree, { recursive: true });
  fs.renameSync(unpack(tgz, path.join(work, "unpacked")), path.join(tree, "plugin"));
  fs.writeFileSync(path.join(tree, ".gitattributes"), ATTRIBUTES);
  // A git directory of its own that shares only the objects: the repository's and the owner's attributes would change the bytes
  const gitDir = path.join(work, "git");
  git(["init", "--quiet", "--bare", "--template=", gitDir]);
  const env = {
    ...process.env,
    GIT_DIR: gitDir,
    GIT_WORK_TREE: tree,
    GIT_INDEX_FILE: path.join(gitDir, "index"),
    GIT_OBJECT_DIRECTORY: git(["rev-parse", "--path-format=absolute", "--git-path", "objects"]),
    GIT_ATTR_NOSYSTEM: "1",
  };
  const plain = ["-c", "core.autocrlf=false", "-c", `core.attributesFile=${os.devNull}`];
  git([...plain, "add", "--all", "--force", "."], { cwd: tree, env });
  return git(["write-tree"], { cwd: tree, env });
}
