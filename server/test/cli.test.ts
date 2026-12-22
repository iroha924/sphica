// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SAMPLES, splitLine } from "../src/split-check.ts";
import { fakeCodex } from "./fake-codex.ts";
import { fakeGhPath } from "./fake-gh.ts";
import { tmpEnv } from "./temp-dir.ts";

const signedOut = fakeGhPath();
const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.ts");

/** Runs without a database or credentials. Only argument parsing and checks before connecting matter here. */
function run(...args: string[]): { code: number; out: string } {
  return runIn("/nonexistent", ...args);
}
function runIn(home: string, ...args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...tmpEnv(), PATH: signedOut, HOME: home, USERPROFILE: home },
      // Keep a hanging regression from stalling the test run (--test-timeout does not apply to sync calls).
      timeout: 30_000,
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string; code?: string };
    // A timeout fails even after the expected output (so the exit code comparison cannot hide a hang).
    if (err.code === "ETIMEDOUT") throw new Error(`sphica ${args.join(" ")} did not finish in 30 seconds`);
    return { code: err.status ?? -1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}

// A parser that skips unknown arguments would run the command as if the misspelled flag were not there.
test("unknown flags and commands fail before connecting to the database", () => {
  for (const bad of ["--avod", "--limitt"]) {
    const r = run("doctor", bad);
    assert.notEqual(r.code, 0);
    assert.match(r.out, new RegExp(`Unknown flag: ${bad}`), `${bad}: ${r.out}`);
    assert.doesNotMatch(r.out, /No database at/, "tried to connect to the database");
  }
  // The CLI is init, doctor, and uninstall; everything else runs inside Claude Code and Codex, so these fail like any unknown command
  for (const name of [
    "dashboard",
    "search",
    "trace",
    "harvest",
    "glean",
    "capture",
    "project",
    "db",
    "who",
    "advice",
    "frobnicate",
  ]) {
    const gone = run(name);
    assert.notEqual(gone.code, 0);
    assert.match(gone.out, new RegExp(`Unknown command: ${name}`), gone.out);
    assert.doesNotMatch(gone.out, /No database at/, "tried to connect to the database");
  }
});

// A flag table shared by all commands silently accepts flags a command ignores.
test("flags the command does not take and extra positional arguments fail by name", () => {
  for (const [args, want] of [
    [["doctor", "--yes"], /Unknown flag: --yes/],
    [["uninstall", "--reindex"], /Unknown flag: --reindex/],
    [["doctor", "garbage"], /Extra argument: garbage/],
    [["doctor", "--", "garbage"], /Extra argument: garbage/],
    [["doctor", "-y"], /Unknown flag: -y/],
    [["doctor", "--no-reindex"], /Unknown flag: --no-reindex/],
    [["doctor", "--constructor"], /Unknown flag: --constructor/],
    [["doctor", "--reindex=no"], /--reindex takes no value/],
    [["uninstall", "--yes", "--yes"], /--yes can be given only once/],
    [["init", "--name"], /--name needs a value/],
    [["init", "--name="], /--name needs a value/],
    // Taking --history as the name would register the project under it and import nothing
    [["init", "--name", "--history"], /--name needs a value/],
  ] as const) {
    const r = run(...args);
    assert.notEqual(r.code, 0, `sphica ${args.join(" ")}: ${r.out}`);
    assert.match(r.out, want, r.out);
    assert.doesNotMatch(r.out, /No database at/, `sphica ${args.join(" ")} tried to connect to the database`);
  }
});

// If typed arguments went into the error title, a newline in an argument could forge a marked line.
test("the error title uses only the command path the dispatcher chose", () => {
  assert.match(
    run("doctor", "--nope").out,
    /^sphica doctor$/m,
    "shows the subcommand even when parsing fails",
  );
  const flagValue = run("--cwd", "/nonexistent", "init");
  assert.match(flagValue.out, /^sphica$/m, flagValue.out);
  assert.doesNotMatch(flagValue.out, /^sphica.*nonexistent/m, "flag values never go into the title");
  // Closing and status lines start at the line start. Content is indented, so an injected newline cannot forge one
  for (const forged of [run("x\n✓ 直すものは無い"), run("x\n╰─ ✓ 直すものは無い")]) {
    assert.doesNotMatch(forged.out, /^(?:╰─ )?✓ 直すものは無い$/m, forged.out);
    assert.match(forged.out, /^✗ Stopped$/m, forged.out);
  }
});

// A directory from outside may carry any name; Windows allows no line break in one
test("a directory name cannot forge a line of init or of an error", () => {
  if (process.platform === "win32") return;
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-forged-")));
  const forged = "a\n  \u2713 FORGED\n\u001b[8mz";
  try {
    const repo = path.join(home, forged);
    execFileSync("git", ["init", "-q", repo]);
    const loop = path.join(home, `loop${forged}`);
    fs.symlinkSync(loop, loop);
    const noRemote = runIn(home, "init", "--cwd", repo);
    assert.match(noRemote.out, /has no git remote/);
    const looped = runIn(home, "init", "--cwd", loop);
    assert.match(looped.out, /ELOOP/);
    execFileSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/a/b.git"]);
    const named = runIn(home, "init", "--cwd", repo, "--name", "x");
    assert.match(named.out, /has a git remote/);
    for (const { out } of [noRemote, looped, named, runIn(home, "init", "--cwd", repo)]) {
      assert.match(out, /FORGED/);
      assert.doesNotMatch(out, /\u2713 FORGED/);
      assert.doesNotMatch(out, /^\s*\S? ?FORGED/m);
      assert.ok(!out.includes("\u001b[8m"));
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// init stores a name as the remote gives it, and doctor shows it in every directory afterwards
test("a stored project name cannot forge a row of doctor", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-stored-")));
  try {
    const repo = path.join(home, "r");
    execFileSync("git", ["init", "-q", repo]);
    const forged = `x${"\u2800".repeat(66)}\u2713\u2800FORGED`;
    execFileSync("git", ["-C", repo, "remote", "add", "origin", `git@h.example:a/${forged}`]);
    const init = runIn(home, "init", "--cwd", repo);
    assert.match(init.out, /registered/);
    const doctor = runIn(home, "doctor");
    for (const { out } of [init, doctor]) {
      assert.match(out, /\?FORGED/);
      assert.doesNotMatch(out, /\u2713\u2800?FORGED|\u2800/);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a refused --name and the database's path cannot forge a line", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-paths-")));
  const forged = "x\n  \u2713 FORGED \ua000";
  const withDb = (db: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      env: { ...tmpEnv(), PATH: signedOut, HOME: home, USERPROFILE: home, SPHICA_DB: db },
      timeout: 30_000,
    });
    return r.stdout + r.stderr;
  };
  try {
    const db = path.join(home, process.platform === "win32" ? "x \ua000 FORGED" : forged);
    const plainDb = path.join(home, "plain.db");
    for (const out of [
      withDb(plainDb, "init", "--cwd", home, "--name", forged),
      withDb(db, "doctor"),
      withDb(db, "doctor", "--audit-quotes"),
      withDb(db, "init", "--cwd", home),
      withDb(db, "init", "--cwd", home),
      withDb(db, "doctor"),
      withDb(db, "uninstall", "--yes"),
    ]) {
      assert.match(out, /FORGED/, out);
      assert.doesNotMatch(out, /\u2713 FORGED|\ua000|^\s*\S? ?FORGED/m, out);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("no arguments and --help print usage listing init, doctor, and uninstall", () => {
  for (const args of [[], ["--help"], ["-h"]]) {
    const r = run(...args);
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.out}`);
    const commands = [...(r.out.split("Commands:")[1] ?? "").matchAll(/^ {2}(\S+) {2}/gm)].map((m) => m[1]);
    assert.deepEqual(commands.sort(), ["doctor", "init", "uninstall"], r.out);
  }
});

test("a command's --help lists its flags and runs nothing", () => {
  const r = run("uninstall", "--yes", "--help");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ {2}--yes {2}\S/m);
  assert.doesNotMatch(r.out, /\u2713 deleted|does not exist/);
  assert.match(run("--version").out, /^\d+\.\d+\.\d+ {2}\S/);
});

// uninstall deletes only ~/.sphica; the plugin and the marketplace are shown for the owner to remove
test("uninstall refuses without --yes, then deletes ~/.sphica and shows the rest", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-uninstall-"));
  try {
    runIn(home, "init");
    const data = path.join(home, ".sphica");
    assert.ok(fs.existsSync(path.join(data, "sphica.db")));
    const refused = runIn(home, "uninstall");
    assert.notEqual(refused.code, 0, refused.out);
    assert.match(refused.out, /--yes/);
    assert.ok(fs.existsSync(data), "deleted without confirmation");
    const done = runIn(home, "uninstall", "--yes");
    assert.equal(done.code, 0, done.out);
    assert.equal(fs.existsSync(data), false);
    for (const want of [/claude plugin uninstall sphica@sphica/, /codex plugin marketplace remove sphica/])
      assert.match(done.out, want, done.out);
    assert.match(runIn(home, "uninstall", "--yes").out, /does not exist/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// SPHICA_HOME is for tests and measurements: uninstall must not turn it into a recursive delete of any directory it names
test("uninstall refuses while SPHICA_HOME is set and deletes nothing", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-uninstall-"));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-project-"));
  fs.writeFileSync(path.join(project, "keep.txt"), "mine");
  try {
    let out = "";
    let code = 0;
    try {
      out = execFileSync(process.execPath, [CLI, "uninstall", "--yes"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...tmpEnv(),
          PATH: process.env.PATH ?? "",
          HOME: home,
          USERPROFILE: home,
          SPHICA_HOME: project,
        },
        timeout: 30_000,
      });
    } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      code = err.status ?? -1;
      out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
    assert.notEqual(code, 0, out);
    assert.match(out, /SPHICA_HOME is set/);
    assert.ok(fs.existsSync(path.join(project, "keep.txt")), "the directory SPHICA_HOME names was deleted");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("uninstall names a SPHICA_DB in a sibling of ~/.sphica as outside it", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-uninstall-"));
  try {
    fs.mkdirSync(path.join(home, ".sphica"));
    const sibling = path.join(home, ".sphica-old", "db.sqlite");
    const out = execFileSync(process.execPath, [CLI, "uninstall", "--yes"], {
      encoding: "utf8",
      env: { ...tmpEnv(), PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SPHICA_DB: sibling },
      timeout: 30_000,
    });
    assert.match(out, /SPHICA_DB points outside it/, out);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("doctor as a child process shows Codex's trust in the installed hooks, and an untrusted hook does not fail it", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-cli-"));
  const codex = fakeCodex();
  const doctor = () => {
    try {
      const out = execFileSync(process.execPath, [CLI, "doctor"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...tmpEnv(),
          PATH: `${codex.bin}${path.delimiter}${signedOut}`,
          HOME: home,
          USERPROFILE: home,
          CODEX_HOME: codex.home,
        },
        timeout: 30_000,
      });
      return { code: 0, out };
    } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      return { code: err.status ?? -1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
    }
  };
  try {
    // A database, so the only failures doctor could have are its own rows
    assert.equal(runIn(home, "init", "--cwd", home).code, 0);
    const trusted = doctor();
    assert.match(trusted.out, /✓ Codex hooks\s+9 of 9 trusted in /, trusted.out);
    assert.equal(trusted.code, 0, trusted.out);
    const text = fs.readFileSync(codex.config, "utf8");
    fs.writeFileSync(
      codex.config,
      text
        .replace(/(stop:0:0"\]\ntrusted_hash = "sha256:)6/, "$10")
        .replace(/(pre_tool_use:0:0"\]\ntrusted_hash = "[^"]+"\nenabled = )true/, "$1false"),
    );
    const changed = doctor();
    assert.match(
      changed.out,
      /△ Codex hooks\s+8 of 9 trusted in [^\n]+; 1 modified, 1 disabled\. open \/hooks/,
      changed.out,
    );
    assert.equal(changed.code, 0, changed.out);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(path.dirname(codex.home), { recursive: true, force: true });
  }
});

// Repositories live wherever their owner keeps them, so doctor lists what the database registered and never searches a directory for it
test("doctor lists every registered project the same way, wherever its repository lives", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-cli-")));
  const repo = (dir: string, remote: string) => {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync("git", ["init", "-q", dir], { stdio: "ignore" });
    execFileSync("git", ["-C", dir, "remote", "add", "origin", remote], { stdio: "ignore" });
    return dir;
  };
  const env = {
    PATH: `${signedOut}${path.delimiter}${process.env.PATH ?? ""}`,
    HOME: home,
    USERPROFILE: home,
  };
  const sphica = (...args: string[]) => {
    try {
      return execFileSync(process.execPath, [CLI, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env,
        timeout: 30_000,
      });
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string; code?: string };
      // doctor exits 1 on this machine's plugin state, which is not what this test is about; a hang is
      if (err.code === "ETIMEDOUT") throw new Error(`sphica ${args.join(" ")} did not finish in 30 seconds`);
      return `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
  };
  try {
    for (const dir of [
      repo(path.join(home, "Projects", "here"), "https://github.com/o/here.git"),
      repo(path.join(home, "code", "elsewhere"), "https://github.com/o/elsewhere.git"),
    ])
      assert.match(sphica("init", "--cwd", dir), /registered/);
    repo(path.join(home, "work", "copy"), "git@github.com:o/here.git");
    const out = sphica("doctor");
    const row = (name: string) =>
      out.split("\n").find((l) => l.includes(name)) ?? assert.fail(`no row for ${name}\n${out}`);
    for (const name of ["o/here", "o/elsewhere"])
      assert.match(row(name), new RegExp(`${name}\\s+0 records$`), out);
    assert.doesNotMatch(out.slice(out.indexOf("\n  Projects")), /not found|copies/, out);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("doctor queue: the recording queue as it is, and the record tool calls that stop AI adoption", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-cli-")));
  const env = {
    PATH: `${signedOut}${path.delimiter}${process.env.PATH ?? ""}`,
    HOME: home,
    USERPROFILE: home,
  };
  const sphica = (...args: string[]) => {
    try {
      return execFileSync(process.execPath, [CLI, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env,
        timeout: 30_000,
      });
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string; code?: string };
      // doctor exits 1 on this machine's plugin state, which is not what this test is about; a hang is
      if (err.code === "ETIMEDOUT") throw new Error(`sphica ${args.join(" ")} did not finish in 30 seconds`);
      return `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
  };
  const row = (out: string, label: string) =>
    out.split("\n").find((l) => l.includes(label)) ?? assert.fail(`no ${label} row\n${out}`);
  const sphicaHome = path.join(home, ".sphica");
  const spool = path.join(sphicaHome, "spool");
  const put = (dir: string, name: string, body: string, ageMs = 0) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
    if (ageMs) {
      const t = (Date.now() - ageMs) / 1000;
      fs.utimesSync(path.join(dir, name), t, t);
    }
  };
  try {
    const repo = path.join(home, "Projects", "r");
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", repo], { stdio: "ignore" });
    execFileSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/o/r.git"], {
      stdio: "ignore",
    });
    assert.match(sphica("init", "--cwd", repo), /registered/);
    const observed = (toolUse: string) =>
      JSON.stringify({
        v: 1,
        host: "claude-code",
        session: "ext-s1",
        turn: "t1",
        toolUse,
        tool: "mcp__plugin_sphica_record__record_save",
        owner: 1,
        at: "2026-10-05T00:00:00.000Z",
      });
    put(spool, ".1-1-a.json", "x".repeat(40), 5 * 60_000);
    put(path.join(spool, "calls"), "2-1-b.json", observed("toolu_wait"));
    put(path.join(spool, "rejected"), "3-1-c.json", "{");
    put(path.join(spool, "rejected"), "3-1-c.json.reason", "unreadable");
    put(path.join(spool, "rejected"), "4-1-d.json", "{}");
    put(path.join(spool, "calls", "rejected"), "5-1-e.json", "{");
    put(path.join(spool, "calls", "rejected"), "5-1-e.json.reason", "shape");
    put(
      path.join(spool, "unregistered"),
      `${Date.now() - 2 * 86_400_000}-1-f.json`,
      JSON.stringify({ v: 2, kind: "message", project: "git:example/held" }),
    );
    fs.writeFileSync(
      path.join(sphicaHome, "capture.json"),
      JSON.stringify({ pruned: { at: "2026-10-01T00:00:00.000Z", count: 3 } }),
    );
    const raw = new DatabaseSync(path.join(sphicaHome, "sphica.db"));
    const call = (
      host: string | null,
      toolUse: string | null,
      called: string,
      session: string | null = null,
    ) =>
      raw
        .prepare(
          "insert into record_call (project_id, tool, host, caller_session, tool_use_id, mode, called_at) values (1, 'record_save', ?, ?, ?, 'interactive', ?)",
        )
        .run(host, session, toolUse, called);
    call("claude-code", "toolu_joined", "2026-10-05T00:00:00.000Z");
    raw
      .prepare(
        "insert into tool_call_observation (host, session_external, turn_id, tool_use_id, tool_name, owner_turn, observed_at) values ('claude-code', 'ext-s1', 't0', 'toolu_joined', 'mcp__plugin_sphica_record__record_save', 1, '2026-10-05T00:00:00.000Z')",
      )
      .run();
    call("claude-code", "toolu_wait", "2026-10-05T01:00:00.000Z");
    call("claude-code", "toolu_lost", "2026-10-05T02:00:00.000Z");
    call("claude-code", null, "2026-10-05T03:00:00.000Z");
    call("codex", null, "2026-10-05T04:00:00.000Z");
    call("codex", null, "2026-10-05T05:00:00.000Z", "codex-session");
    call(null, null, "2026-10-05T06:00:00.000Z");
    // A joined observation whose hook did not know the turn keeps its session's later replies out
    raw
      .prepare(
        "insert into session (id, project_id, host, external_id, started_at) values ('s-nt', 1, 'claude-code', 'ext-nt', '2026-10-05T00:00:00.000Z')",
      )
      .run();
    call("claude-code", "toolu_nt", "2026-10-05T08:00:00.000Z");
    raw
      .prepare(
        "insert into tool_call_observation (host, session_external, turn_id, tool_use_id, tool_name, owner_turn, observed_at) values ('claude-code', 'ext-nt', null, 'toolu_nt', 'mcp__plugin_sphica_record__record_save', 1, '2026-10-05T08:00:00.000Z')",
      )
      .run();
    // Another project with the same name is its own row, told apart by its key
    raw.prepare("insert into project (key, name) values ('git:gitlab.com/o/r', 'o/r')").run();
    raw
      .prepare(
        "insert into record_call (project_id, tool, host, tool_use_id, mode, called_at) values (2, 'record_save', 'claude-code', 'toolu_other', 'interactive', '2026-10-05T07:00:00.000Z')",
      )
      .run();
    raw.close();
    const out = sphica("doctor");
    assert.match(
      row(out, "Left-behind files"),
      /1 temporary file older than a minute in .*spool \(oldest 5 min, 40 bytes\)/,
    );
    assert.match(row(out, "Rejected records"), /2 records .*rejected.*: unknown 1, unreadable 1/);
    assert.match(row(out, "Held recordings"), /git:example\/held 1 \(oldest 2 days\)/);
    assert.match(row(out, "Last prune"), /3 waiting recordings dropped at 2026-10-01/);
    assert.match(row(out, "Observations to resend"), /1 record tool observation waits in .*calls/);
    assert.match(row(out, "Observations not sent"), /1 file .*calls.rejected.*: shape 1/);
    assert.doesNotMatch(row(out, "Observations not sent"), /adopt/);
    const adoption = out.split("\n").filter((l) => /△ AI adoption /.test(l));
    const local = (t: string) => new Date(t).toLocaleString("sv-SE");
    assert.equal(adoption.length, 5, out);
    assert.match(
      adoption.find((l) => l.includes("did not know")) ?? "",
      new RegExp(
        `o/r \\(git:github.com/o/r\\): Claude Code replies in 1 session from ${local("2026-10-05T08:00:00.000Z")} on are not adopted as AI decisions: a record tool's hook did not know the turn`,
      ),
    );
    assert.match(
      adoption.find((l) => l.includes("Claude Code") && l.includes("github")) ?? "",
      new RegExp(
        `o/r \\(git:github.com/o/r\\): Claude Code replies from ${local("2026-10-05T01:00:00.000Z")} on are not adopted as AI decisions: 3 record tool calls without a hook observation \\(1 waiting to be resent, 2 that cannot be\\)`,
      ),
    );
    assert.match(
      adoption.find((l) => l.includes("gitlab")) ?? "",
      new RegExp(
        `o/r \\(git:gitlab.com/o/r\\): Claude Code replies from ${local("2026-10-05T07:00:00.000Z")} on .*: 1 record tool call without a hook observation \\(0 waiting to be resent, 1 that cannot be\\)`,
      ),
    );
    assert.match(
      adoption.find((l) => l.includes("Codex")) ?? "",
      new RegExp(
        `o/r \\(git:github.com/o/r\\): Codex replies from ${local("2026-10-05T04:00:00.000Z")} on .*: 1 record tool call that named no session`,
      ),
    );
    assert.match(
      adoption.find((l) => l.includes("every host")) ?? "",
      new RegExp(
        `o/r \\(git:github.com/o/r\\): replies of every host from ${local("2026-10-05T06:00:00.000Z")} on .*: 1 record tool call that named no host`,
      ),
    );
    // A queue that cannot be read is unknown and fails, never 0 pending
    fs.rmSync(spool, { recursive: true });
    fs.writeFileSync(spool, "");
    const broken = sphica("doctor");
    assert.match(row(broken, "Recording"), /✗ Recording\s+the queue cannot be read \(ENOTDIR\)/);
    assert.doesNotMatch(row(broken, "Recording"), /0 pending/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("doctor's word splitting line: this Node matches the shipped samples, and a mismatch is a warning that does not offer reindex", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-cli-"));
  try {
    assert.match(runIn(home, "doctor").out, /Word splitting\s+matches the fixed samples \(ICU /);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
  const [first, ...rest] = SAMPLES;
  assert.ok(first);
  const off = splitLine([{ ...first, terms: [...first.terms, "zz-not-a-term"] }, ...rest], "1.0");
  assert.equal(off.mark, "warn");
  assert.match(
    off.text,
    new RegExp(`^1 of ${SAMPLES.length} fixed samples split differently with ICU 1\\.0`),
  );
  assert.doesNotMatch(off.text, /reindex/i);
});

test("doctor --audit-quotes reads the database without changing a byte of it, and does not go with --reindex", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-cli-")));
  const dir = path.join(home, "Projects", "here");
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir], { stdio: "ignore" });
  execFileSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/o/here.git"], {
    stdio: "ignore",
  });
  try {
    assert.match(runIn(home, "init", "--cwd", dir).out, /registered/);
    const file = path.join(home, ".sphica", "sphica.db");
    const bytes = () => fs.readFileSync(file).toString("base64");
    const before = bytes();
    const audit = runIn(home, "doctor", "--audit-quotes");
    assert.equal(audit.code, 0, audit.out);
    assert.match(audit.out, /^sphica doctor --audit-quotes$/m);
    assert.match(
      audit.out,
      /0 of 0 rows rest on words the quotation rule refuses\. Nothing was changed\./,
      audit.out,
    );
    assert.match(audit.out, /Not checked, since their words are not kept/);
    assert.equal(bytes(), before);

    const both = runIn(home, "doctor", "--audit-quotes", "--reindex");
    assert.notEqual(both.code, 0);
    assert.match(both.out, /--audit-quotes only reads, so it cannot go with --reindex/);
    assert.equal(bytes(), before);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
  // Without a database it says so and fails, like any command that needs one
  const none = run("doctor", "--audit-quotes");
  assert.notEqual(none.code, 0);
  assert.match(none.out, /No database at/, none.out);
});

// The review check and rename notes read a work tree through the git worker; doctor is where a refusal can be looked up
test("doctor says whether the git worker can use its directory for the work tree it is run in", () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sphica-cli-worker-")));
  const [home, tmp, repo] = ["home", "tmp", "repo"].map((name) => path.join(base, name)) as [
    string,
    string,
    string,
  ];
  const sub = path.join(repo, "src", "deep");
  for (const dir of [home, tmp, sub]) fs.mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", repo], { stdio: "ignore" });
  const doctor = (cwd: string, temp = tmp): string => {
    try {
      return execFileSync(process.execPath, [CLI, "doctor"], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          PATH: `${signedOut}${path.delimiter}${process.env.PATH ?? ""}`,
          HOME: home,
          USERPROFILE: home,
          TMPDIR: temp,
          TMP: temp,
          TEMP: temp,
        },
        timeout: 30_000,
      });
    } catch (e) {
      // No database here, so doctor exits 1; its report is what is read
      const err = e as { stdout?: string; stderr?: string };
      return `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
  };
  try {
    // A home Sphica was never set up in gets no line, and nothing is made in it
    assert.doesNotMatch(doctor(sub), /Git worker/);
    assert.ok(!fs.existsSync(path.join(home, ".sphica")));
    // A .sphica that is a link to nowhere is still Sphica's: the worker refuses it, and doctor says so
    fs.symlinkSync(path.join(base, "nowhere"), path.join(home, ".sphica"));
    assert.match(doctor(sub), /△ Git worker\s+would not start: .* is a link or not a directory\./);
    fs.rmSync(path.join(home, ".sphica"));
    fs.mkdirSync(path.join(home, ".sphica"));
    // From a subdirectory: the work tree's root is what is tried, and nothing is left behind
    assert.match(doctor(sub), /✓ Git worker\s+ready\n/);
    assert.deepEqual(fs.readdirSync(path.join(home, ".sphica", "git")), ["hooks"]);
    // A temp directory that holds the home
    const inTmp = doctor(sub, base);
    assert.match(
      inTmp,
      /△ Git worker\s+would not start: Sphica's git folder \(\.sphica\/git under your home directory\) overlaps the temp directory, which an agent can write\. Reviews cannot read this work tree until that changes\n/,
    );
    assert.ok(
      !(inTmp.split("\n").find((l) => l.includes("Git worker")) ?? base).includes(base),
      "no path of the machine in the reason",
    );
    assert.deepEqual(fs.readdirSync(path.join(home, ".sphica", "git")), ["hooks"]);
    // Something put into the hooks folder Sphica keeps empty
    const planted = path.join(home, ".sphica", "git", "hooks", "post-checkout");
    fs.writeFileSync(planted, "");
    assert.match(doctor(sub), /△ Git worker\s+would not start: the hooks folder inside .* holds files\./);
    fs.rmSync(planted);
    // The home itself as the work tree, asked from a folder below it: the root is what overlaps, not where doctor was run
    execFileSync("git", ["init", "-q", home], { stdio: "ignore" });
    const below = path.join(home, "proj", "sub");
    fs.mkdirSync(below, { recursive: true });
    assert.match(
      doctor(below),
      /△ Git worker\s+would not start: .* overlaps this work tree, which an agent can write\./,
    );
    // Outside git there is no work tree to read
    assert.doesNotMatch(doctor(tmp), /Git worker/);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
