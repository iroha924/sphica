// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The shell scripts each evaluation slot carries in .tools, run by the runners. They are evaluation infrastructure, not
// shipped code.
export const NODE_SH = `#!/bin/sh
# Runs the Node on PATH, which must be 24.15 or later.
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=15)?0:1)' 2>/dev/null; then
  echo "the evaluation slots need Node 24.15 or later on PATH" >&2
  exit 1
fi
exec node "$@"
`;

/** Points Sphica at a writable copy of the fixture (the committed original stays as its hash says). */
export const SPHICA_SH = `#!/bin/sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
# The runners name their run's copy; otherwise keyed by the fixture, so an earlier fixture's copy is never served
export SPHICA_DB="\${EVAL_SPHICA_DB:-\${TMPDIR:-/tmp}/eval-sphica/$(cat "$here/fixture.id")/sphica.db}"
if [ ! -f "$SPHICA_DB" ]; then
  mkdir -p "$(dirname "$SPHICA_DB")"
  cp "$here/fixture.db" "$SPHICA_DB.$$" && mv "$SPHICA_DB.$$" "$SPHICA_DB"
fi
exec sh "$here/node.sh" "$@"
`;

/** Every hook call leaves a receipt, so a run shows which hooks ran and what they returned. */
export const HOOK_SH = `#!/bin/sh
# usage: hook.sh <name> [command...]  Reads the hook input, runs the command with it, and records a receipt of both.
here=$(cd "$(dirname "$0")" && pwd)
name="$1"; shift
# The Claude runner names the run's directory; without one, TMPDIR
run="\${EVAL_RUN_DIR:-\${TMPDIR:-/tmp}}"
log="$run/eval-receipts.jsonl"
# Session start clears the receipts and the gold marker an earlier session left. The database copy stays: the MCP server may have opened it
# before this hook runs
if [ "$name" = start ]; then rm -f "$log" "$run/eval-gold-given"; fi
input=$(cat)
if [ "$#" -gt 0 ]; then output=$(printf '%s' "$input" | "$@" 2>/dev/null); else output=""; fi
LOG="$log" sh "$here/node.sh" -e 'const [name, input, output] = process.argv.slice(1); require("node:fs").appendFileSync(process.env.LOG, JSON.stringify({ name, at: new Date().toISOString(), node: process.version, input: JSON.parse(input || "{}").hook_event_name ?? null, prompt: String(JSON.parse(input || "{}").prompt ?? "").slice(0, 2000) || undefined, file: JSON.parse(input || "{}").file_path, memory: JSON.parse(input || "{}").memory_type, output }) + "\\n")' "$name" "$input" "$output" 2>/dev/null || true
printf '%s' "$output"
`;

/**
 * Gold condition: the task's records, given once at the first prompt in the same shape the delivery hook uses. The task is found by its
 * prompt text inside the run's prompt, so one repository serves every task.
 */
export const GOLD_SH = `#!/bin/sh
here=$(cd "$(dirname "$0")" && pwd)
mark="\${EVAL_RUN_DIR:-\${TMPDIR:-/tmp}}/eval-gold-given"
[ -f "$mark" ] && exit 0
touch "$mark"
sh "$here/node.sh" -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { const prompt = JSON.parse(s || "{}").prompt ?? ""; const gold = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")); const hit = gold.find((g) => prompt.includes(g.prompt)); if (hit?.text) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: hit.text } })); })' "$here/gold.json"
`;
