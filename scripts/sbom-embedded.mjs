#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The packages the MCP SDK carries inside its dist, as CycloneDX. Usage:
//   node scripts/sbom-embedded.mjs --write        writes scripts/licenses/embedded/embedded.cdx.json from the list
//   node scripts/sbom-embedded.mjs <in> <out>     adds them to the SBOM syft built (the release workflow's sbom job)

import fs from "node:fs";
import process from "node:process";
import { EMBEDDED_BOM, embeddedBomText, embeddedPackages, withEmbedded } from "./lib/embedded.mjs";

const { packages, problems } = embeddedPackages();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
const [first, second] = process.argv.slice(2);
if (first === "--write" && second === undefined) {
  fs.writeFileSync(EMBEDDED_BOM, embeddedBomText(packages));
  console.log(`embedded SBOM: ${packages.length} packages`);
} else if (first && second && !first.startsWith("-")) {
  const bom = JSON.parse(fs.readFileSync(first, "utf8"));
  fs.writeFileSync(second, `${JSON.stringify(withEmbedded(bom, packages), null, 2)}\n`);
  console.log(`added ${packages.length} embedded packages to ${second}`);
} else {
  console.error("usage: node scripts/sbom-embedded.mjs --write | <in.cdx.json> <out.cdx.json>");
  process.exit(1);
}
