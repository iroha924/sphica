// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEPENDENCY_INPUTS,
  EXACT_PACKAGE_INPUTS,
  isPackageInput,
  PACKAGE_PREFIXES,
  releaseKind,
  releaseVersions,
  VERSION_FILES,
  withoutReleaseVersion,
} from "../../scripts/lib/release-scope.mjs";

test("separates no-release changes from plugin ones (the web UI is gone, so there are no npm-only releases)", () => {
  assert.equal(releaseKind(["README.ja.md", ".agents/skills/plugin-release/SKILL.md"]), "none");
  // README.md goes into the tarball, but a change to it alone waits for the next release
  assert.equal(releaseKind(["README.md"]), "none");
  assert.equal(releaseKind(["README.md", "server/src/mcp.ts"]), "plugin");
  assert.equal(releaseKind(["plugin/skills/trace/SKILL.md"]), "plugin");
  assert.equal(releaseKind(["server/src/mcp.ts"]), "plugin");
  assert.equal(releaseKind(["server/src/cli/view.ts"]), "plugin");
  assert.equal(releaseKind(["scripts/bundle.mjs"]), "plugin");
});

test("version-only changes can be left out of the release type input", () => {
  assert.equal(
    withoutReleaseVersion('{"name":"sphica","version":"1.1.0"}'),
    withoutReleaseVersion('{"name":"sphica","version":"1.0.0"}'),
  );
  assert.notEqual(
    withoutReleaseVersion('{"name":"sphica","version":"1.1.0","files":["dist"]}'),
    withoutReleaseVersion('{"name":"sphica","version":"1.0.0","files":["src"]}'),
  );
});

test("a marketplace entry's tag is its version, and any other ref is part of the source", () => {
  const market = (ref: string, url = "https://github.com/iroha924/sphica.git") =>
    JSON.stringify({
      plugins: [{ name: "sphica", source: { source: "git-subdir", url, path: "plugin", ref } }],
    });
  assert.equal(
    withoutReleaseVersion(market("plugin-v1.0.0")),
    withoutReleaseVersion(market("plugin-v1.1.0")),
  );
  assert.notEqual(withoutReleaseVersion(market("plugin-v1.0.0")), withoutReleaseVersion(market("main")));
  assert.notEqual(
    withoutReleaseVersion(market("plugin-v1.0.0")),
    withoutReleaseVersion(market("plugin-v1.0.0", "https://github.com/someone/sphica.git")),
  );
  const read = (ref: string) => (f: string) =>
    f === ".claude-plugin/marketplace.json" ? JSON.parse(market(ref)) : { version: "1.0.0" };
  for (const ref of ["main", "v1.0.0", "plugin-v1.0", "x/plugin-v1.0.0"])
    assert.equal(releaseVersions(read(ref)).marketplace, undefined, ref);
});

test("the pre-commit bundle glob covers every release input and not README.md (stopping locally a commit that changes inputs without a version bump)", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const lefthook = fs.readFileSync(path.join(root, "lefthook.yml"), "utf8");
  const glob = /- name: bundle\n(?:\s+#.*\n)*\s+glob: "\{([^}]*)\}"/.exec(lefthook)?.[1]?.split(",") ?? [];
  assert.ok(glob.length > 0, "cannot read the bundle glob in lefthook.yml");
  const covers = (file: string) =>
    glob.some((g) => g === file || (g.endsWith("/**") && file.startsWith(g.slice(0, -2))));
  for (const file of EXACT_PACKAGE_INPUTS) assert.ok(covers(file), `${file} is not in the bundle glob`);
  // Prefix inputs need a glob that covers every file below them (narrowing to `*.ts` would miss JSON and others)
  for (const prefix of PACKAGE_PREFIXES)
    assert.ok(glob.includes(`${prefix}**`), `${prefix}** is not in the bundle glob`);
  // A README-only commit must not run the bundle and the version check
  for (const g of glob)
    assert.ok(!path.matchesGlob("README.md", g), `${g} in the bundle glob matches README.md`);
});

test("the dependency files a tarball verdict can excuse are package inputs, and nothing else is", () => {
  assert.deepEqual([...DEPENDENCY_INPUTS].sort(), ["server/bun.lock", "server/package.json"]);
  for (const file of DEPENDENCY_INPUTS) assert.ok(isPackageInput(file), file);
});

test("the package, the 3 plugin channel manifests, and the marketplace entry carry the release version", () => {
  const files: Record<string, unknown> = {
    "plugin/package.json": { version: "1.2.3" },
    "plugin/.claude-plugin/plugin.json": { version: "1.2.3" },
    "plugin/.codex-plugin/plugin.json": { version: "1.2.3" },
    ".claude-plugin/marketplace.json": {
      plugins: [{ name: "sphica", source: { source: "git-subdir", path: "plugin", ref: "plugin-v1.2.3" } }],
    },
  };
  assert.deepEqual(
    releaseVersions((f) => files[f]),
    {
      package: "1.2.3",
      claude: "1.2.3",
      codex: "1.2.3",
      marketplace: "1.2.3",
    },
  );
  assert.deepEqual([...VERSION_FILES].sort(), Object.keys(files).sort());
});
