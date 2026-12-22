#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pluginTag, releaseVersions } from "./lib/release-scope.mjs";
import { repoSettings } from "./lib/repo-settings.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const attempt = (command, args, options = {}) => {
  try {
    return execFileSync(command, args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 30_000,
      ...options,
    }).trim();
  } catch {
    return null;
  }
};
const manifestVersion = (where, manifest) => {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(where, manifest), "utf8"));
    return typeof value.version === "string"
      ? { status: "ok", version: value.version }
      : { status: "unknown", version: null };
  } catch (error) {
    return error && typeof error === "object" && "code" in error && error.code === "ENOENT"
      ? { status: "missing", version: null }
      : { status: "unknown", version: null };
  }
};
const dirs = (where) => {
  try {
    return fs.readdirSync(where, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  } catch (error) {
    return error && typeof error === "object" && "code" in error && error.code === "ENOENT" ? [] : null;
  }
};

const versions = releaseVersions(read);
const packageVersion = versions.package;
const claudeManifest = versions.claude;
const codexManifest = versions.codex;
const marketplace = versions.marketplace;
const remoteTags = attempt("git", ["ls-remote", "--tags", "origin"]);
/** Whether origin has the tag: present, none, or unknown */
const remoteTag = (tag) => {
  if (remoteTags === null) return "unknown";
  return remoteTags.split("\n").some((line) => line.endsWith(`\trefs/tags/${tag}`)) ? "present" : "none";
};
const claudeText = attempt("claude", ["plugin", "list", "--json"]);
let claudeCaches = [];
let claudeObserved = false;
try {
  const plugins = claudeText ? JSON.parse(claudeText) : [];
  claudeObserved = claudeText !== null;
  claudeCaches = plugins
    .filter((entry) => entry.id?.startsWith("sphica@") && entry.scope === "user")
    .map((entry) => entry.version ?? "unknown");
} catch {
  claudeCaches = [];
}
const codexRoot = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "plugins", "cache");
const codexCaches = [];
let codexObserved = true;
let codexInvalid = false;
const markets = dirs(codexRoot);
if (markets === null) codexObserved = false;
for (const market of markets ?? []) {
  const versions = dirs(path.join(codexRoot, market.name, "sphica"));
  if (versions === null) {
    codexObserved = false;
    continue;
  }
  for (const version of versions) {
    const cache = path.join(codexRoot, market.name, "sphica", version.name);
    const actual = manifestVersion(cache, path.join(".codex-plugin", "plugin.json"));
    if (actual.status === "ok") codexCaches.push(actual.version);
    else if (actual.status === "unknown") codexObserved = false;
    else codexInvalid = true;
  }
}

const released = [`v${packageVersion}`, pluginTag(packageVersion)].map((tag) => ({
  tag,
  state: remoteTag(tag),
}));
console.log("release");
console.log(`  repository: ${packageVersion}`);
for (const { tag, state } of released) console.log(`  remote tag ${tag}: ${state}`);
console.log("plugin channel");
console.log(`  marketplace: ${marketplace ?? "unknown"}`);
console.log(`  Claude manifest: ${claudeManifest}`);
console.log(`  Codex manifest: ${codexManifest}`);
console.log(`  Claude cache: ${claudeObserved ? claudeCaches.join(", ") || "not found" : "unknown"}`);
console.log(
  `  Codex cache: ${
    codexObserved
      ? codexCaches.length
        ? codexCaches.join(", ")
        : codexInvalid
          ? "no manifest"
          : "not found"
      : "unknown"
  }`,
);

// Only an admin can read these, so they are checked here with the owner's gh rather than in release.yml
const repo = attempt("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
const gh = (args) =>
  execFileSync("gh", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30_000,
  });
const settings = repoSettings(gh, repo);
console.log("repository settings");
for (const { name, state } of settings) console.log(`  ${name}: ${state}`);

const issues = [];
const unknowns = [];
for (const { name, state } of settings) {
  if (state === "off") issues.push(`${name} is off`);
  if (state === "unknown") unknowns.push(`cannot observe ${name}`);
}
for (const { tag, state } of released) if (state === "none") issues.push(`no remote tag ${tag}`);
const channel = Object.entries(versions).filter(([name]) => name !== "package");
if (new Set(channel.map(([, version]) => version)).size !== 1) {
  issues.push("plugin channel manifests and marketplace differ");
}
if (marketplace && claudeObserved && (!claudeCaches.length || claudeCaches.some((v) => v !== marketplace))) {
  issues.push("Claude cache differs from marketplace");
}
if (marketplace && codexObserved && (codexCaches.length !== 1 || codexCaches[0] !== marketplace)) {
  issues.push("Codex cache differs from marketplace");
}
if (remoteTags === null) unknowns.push("cannot observe remote tags");
if (!claudeObserved) unknowns.push("cannot observe the Claude cache");
if (!codexObserved) unknowns.push("cannot observe the Codex cache");
if (issues.length) {
  console.log("remaining");
  for (const issue of issues) console.log(`  ${issue}`);
}
if (unknowns.length) {
  console.log("cannot confirm");
  for (const unknown of unknowns) console.log(`  ${unknown}`);
}
if (!issues.length && !unknowns.length) {
  console.log("release ledger is consistent");
}
if (issues.length || unknowns.length) process.exitCode = 1;
