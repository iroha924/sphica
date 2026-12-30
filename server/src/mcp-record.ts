#!/usr/bin/env node
// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The record MCP server: the trace, harvest, and glean Skills write through it (the ingest connection). The read server (mcp.ts) stays
// reader-only. Every record write is bound to a run begin issued for one project and target; the record never names them. The forget
// Skill's forget_apply is the one exception: it removes sources on the forget connection, only after the owner confirms in the host.
// The project is the host's workspace: Claude Code's CLAUDE_PROJECT_DIR, or the session directory Codex puts in each call's _meta (it
// starts this server in the plugin root). A cwd argument naming another project is refused, so text read in one project cannot steer a write into another.

import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import type { Kysely } from "kysely";
import { z } from "zod";
import { callerOf } from "./caller.ts";
import { flush, TOOL_FLUSH_BUDGET_MS } from "./capture.ts";
import type { DB } from "./db-types.ts";
import { openWriter } from "./db-write.ts";
import { dbFile } from "./db.ts";
import {
  beginGlean,
  beginHarvest,
  beginTrace,
  checkText,
  contextText,
  gleanFetch,
  pendingText,
  RecordRefused,
  saveText,
} from "./extract.ts";
import { applyForget, forgetQuestion, forgetWords, previewForget } from "./forget.ts";
import { framed } from "./frame.ts";
import { gh, repoOf } from "./github.ts";
import { sessionId } from "./knowledge.ts";
import { inline } from "./panel.ts";
import { ROOT, versionAt } from "./plugin.ts";
import { hostWorkspace, type Place, projectId, writePlace } from "./project.ts";
import { withinBudget } from "./reply-budget.ts";
import { CURSOR, firstPage, forgetKept, morePage } from "./result-pages.ts";
import { requireRuntime } from "./sqlite.ts";
import { stopOnOverflow } from "./stdio-limit.ts";
import { head, plural, reason, skill } from "./text.ts";
import { callSession, logCall } from "./trace.ts";

requireRuntime();
let db: Kysely<DB> | null = null;
/** Opened on the first call, so the server starts even before init */
const conn = () => {
  db ??= openWriter("ingest");
  return db;
};

const reply = (t: string, isError = false) => ({
  content: [{ type: "text" as const, text: t }],
  ...(isError ? { isError: true } : {}),
});

async function projectOf(cwd: string | undefined, meta: unknown): Promise<Place & { projectId: number }> {
  // Codex's _meta first: a Codex started from a Claude Code shell inherits CLAUDE_PROJECT_DIR
  const workspace = hostWorkspace(meta) || process.env.CLAUDE_PROJECT_DIR;
  if (!workspace)
    throw new Error(
      "The host did not say which workspace this session is in, so nothing is written (update Claude Code or Codex)",
    );
  const place = writePlace(workspace, cwd);
  if (!place) throw new Error(`This directory is not in a registered project (run ${skill("init")} there)`);
  const id = await projectId(conn(), place.key);
  if (id === null)
    throw new Error(
      `${head(inline(place.name), 200)} is not registered with Sphica (run ${skill("init")} there)`,
    );
  return { ...place, projectId: id };
}

/**
 * The project, and the call logged before anything else runs: who called comes only from what the host passed (callerOf). A call that
 * cannot be logged does nothing, so no record tool ever runs unlogged.
 */
async function called(name: string, cwd: string | undefined, meta: unknown) {
  const p = await projectOf(cwd, meta);
  const by = callerOf(meta);
  return { p, by, call: await logCall(conn(), p.projectId, name, by) };
}

/** Runs a tool body, turning a failure into an error reply the agent can read. A refused save is its own reply, already within size */
const tool = (fn: () => Promise<string>) =>
  fn().then(
    (t) => reply(t),
    (e) => reply(e instanceof RecordRefused ? e.message : `Sphica: ${head(reason(e), 2000)}`, true),
  );

const server = new McpServer(
  { name: "sphica-record", version: versionAt(ROOT) ?? "unknown" },
  {
    // Asks Codex to name the session's directory in each call's _meta (hostWorkspace)
    capabilities: { experimental: { "codex/sandbox-state-meta": {} } },
    instructions: [
      "Writes Sphica records for the trace, harvest, glean, and forget Skills; init only lists sessions with trace_pending. Use these tools only while running one of those Skills.",
      "Flow: begin (trace_begin, harvest_begin, or glean_begin) returns a run id; context shows what the run may cite; check the record; save it.",
      "Always pass the repository root as cwd.",
    ].join("\n"),
  },
);

const CWD = z
  .string()
  .optional()
  .describe("The repository root (Claude Code's project directory is used when available)");
const RUN = z.string().min(1).max(40).describe("The run id begin returned");
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const RECORD = z.record(z.string(), z.unknown()).describe("The record, as the Skill describes");
const AUTO = z
  .boolean()
  .optional()
  .describe(
    "true when tracing without the owner's request: pending lists recent sessions with any message not traced yet, oldest first, and context starts at the first such message after a few earlier ones and stops after a page limit",
  );

server.registerTool(
  "trace_pending",
  {
    title: "Sessions not traced yet",
    description:
      "Lists this project's captured sessions with owner messages no trace has looked at, then apart those whose last owner message is over 14 days old.",
    inputSchema: z.object({ auto: AUTO, cwd: CWD }).strict(),
    annotations: READ,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p, by, call } = await called("trace_pending", a.cwd, ctx.mcpReq._meta);
      // The session-start notice reads the session's log and this reads the call: when they disagree, nothing is traced unasked
      if (a.auto && by.host === "codex" && by.mode !== "interactive")
        return "Sphica did not see a person start this Codex turn in the session's own thread (a child thread, codex exec, or a client it does not know), so the automatic trace does nothing this time.";
      // The caller's own session is still being written: an automatic trace leaves it out, and the explicit list marks it
      // Sent before the caller is looked up: what the hook saw of this call may still be waiting too
      await flush(undefined, TOOL_FLUSH_BUDGET_MS).catch(() => {});
      const caller = await callSession(conn(), call);
      return pendingText(conn(), p.projectId, undefined, {
        auto: a.auto,
        skip: a.auto ? caller : undefined,
        current: caller && sessionId(p.projectId, caller.host, caller.session),
      });
    }),
);

server.registerTool(
  "trace_begin",
  {
    title: "Begin tracing a session",
    description:
      "Binds a run to one captured session of this project and returns its id. session is an id from trace_pending, or this session's id.",
    inputSchema: z.object({ session: z.string().min(1).max(200).optional(), cwd: CWD }).strict(),
    annotations: WRITE,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p, call } = await called("trace_begin", a.cwd, ctx.mcpReq._meta);
      return `run: ${await beginTrace(conn(), p.projectId, a.session, call)}\nNext: record_context with this run.`;
    }),
);

server.registerTool(
  "harvest_begin",
  {
    title: "Begin harvesting a pull request",
    description:
      "Reads a pull request of this repository and the issues it closes through gh (read only), keeps them as sources, and returns a run id.",
    inputSchema: z.object({ pr: z.number().int().positive(), cwd: CWD }).strict(),
    annotations: { ...WRITE, openWorldHint: true },
  },
  async (a, ctx) =>
    tool(async () => {
      const { p, call } = await called("harvest_begin", a.cwd, ctx.mcpReq._meta);
      const repo = repoOf(p.key);
      if (!repo) throw new Error(`${p.name} is not on github.com, so there is no pull request to read`);
      const r = await beginHarvest(conn(), p.projectId, a.pr, gh(repo), call);
      return `run: ${r.run}\n${r.sources} sources kept. Next: record_context with this run.`;
    }),
);

server.registerTool(
  "glean_begin",
  {
    title: "Begin gleaning",
    description:
      "Binds a run to this session, whose owner messages are the evidence glean cites, and returns its id. session is this session's id.",
    inputSchema: z.object({ session: z.string().min(1).max(200).optional(), cwd: CWD }).strict(),
    annotations: WRITE,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p, call } = await called("glean_begin", a.cwd, ctx.mcpReq._meta);
      return `run: ${await beginGlean(conn(), p.projectId, a.session, call)}\nNext: record_context with this run.`;
    }),
);

server.registerTool(
  "glean_fetch",
  {
    title: "Keep an issue or pull request the owner named",
    description:
      "Reads a GitHub issue or pull request URL of this repository through gh (read only), keeps it as sources, says how many, and lists their refs with who wrote each (read a source with read). Refs that do not fit the reply are read with record_more; everything is kept either way.",
    inputSchema: z.object({ run: RUN, url: z.string().url().max(500), cwd: CWD }).strict(),
    annotations: { ...WRITE, openWorldHint: true },
  },
  async (a, ctx) =>
    tool(async () => {
      const { p } = await called("glean_fetch", a.cwd, ctx.mcpReq._meta);
      return gleanFetch(conn(), a.run, p, a.url, gh(repoOf(p.key) ?? ""));
    }),
);

server.registerTool(
  "record_context",
  {
    title: "What a run may cite",
    description:
      "Prints the run's sources with their refs (s<id>) and this project's live records, a page at a time. A page that ends with " +
      "'call record_context with after' names the after to pass for the next one, and the last page names none. A source too long " +
      "for a page says where read goes on. Saving counts as looked at only the sources shown and those the record quotes.",
    inputSchema: z
      .object({
        run: RUN,
        after: z
          .string()
          .regex(
            /^(s[1-9][0-9]{0,15}|t[0-9a-f]{8}\.[0-9]{1,15})$/,
            "the after the previous page named, such as s12",
          )
          .optional()
          .describe("The after the previous page named, to read the next page"),
        auto: AUTO,
        cwd: CWD,
      })
      .strict(),
    annotations: READ,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p } = await called("record_context", a.cwd, ctx.mcpReq._meta);
      return framed(
        await contextText(conn(), a.run, p.projectId, p.root, a.after, a.auto, ctx.mcpReq.signal),
      );
    }),
);

server.registerTool(
  "record_check",
  {
    title: "Check a record",
    description:
      "Checks a record by running the save in a transaction that rolls back: it refuses what record_save would refuse and says what would become of each record (would be active, would stay a candidate, would be superseded), writing nothing. The verdict and the counts come first; lines that do not fit are read with record_more.",
    inputSchema: z.object({ run: RUN, record: RECORD, cwd: CWD }).strict(),
    annotations: READ,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p, call } = await called("record_check", a.cwd, ctx.mcpReq._meta);
      return (await checkText(conn(), a.run, p.projectId, p.root, a.record, call)).text;
    }),
);

server.registerTool(
  "record_save",
  {
    title: "Save a record",
    description:
      "Checks and saves a record for the run in one transaction. A run saves once. The reply starts with the verdict: saved, or the number of errors when the record is refused (nothing is saved then). Lines that do not fit are read with record_more, which saves nothing again.",
    inputSchema: z.object({ run: RUN, record: RECORD, cwd: CWD }).strict(),
    annotations: WRITE,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p, call } = await called("record_save", a.cwd, ctx.mcpReq._meta);
      return saveText(conn(), a.run, p.projectId, p.root, a.record, undefined, call);
    }),
);

const SOURCES = z
  .array(z.string().regex(/^s[1-9][0-9]{0,15}$/))
  .min(1)
  .max(50)
  .describe("Sources to forget, as search and read show them (s12)");
const idsOf = (refs: string[]) => refs.map((r) => Number(r.slice(1)));
/** How long the owner has to answer the confirmation. The SDK's default request timeout (60 s) is too short for a person */
const ANSWER_MS = 10 * 60 * 1000;

server.registerTool(
  "forget_preview",
  {
    title: "What forgetting sources would do",
    description:
      "Shows every source that would be removed, how many records are affected and what becomes of them, and then the records (those that do not fit are read with record_more). Changes nothing. Never shows the text.",
    inputSchema: z.object({ sources: SOURCES, cwd: CWD }).strict(),
    annotations: READ,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p } = await called("forget_preview", a.cwd, ctx.mcpReq._meta);
      const w = forgetWords(await previewForget(dbFile(), p.projectId, idsOf(a.sources)), dbFile());
      return firstPage({ kind: "forget_preview", projectId: p.projectId, lead: w.must, lines: w.records });
    }),
);

server.registerTool(
  "forget_apply",
  {
    title: "Forget sources",
    description:
      "Asks the owner in the host to confirm by typing the number of sources, then removes them, their index entries, and the bytes left in the file, and judges the records that cited them again. Nothing is removed without that answer.",
    inputSchema: z.object({ sources: SOURCES, cwd: CWD }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  async (a, ctx) =>
    tool(async () => {
      const { p } = await called("forget_apply", a.cwd, ctx.mcpReq._meta);
      const ids = idsOf(a.sources);
      const seen = await previewForget(dbFile(), p.projectId, ids);
      const n = seen.sources.length;
      // Only the cleanup runs for ids forgotten earlier: nothing left to confirm
      if (n > 0) {
        // The model cannot answer this: the host shows it to the person. Anything but a matching typed count stops here
        const refused = (why: string) => new Error(`${why}, so nothing was forgotten`);
        if (!server.server.getClientCapabilities()?.elicitation)
          throw refused(
            "This host cannot ask you directly (run forget in an interactive Claude Code or Codex session)",
          );
        let answer: Awaited<ReturnType<typeof server.server.elicitInput>>;
        try {
          answer = await server.server.elicitInput(
            {
              mode: "form",
              message: forgetQuestion(seen, dbFile()),
              requestedSchema: {
                type: "object",
                properties: {
                  confirm: {
                    type: "string",
                    title: "Number of sources",
                    description: `Type ${n} to forget ${plural(n, "source")}`,
                  },
                },
                required: ["confirm"],
              },
            },
            { timeout: ANSWER_MS, signal: ctx.mcpReq.signal },
          );
        } catch (e) {
          throw refused(`The confirmation did not come back (${head(reason(e), 200)})`);
        }
        // The host gave up on this call: an answer arriving after that must not act on its own
        if (ctx.mcpReq.signal.aborted) throw refused("The call was cancelled");
        if (answer.action !== "accept")
          throw refused(`You ${answer.action === "decline" ? "declined" : "cancelled"}`);
        if (String(answer.content?.confirm ?? "").trim() !== String(n))
          throw refused(`The number typed does not match ${n}`);
      }
      const done = await applyForget(dbFile(), p.projectId, ids, seen, ctx.mcpReq.signal);
      // Results kept from earlier calls may quote what was just forgotten
      forgetKept(p.projectId);
      const w = forgetWords(done.outcome, dbFile());
      // Whether the bytes are gone is said with what was forgotten, before the records: a reply that carries only some still says it
      return firstPage({
        kind: "forget_apply",
        projectId: p.projectId,
        lead: [
          n ? `Forgot ${plural(n, "source")}.` : "Nothing new to forget.",
          done.unfinished === null
            ? "The deleted text was cleared from the database file."
            : `Clearing the deleted text from the database file did not finish (${done.unfinished}), so it may stay there until you run forget_apply with the same sources again.`,
          ...w.must,
        ],
        lines: w.records,
      });
    }),
);

server.registerTool(
  "record_more",
  {
    title: "The rest of a result",
    description:
      "Reads on from where a reply of this server stopped to stay within its size: pass the cursor that reply named. Nothing is " +
      "checked, saved, fetched, or forgotten again. The same cursor gives the same page.",
    inputSchema: z
      .object({
        cursor: z.string().regex(CURSOR, "the cursor a reply named").describe("The cursor the reply named"),
        cwd: CWD,
      })
      .strict(),
    annotations: READ,
  },
  async (a, ctx) =>
    tool(async () => {
      const { p } = await called("record_more", a.cwd, ctx.mcpReq._meta);
      return morePage(a.cursor, p.projectId);
    }),
);

// An error the SDK builds itself repeats what the caller sent, so it is cut where the server sends
const transport = new StdioServerTransport();
const send = transport.send.bind(transport);
transport.send = (message) => send(withinBudget(message));
await server.connect(transport);
stopOnOverflow(transport);
