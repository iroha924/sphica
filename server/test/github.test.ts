// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Harvest's read of a pull request and how it is stored: what each source keeps, new revisions for edited text, and the closed issues.
import "./isolate-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { inTransaction } from "../src/db.ts";
import { applyForget, previewForget } from "../src/forget.ts";
import {
  type Get,
  gh,
  ghUser,
  linkIssues,
  pullSourceIds,
  readPull,
  repoOf,
  storeItems,
} from "../src/github.ts";
import { SECTION_BEGIN, SECTION_END } from "../src/pr-section.ts";
import { readRefs } from "../src/read.ts";
import { at, insert, plan, project, statements, type TempDb, tempDb } from "./temp-db.ts";

/** Stores items in a transaction, as harvest does */
const store = (db: TempDb, projectId: number, items: Parameters<typeof storeItems>[2]) =>
  inTransaction(db.ingest, (trx) => storeItems(trx, projectId, items));

/** The sources a harvest of pull request n begun now would keep */
async function currentSources(db: TempDb, p: number, n: number) {
  const ids = await pullSourceIds(db.reader, p, n);
  return db.owner
    .prepare(
      `select kind, artifact, revision, text from source where id in (${ids.map(() => "?").join(", ")})`,
    )
    .all(...ids) as { kind: string; artifact: string; revision: number; text: string }[];
}

const sha = (c: string) => c.repeat(40);
const user = (login: string, id: number, type = "User") => ({ login, id, type });

/** Answers from a table by path, as gh would (lists come back whole). */
const fake =
  (pullBody: string): Get =>
  async (p) => {
    const answers: Record<string, unknown> = {
      "pulls/7": {
        number: 7,
        title: "Switch to pnpm",
        body: pullBody,
        html_url: "https://github.com/o/r/pull/7",
        created_at: "2026-03-17T09:00:00Z",
        merged_at: "2026-03-17T15:00:00+09:00",
        merged_by: user("hana", 1),
        user: user("hana", 1),
        author_association: "OWNER",
      },
      "issues/7/comments": [
        {
          id: 70,
          body: "Why not yarn?",
          user: user("dev", 2),
          author_association: "CONTRIBUTOR",
          created_at: "2026-03-17T10:00:00Z",
          html_url: "u",
        },
        {
          id: 71,
          body: "  ",
          user: user("dev", 2),
          author_association: "CONTRIBUTOR",
          created_at: "2026-03-17T10:00:00Z",
          html_url: "u",
        },
      ],
      "pulls/7/reviews": [
        {
          id: 72,
          body: "Looks right",
          state: "APPROVED",
          submitted_at: null,
          user: user("renovate", 3, "Bot"),
          html_url: "u",
        },
        { id: 73, body: "", state: "APPROVED", submitted_at: null, user: user("dev", 2), html_url: "u" },
      ],
      "pulls/7/comments": [
        {
          id: 74,
          body: "Consider OFF",
          user: user("dev", 2),
          author_association: "CONTRIBUTOR",
          created_at: "2026-03-17T12:00:00Z",
          html_url: "u",
          path: "src/db.ts",
          start_line: 4,
          line: 6,
          commit_id: sha("a"),
          diff_hunk: "@@ -1 +1 @@",
          in_reply_to_id: 70,
        },
        {
          id: 75,
          body: "outside",
          user: user("dev", 2),
          created_at: "2026-03-17T12:00:00Z",
          html_url: "u",
          path: "../x",
          line: null,
          commit_id: "short",
        },
      ],
      "pulls/7/commits": [
        {
          sha: sha("b"),
          author: user("hana", 1),
          commit: { message: "chore: pnpm", author: { date: "2026-03-17T14:00:00Z" } },
        },
      ],
      "issues/14": {
        number: 14,
        body: "Notes leak",
        html_url: "u",
        created_at: "2026-03-16T00:00:00Z",
        user: user("kai", 4),
        author_association: "MEMBER",
      },
      "issues/14/comments": [
        {
          id: 76,
          body: "Confirmed",
          user: user("kai", 4),
          author_association: "MEMBER",
          created_at: "2026-03-16T01:00:00Z",
          html_url: "u",
        },
      ],
      "issues/15": {
        number: 15,
        body: "a PR",
        html_url: "u",
        created_at: "2026-03-16T00:00:00Z",
        pull_request: {},
      },
    };
    const key = p.split("?")[0] ?? "";
    if (!(key in answers)) throw new Error(`no answer for ${p}`);
    return answers[key];
  };

test("closing references in owner/repo#N and URL form count for this repository only", async () => {
  const pull = await readPull(
    fake("Fixes o/r#14, resolves https://github.com/O/R/issues/15, and fixes other/x#16. Switch to pnpm."),
    7,
    "o/r",
  );
  assert.deepEqual(pull.closes, [14, 15]);
});

// GitHub hides HTML comments, and our own PR template's comments tell the author to put a closing reference: one inside closes nothing
test("closing references inside HTML comments, or after one left open, are not read", async () => {
  const template = fs.readFileSync(
    path.join(import.meta.dirname, "..", "..", ".github", "pull_request_template.md"),
    "utf8",
  );
  assert.deepEqual((await readPull(fake(`${template}\nFixes #14.`), 7)).closes, [14]);
  assert.deepEqual((await readPull(fake("Fixes #14 <!-- Closes #15 --> and more."), 7)).closes, [14]);
  assert.deepEqual((await readPull(fake("Fixes #14. <!-- left open\nCloses #15"), 7)).closes, [14]);
  // Many openers that never close are read in one pass, not once per opener
  const started = Date.now();
  assert.deepEqual((await readPull(fake(`Fixes #14 ${"<!--".repeat(200_000)} Closes #15`), 7)).closes, [14]);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
});

// The words of an older record are not this pull request's: the issue it names is never fetched
test("closing references inside a section of copied records are not read", async () => {
  const section = `${SECTION_BEGIN}\n1. decision\n   text: closes #15\n${SECTION_END}`;
  const asked: string[] = [];
  const get: Get = (p, all) => {
    asked.push(p);
    return fake(`Fixes #14.\n${section}\nDone.`)(p, all);
  };
  assert.deepEqual((await readPull(get, 7)).closes, [14]);
  assert.ok(!asked.some((p) => p.startsWith("issues/15")), asked.join(", "));
  assert.deepEqual((await readPull(fake(`Fixes\n${section}\n#14`), 7)).closes, []);
  // A comment left open before the section still hides what follows it
  assert.deepEqual((await readPull(fake(`Fixes #14 <!--\n${section}\nCloses #15`), 7)).closes, [14]);
  // Comments that open before the section and close inside it, and the other way round
  const around = `Fixes <!--\n${SECTION_BEGIN}\n-->\nx\n<!--\n${SECTION_END}\n--> #14`;
  assert.deepEqual((await readPull(fake(around), 7)).closes, []);
});

test("reads the body, comments, reviews, review comments with their position, commits, the merge, and closed issues", async () => {
  const pull = await readPull(fake("Fixes #14, closes #15, and fixes #7. Switch to pnpm."), 7);
  assert.equal(pull.title, "Switch to pnpm");
  assert.deepEqual(pull.closes, [14, 15]);
  assert.deepEqual(
    pull.items.map((i) => [i.kind, i.externalId]),
    [
      ["pr_body", "pr:7"],
      ["pr_comment", "comment:70"],
      // Empty ones too: text cleared after an earlier harvest becomes an empty current revision
      ["pr_comment", "comment:71"],
      ["review", "review:72"],
      ["review", "review:73"],
      ["review_comment", "review_comment:74"],
      ["review_comment", "review_comment:75"],
      ["commit_message", `commit:${sha("b")}`],
      ["pr_event", "pr:7#merged"],
      ["issue_body", "issue:14"],
      ["issue_comment", "comment:76"],
    ],
  );
  const review = pull.items[5];
  assert.deepEqual(
    [review?.path, review?.lines, review?.commit, review?.parent],
    ["src/db.ts", [4, 6], sha("a"), "review_comment:70"],
  );
  const outside = pull.items[6];
  assert.deepEqual([outside?.path, outside?.lines, outside?.commit], [null, null, null]);
  assert.equal(repoOf("git:github.com/o/r"), "o/r");
  assert.equal(repoOf("git:gitlab.com/o/r"), null);
  assert.equal(repoOf("local:x"), null);
});

test("a review comment on a path with a control character is kept without the path, which the database refuses", async () => {
  const base = fake("Switch to pnpm.");
  const get: Get = async (p, all) =>
    p.startsWith("pulls/7/comments")
      ? [
          {
            id: 77,
            body: "a bell in the name",
            user: user("dev", 2),
            created_at: "2026-03-17T12:30:00Z",
            html_url: "u",
            path: "src/a\u0007b.ts",
            line: 3,
            commit_id: sha("a"),
          },
        ]
      : base(p, all);
  const bell = (await readPull(get, 7)).items.find((i) => i.externalId === "review_comment:77");
  assert.ok(bell, "the comment is kept");
  assert.deepEqual([bell.path, bell.lines], [null, null]);
  const db = tempDb();
  try {
    await store(db, project(db), [bell]);
    assert.equal(
      db.owner.prepare("select path from source where external_id = 'review_comment:77'").get()?.path,
      null,
    );
  } finally {
    await db.done();
  }
});

test("stores sources with who wrote them, adds a revision only when text changed, and lists the current revisions with closed issues", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    insert(db, "owner_identity", {
      provider: "github",
      external_id: "1",
      login: "hana",
      bound_at: at("2026-01-01T00:00:00Z"),
    });
    const first = await readPull(fake("Fixes #14. Switch to pnpm."), 7);
    let ids: (number | null)[] = [];
    const asked = await statements(async () => {
      ids = await store(db, p, first.items);
    });
    // Each item is looked up by its id through the unique index of items, not by scanning the project's sources: once for its latest
    // revision, and once for the id of a revision just written (an empty item never stored has none)
    const lookups = asked.filter((s) => /^select .* from "source" .*"external_id" = \?/.test(s));
    assert.equal(lookups.length, first.items.length + ids.filter((id) => id !== null).length);
    for (const s of lookups) assert.match(plan(db, s), /source_item_once/, s);
    await inTransaction(db.ingest, (trx) => linkIssues(trx, p, 7, first.closes));
    await inTransaction(db.ingest, (trx) => linkIssues(trx, p, 7, first.closes));
    const kinds = db.owner
      .prepare(
        "select kind, author_kind, author_association, revision, available_at is not null as known, indexed from source order by id",
      )
      .all()
      .map((r) => [r.kind, r.author_kind, r.author_association, r.revision, r.known, r.indexed]);
    assert.deepEqual(kinds[0], ["pr_body", "owner", "OWNER", 1, 1, 1]);
    assert.deepEqual(kinds[2], ["review", "bot", null, 1, 1, 1]);
    assert.deepEqual(kinds[6], ["pr_event", "person", null, 1, 1, 0]);
    // A commit's author comes from the git email, which anyone can write: a bound id there never makes the owner's words
    assert.deepEqual(
      kinds.filter((k) => k[0] === "commit_message").map((k) => k[1]),
      ["person"],
    );
    assert.deepEqual(await store(db, p, first.items), ids, "unchanged text keeps its rows");
    const second = await readPull(fake("Fixes #14. Switch to pnpm. Edited."), 7);
    const again = await store(db, p, second.items);
    assert.notEqual(again[0], ids[0]);
    assert.deepEqual(again.slice(1), ids.slice(1));
    // A body that was always empty is not kept, but keeps its place: the ids line up with the items
    const blank = [
      { ...(first.items[0] as (typeof first.items)[number]), externalId: "blank", text: "" },
      ...first.items.slice(1),
    ];
    const placed = await store(db, p, blank);
    assert.deepEqual(placed, [null, ...ids.slice(1)]);
    // A review comment's diff hunk is masked like its body: a key in the changed code never lands in the database
    const withHunk = first.items.find((it) => it.hunk !== null) ?? first.items[0];
    const leaked = {
      ...(withHunk as (typeof first.items)[number]),
      externalId: "hunk-1",
      artifact: "pr:99",
      hunk: "+API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz0123",
    };
    await store(db, p, [leaked]);
    const hunk = String(
      db.owner.prepare("select diff_hunk from source where external_id = 'hunk-1'").get()?.diff_hunk,
    );
    assert.ok(!hunk.includes("sk-proj-abc") && hunk.includes("[redacted"), hunk);
    const current = await currentSources(db, p, 7);
    assert.equal(
      current.length,
      ids.filter((id) => id !== null).length,
      "only the current revision of each source",
    );
    assert.deepEqual(
      current.filter((s) => s.kind === "pr_body").map((s) => [s.revision, s.text]),
      [[2, "Fixes #14. Switch to pnpm. Edited."]],
    );
    assert.ok(current.some((s) => s.artifact === "issue:14"));
    // A cleared body becomes an empty current revision: the old text stays as history but is no longer what the pull request says
    await store(db, p, (await readPull(fake("   "), 7)).items);
    assert.deepEqual(
      (await currentSources(db, p, 7)).filter((s) => s.kind === "pr_body").map((s) => [s.revision, s.text]),
      [[3, ""]],
    );
    // The cleared body closes no issue: the next harvest drops the link, so the issue stops being part of the pull request
    await inTransaction(db.ingest, (trx) => linkIssues(trx, p, 7, []));
    assert.equal(
      (await currentSources(db, p, 7)).some((s) => s.artifact === "issue:14"),
      false,
    );
  } finally {
    await db.done();
  }
});

// A range can start on the old side and end on the new one, where the two line numbers count different files
// Clearing a comment, review, or issue body on GitHub is something said too: the empty text becomes the item's current revision, and the
// earlier words stay readable as what was said before
test("a cleared issue body, comment, review, and review comment become empty current revisions, as a cleared pull request body does", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    const said = (body: string | null, id: number) => ({
      id,
      body,
      user: user("dev", 2),
      author_association: "CONTRIBUTOR",
      created_at: "2026-03-17T10:00:00Z",
      html_url: "u",
    });
    // Each kind is cleared a different way GitHub can send it: null, empty, or only white space
    const pull =
      (cleared: boolean): Get =>
      async (q) =>
        (
          {
            "pulls/7": {
              number: 7,
              title: "t",
              body: "Fixes #14.",
              html_url: "u",
              created_at: "2026-03-17T09:00:00Z",
              merged_at: null,
              user: user("hana", 1),
              author_association: "OWNER",
            },
            "issues/7/comments": [said(cleared ? null : "Why not yarn?", 70), said("", 71)],
            "pulls/7/reviews": [
              { ...said(cleared ? "" : "Looks right", 72), state: "COMMENTED", submitted_at: null },
            ],
            "pulls/7/comments": [
              { ...said(cleared ? " \n " : "Consider OFF", 74), path: "src/db.ts", line: 6 },
            ],
            "pulls/7/commits": [],
            "issues/14": { ...said(cleared ? null : "Notes leak", 14), number: 14 },
            "issues/14/comments": [said(cleared ? "" : "Confirmed", 76)],
          } as Record<string, unknown>
        )[q.split("?")[0] ?? ""];
    await store(db, p, (await readPull(pull(false), 7, "o/r")).items);
    await inTransaction(db.ingest, (trx) => linkIssues(trx, p, 7, [14]));
    const before = Number(db.owner.prepare("select count(*) as n from source").get()?.n);
    await store(db, p, (await readPull(pull(true), 7, "o/r")).items);
    const kinds = ["pr_comment", "review", "review_comment", "issue_body", "issue_comment"];
    const current = (await currentSources(db, p, 7)).filter((s) => kinds.includes(s.kind));
    assert.deepEqual(
      current.map((s) => [s.kind, s.revision, s.text]).sort(),
      kinds.map((k) => [k, 2, ""]).sort(),
    );
    // The earlier words stay as what was said before
    const old = db.owner.prepare("select id from source where text = 'Why not yarn?'").get()?.id;
    assert.match(await readRefs(db.reader, p, [`s${old}`], null), /Why not yarn\?/);
    // Cleared again, nothing is added; an item never stored with text is not stored empty
    await store(db, p, (await readPull(pull(true), 7, "o/r")).items);
    assert.equal(
      Number(db.owner.prepare("select count(*) as n from source").get()?.n),
      before + kinds.length,
    );
    assert.equal(
      db.owner.prepare("select count(*) as n from source where external_id = 'comment:71'").get()?.n,
      0,
    );
  } finally {
    await db.done();
  }
});

test("a review comment range that runs backwards or across sides keeps only its end line, and the harvest still stores", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    const comment = (id: number, range: Record<string, unknown>) => ({
      id,
      body: `comment ${id}`,
      user: user("dev", 2),
      author_association: "CONTRIBUTOR",
      created_at: "2026-03-17T12:00:00Z",
      html_url: "u",
      path: "src/db.ts",
      commit_id: sha("a"),
      ...range,
    });
    const base = fake("Switch to pnpm.");
    const get: Get = async (q, all) =>
      q.startsWith("pulls/7/comments")
        ? [
            comment(80, { start_line: 9, line: 3, start_side: "RIGHT", side: "RIGHT" }),
            comment(81, { start_line: 2, line: 5, start_side: "LEFT", side: "RIGHT" }),
            comment(82, { start_line: 4, line: 6, start_side: "RIGHT", side: "RIGHT" }),
            comment(83, { start_line: null, line: 7, start_side: null, side: "RIGHT" }),
          ]
        : base(q, all);
    const read = await readPull(get, 7);
    await store(db, p, read.items);
    const rows = db.owner
      .prepare(
        "select external_id, line_start, line_end from source where kind = 'review_comment' order by external_id",
      )
      .all();
    assert.deepEqual(
      rows.map((r) => ({ ...r })),
      [
        { external_id: "review_comment:80", line_start: 3, line_end: 3 },
        { external_id: "review_comment:81", line_start: 5, line_end: 5 },
        { external_id: "review_comment:82", line_start: 4, line_end: 6 },
        { external_id: "review_comment:83", line_start: 7, line_end: 7 },
      ],
    );
    assert.ok(db.owner.prepare("select 1 from source where kind = 'pr_body'").get());
  } finally {
    await db.done();
  }
});

// Pull request data is written by anyone: a listing larger than the cap stops with a reason instead of filling memory
test("a gh listing over the size cap is refused with a reason", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-fake-gh-"));
  const saved = process.env.PATH;
  try {
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!/bin/sh\nexec "${process.execPath}" -e 'process.stdout.write("[[" + "\\"x\\",".repeat(6e6) + "\\"x\\"]]")'\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
    await assert.rejects(
      gh("o/r")("pulls/1/comments?per_page=100", true),
      /too large to read \(over 16 MB\)/,
    );
  } finally {
    process.env.PATH = saved;
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

/** Puts a gh first on PATH that saves its arguments and answers with `out` and `status`, runs `body`, then restores PATH. */
async function withGh(
  out: string,
  status: number,
  body: (args: () => string[]) => Promise<void>,
): Promise<void> {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-fake-gh-"));
  const saved = process.env.PATH;
  const log = path.join(bin, "args.json");
  try {
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\nprocess.stdout.write(${JSON.stringify(out)});\nprocess.exit(${status});\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
    await body(() => JSON.parse(fs.readFileSync(log, "utf8")) as string[]);
  } finally {
    process.env.PATH = saved;
    fs.rmSync(bin, { recursive: true, force: true });
  }
}

// GH_HOST or an enterprise host must not answer for github.com: an id from another host would be taken as a github.com account
test("gh reads pull requests and the signed-in user from github.com only", async () => {
  await withGh("{}", 0, async (args) => {
    await gh("o/r")("pulls/1");
    assert.deepEqual(args(), ["api", "repos/o/r/pulls/1", "--hostname", "github.com"]);
  });
  await withGh(JSON.stringify({ id: 42, login: "hana-1", type: "User" }), 0, async (args) => {
    assert.deepEqual(await ghUser(), { ok: true, id: 42, login: "hana-1" });
    assert.deepEqual(args(), ["api", "user", "--hostname", "github.com"]);
  });
  // An Enterprise Managed User on github.com carries an underscore and a short code in the login
  await withGh(JSON.stringify({ id: 43, login: "mona-cat_octo" }), 0, async () => {
    assert.deepEqual(await ghUser(), { ok: true, id: 43, login: "mona-cat_octo" });
  });
  // 39 characters is GitHub's longest login; 40 is refused below
  await withGh(JSON.stringify({ id: 44, login: "a".repeat(39) }), 0, async () => {
    assert.deepEqual(await ghUser(), { ok: true, id: 44, login: "a".repeat(39) });
  });
});

// gh runs outside the agent's sandbox: started in the agent's repository, or with its GIT_* variables, it could read that repository's config
test("gh starts at HOME, outside the repository, without GIT_ variables", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-fake-gh-"));
  const log = path.join(bin, "seen.json");
  const saved = {
    PATH: process.env.PATH,
    GIT_DIR: process.env.GIT_DIR,
    git_work_tree: process.env.git_work_tree,
    TMPDIR: process.env.TMPDIR,
    TMP: process.env.TMP,
    TEMP: process.env.TEMP,
  };
  try {
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!${process.execPath}\nconst fs = require("node:fs");\nfs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), git: Object.keys(process.env).filter((k) => /^GIT_/i.test(k)) }));\nprocess.stdout.write(process.argv[3] === "user" ? '{"id":42,"login":"hana"}' : "{}");\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}${path.delimiter}${saved.PATH ?? ""}`;
    process.env.GIT_DIR = path.join(bin, "elsewhere");
    process.env.git_work_tree = bin;
    // A temp directory that cannot be written plays no part: gh makes nothing there
    process.env.TMPDIR = path.join(bin, "missing");
    process.env.TMP = process.env.TMPDIR;
    process.env.TEMP = process.env.TMPDIR;
    assert.deepEqual(await ghUser(), { ok: true, id: 42, login: "hana" });
    for (const call of [() => ghUser(), () => gh("o/r")("pulls/1")]) {
      await call();
      const seen = JSON.parse(fs.readFileSync(log, "utf8")) as { cwd: string; git: string[] };
      assert.equal(fs.realpathSync(seen.cwd), fs.realpathSync(os.homedir()));
      assert.deepEqual(seen.git, []);
    }
  } finally {
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

// CLICOLOR_FORCE makes gh color its JSON even into a pipe (measured with gh 2.97), which no longer parses
test("gh is asked for plain JSON even when the owner forces color", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-fake-gh-"));
  const saved = { PATH: process.env.PATH, CLICOLOR_FORCE: process.env.CLICOLOR_FORCE };
  try {
    const colors = "const f = process.env.CLICOLOR_FORCE; const c = f && f !== '0';";
    const out = (json: string) =>
      `process.stdout.write(c ? "\\u001b[1;37m" + ${JSON.stringify(json)} + "\\u001b[m" : ${JSON.stringify(json)});`;
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!${process.execPath}\n${colors}\nif (process.argv[3] === "user") ${out('{"id":42,"login":"hana"}')} else ${out("{}")}\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}${path.delimiter}${saved.PATH ?? ""}`;
    process.env.CLICOLOR_FORCE = "1";
    assert.deepEqual(await ghUser(), { ok: true, id: 42, login: "hana" });
    assert.deepEqual(await gh("o/r")("pulls/1"), {});
  } finally {
    process.env.PATH = saved.PATH;
    if (saved.CLICOLOR_FORCE === undefined) delete process.env.CLICOLOR_FORCE;
    else process.env.CLICOLOR_FORCE = saved.CLICOLOR_FORCE;
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

// A gh stuck on the network must not hold harvest_begin or glean_fetch, even one that ignores SIGTERM
test("a gh api call that never answers fails with the path it read", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-fake-gh-"));
  const saved = process.env.PATH;
  try {
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!${process.execPath}\nprocess.on('SIGTERM', () => {}); setTimeout(() => {}, 20_000);\n`,
      { mode: 0o755 },
    );
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
    const started = Date.now();
    await assert.rejects(
      gh("o/r", 500)("pulls/1/comments?per_page=100", true),
      /^Error: pulls\/1\/comments did not answer within 0\.5 seconds$/,
    );
    assert.ok(Date.now() - started < 10_000);
  } finally {
    process.env.PATH = saved;
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

// A gh stuck on the network must not hold init, even one that ignores SIGTERM: it gives up and init goes on to register the repository
test("a gh that never answers is given up on as failed", async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-fake-gh-"));
  const saved = process.env.PATH;
  try {
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!${process.execPath}\nprocess.on('SIGTERM', () => {}); setTimeout(() => {}, 20_000);\n`,
      {
        mode: 0o755,
      },
    );
    process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
    const started = Date.now();
    assert.deepEqual(await ghUser(500), { ok: false, reason: "failed" });
    assert.ok(Date.now() - started < 10_000);
  } finally {
    process.env.PATH = saved;
    fs.rmSync(bin, { recursive: true, force: true });
  }
});

test("a signed-out gh, a missing gh, and an answer that is not a user are told apart", async () => {
  await withGh("", 1, async () => {
    assert.deepEqual(await ghUser(), { ok: false, reason: "failed" });
  });
  // Ended by a signal, gh ran but gave no answer; an answer larger than a user can be is not one
  for (const [script, reason] of [
    ["process.kill(process.pid, 'SIGKILL');", "failed"],
    ["process.stdout.write('x'.repeat(2 * 1024 * 1024));", "unexpected"],
  ] as const) {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-fake-gh-"));
    const saved = process.env.PATH;
    try {
      fs.writeFileSync(path.join(bin, "gh"), `#!${process.execPath}\n${script}\n`, { mode: 0o755 });
      process.env.PATH = `${bin}${path.delimiter}${saved ?? ""}`;
      assert.deepEqual(await ghUser(), { ok: false, reason }, script);
    } finally {
      process.env.PATH = saved;
      fs.rmSync(bin, { recursive: true, force: true });
    }
  }
  for (const answer of [
    "not json",
    "null",
    JSON.stringify({ login: "hana" }),
    JSON.stringify({ id: 0, login: "hana" }),
    JSON.stringify({ id: "42", login: "hana" }),
    JSON.stringify({ id: 2 ** 60, login: "hana" }),
    JSON.stringify({ id: 42, login: "" }),
    JSON.stringify({ id: 42, login: "-hana" }),
    JSON.stringify({ id: 42, login: "hana\nok" }),
    JSON.stringify({ id: 42, login: "a".repeat(40) }),
  ])
    await withGh(answer, 0, async () => {
      assert.deepEqual(await ghUser(), { ok: false, reason: "unexpected" }, answer);
    });
  const saved = process.env.PATH;
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "sphica-no-gh-"));
  try {
    process.env.PATH = empty;
    assert.deepEqual(await ghUser(), { ok: false, reason: "missing" });
    // A gh that cannot be started never ran, so it is not reported as signed out
    fs.writeFileSync(path.join(empty, "gh"), "", { mode: 0o644 });
    assert.deepEqual(await ghUser(), { ok: false, reason: "missing" });
  } finally {
    process.env.PATH = saved;
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test("tombstone: harvest does not store an item the owner forgot, and stores it again only with changed text", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    const first = await readPull(fake("Switch to pnpm."), 7);
    const ids = await store(db, p, first.items);
    const body = ids[0] as number;
    await applyForget(db.file, p, [body], await previewForget(db.file, p, [body]));
    const again = await store(db, p, first.items);
    assert.deepEqual(again, [null, ...ids.slice(1)]);
    assert.equal(db.owner.prepare("select count(*) as n from source where kind = 'pr_body'").get()?.n, 0);
    const edited = await store(db, p, (await readPull(fake("Switch to pnpm. Edited."), 7)).items);
    assert.equal(typeof edited[0], "number");
    // An edit's time is not in the REST response, so a revision after a forgotten one has no known time it became visible
    assert.equal(
      db.owner.prepare("select available_at from source where kind = 'pr_body'").get()?.available_at,
      null,
    );
    assert.equal(
      db.owner.prepare("select text from source where kind = 'pr_body'").get()?.text,
      "Switch to pnpm. Edited.",
    );
  } finally {
    await db.done();
  }
});

test("tombstone: after the newest revision is forgotten, an older one is not shown as current, and the next text takes a new revision", async () => {
  const db = tempDb();
  try {
    const p = project(db);
    await store(db, p, (await readPull(fake("Version A."), 7)).items);
    const b = (await store(db, p, (await readPull(fake("Version B."), 7)).items))[0] as number;
    await applyForget(db.file, p, [b], await previewForget(db.file, p, [b]));
    await store(db, p, (await readPull(fake("Version B."), 7)).items);
    const bodies = (await currentSources(db, p, 7)).filter((s) => s.kind === "pr_body");
    assert.deepEqual(bodies, [], "version A is not the pull request's current body");
    await store(db, p, (await readPull(fake("Version C."), 7)).items);
    assert.deepEqual(
      (await currentSources(db, p, 7)).filter((s) => s.kind === "pr_body").map((s) => [s.text, s.revision]),
      [["Version C.", 3]],
    );
  } finally {
    await db.done();
  }
});
