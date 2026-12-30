# Features

English | [日本語](ja/features.md)

Everything Sphica does, with the details the [README](../README.md) leaves out.
In Codex, write `$sphica:trace` where this page says `/sphica:trace`; the other commands are named the same way.

## Recording

### Automatic recording

Sphica keeps your prompts, the agent's final reply for each turn, and the paths of the files a turn changed (by the edit tools, or seen in `git status` at the turn's end).
[What gets recorded](data.md) has the exceptions.

### Records with their sources

`/sphica:trace` turns a session into records: decisions with the options rejected and why, constraints, implementations, findings, dead ends, and open questions. Every record quotes the exact words it came from. A decision counts as adopted in two ways: you said so (your decision), or the agent decided it itself in that session and its reply says so (an AI's decision). An AI's decision is shown as one, never replaces yours, and is never used for public interfaces, security and permissions, releases, or forgetting.

Records are never rewritten: a correction is a new record that supersedes the old one, and the history stays.
The agent is told to treat records as history, not instructions, and to trust the code when a record and the current code disagree.

### Traced without asking

When you start a new session from the terminal and sessions from the last 14 days wait to be traced, the agent is asked to trace up to two of them, oldest first, after your request is done. It does not in a conversation where `/sphica:init --history` already asked you about tracing. Run `/sphica:trace` yourself to keep something right away, and `/sphica:trace pending` for older sessions. To turn the automatic trace off, see [Settings](settings.md); recording and your own `/sphica:trace` keep working.

### Pull requests

`/sphica:harvest <number>` keeps a GitHub pull request (body, comments, reviews, review comments, commits, and up to five issues the body says it closes) and records what it decided. A reviewer's suggestion stays a proposal unless the owner or a maintainer adopted it; a merge alone adopts nothing.

### Evidence found later

`/sphica:glean` adds evidence and corrections to existing records. It asks you for the source (an issue URL, the file and line, meeting notes) before saving; a claim without one is kept only as unsourced and never used as fact.
Run it with what you found, such as "the ops notes say…" or "Kimura said the team agreed".

### Import past sessions

`/sphica:init --history` also imports the repository's past sessions from the hosts' own logs: Claude Code's transcripts under `~/.claude/projects` and Codex's rollouts under `~/.codex/sessions`.
Claude Code deletes transcripts older than `cleanupPeriodDays` (30 days by default), so import soon after installing.

It writes them the way recording does: your messages, each turn's last reply, AskUserQuestion answers, and files an edit tool changed (not the files git status would have shown).

- **What counts as yours.** Only what a log marks as typed by you (and AskUserQuestion answers) is taken as yours; Claude Code's system reminders in front of a prompt are not. A log cannot show that an agent started an interactive session, so a session an agent opened in a terminal looks like yours.
- **What is left out.** Subagents, headless runs (`claude -p`), and every `codex exec` run. A Codex log cannot tell an exec you started from one an agent started, so this is narrower than live recording, which keeps the exec runs you start yourself.
- **Running it again.** A session already in the database, or still waiting to be sent by recording, is skipped, so running it again adds nothing. So is a session in which no message is marked as yours, which a later import can still read.

After an import you can search the words of those conversations, but not their decisions yet: those come from tracing. So Sphica offers to trace one or two of the sessions and shows up to 5 of the decisions it found, with the words they came from. It takes a few minutes and uses your model quota, so it asks first.
The other sessions wait in `/sphica:trace pending`; session start traces only recent ones on its own.

## Finding

### Shown when it matters

At session start, the current work; before the agent reads or edits a file, or runs a shell command that names it, the decisions tied to that file; when your prompt names a recorded option or code symbol, that record. An AI's decision is marked as one, with a note that the agent may depart from it for a stated reason.
[What the agent sees on its own](delivery.md) lists each moment.

### A command that failed before is stopped once

When a dead end is recorded with the command it is about (such as `pnpm test --watch`), the first shell call in a conversation that runs that command is stopped, with the dead end as the reason. The agent checks the record and takes another way, or runs the call again, which then goes through.

### What you asked before

Ask the agent whether you asked something like this before: `search` with `asked: true` shows your earlier messages in other sessions, the records that quote them (with what replaced them), and says "no recorded decision" when none was recorded, including a matter you raised in several sessions.

### Search in Japanese and English

Records are made with search words in both languages, so a question in either language is more likely to find them.

### How a decision changed

Ask the agent how a decision came to be. `read` with `timeline: true` shows, oldest first:

- the decisions it replaced or was replaced by, with when each change took effect and why
- the findings, dead ends, and questions saved by the same trace or harvest, or tied to the same code

### Why a file is the way it is

`/sphica:why <file> [symbol]` (`$sphica:why` in Codex) shows the decisions behind one file, or one function or class in it:

- the decisions and constraints in effect there, with what each replaced and the options turned down
- the dead ends
- the decisions and dead ends no longer in effect, with what replaced them

Where the original words are kept, each comes with them and with who said them, or, for lines quoted from a file, which file. It starts from the decisions that apply to that file and the dead ends tied to it, by its present path; what a decision replaced is shown under it even when the older one was about another file. A decision that only cites the file, or one tied to the path before a rename, does not appear: `search` finds those (by the old path, or without a path, for the latter). It reads only. You can also just ask why a file is the way it is: the agent gets the same history from `overview` with `view: "why"`.

### What held at a past time

Ask what was decided as of a time. `search` with `as_of` (a time with its offset, such as `2026-10-01T09:00:00+09:00`) searches the records as Sphica held them then, by the states and replacements of that time. It names apart the ones saved later that match now (oldest first, up to ten, then a count).

The time is when Sphica saved a record, not when the words were said, so a session traced late or a pull request harvested late counts from the day it was saved.

## Checking

### What is live, and what needs a look

Ask for the overview: `view: "live"` lists every active decision and constraint by the directory it applies to; `view: "look"` lists records whose file is gone or whose symbol is not found, conditions you said would bring a rejected option back, and lines in your instruction files whose record was replaced. Nothing is expired or changed on its own.

### What Sphica showed your agent

Ask what Sphica has been showing: `view: "delivery"` (with `days`, 1 to 90, 7 by default) counts the deliveries the hooks logged by event (a shell call a dead end stopped, or was shown on without a stop, counted apart) and by main agent or subagent, lists the records shown most, and gives recent sessions with each record's key, so you can judge whether each helped. It says what the log leaves out, and marks a record "named later" only when a later reply wrote its key.

### Your agents' memories against the records

`/sphica:memory-check` (`$sphica:memory-check` in Codex) reads Claude Code's auto memory, Codex's memories, and your CLAUDE.md and AGENTS.md, and lists the lines that go against a live record or describe a replaced one as current, with the record and both quotes. Lines that mention an option a record rejected are listed apart, so a line that rightly forbids it is not counted as a problem. It never edits a file or a record; fixing a line is your call. Sphica does not take over the hosts' own memories. Codex's `memories.disable_on_external_context` keeps chats that used MCP tools, Sphica's included, out of new memories; it does not stop the memories Codex already has.

### Reviews check past decisions

`/sphica:review` runs a reviewer per focus (correctness, security, written conventions, and past decisions by default; redundancy with `full`), and checks the diff against the records it touches.

## Sharing

### Decisions as a file

`/sphica:export` writes the live decisions you pick, with the words quoted for them and the older decisions they replaced, to a Markdown file in your repository for people who do not run Sphica. You see the whole file before it is written, and it is never committed for you. One file holds about 29 KB, what a single reply to the agent carries whole; more decisions go into several files.

### Decisions for a pull request

`/sphica:pr-notes` (`$sphica:pr-notes` in Codex) drafts a section for a pull request body, so a reviewer can read what was decided and what was turned down on the way.

1. It lists the decisions, constraints, and dead ends tied to the files your branch has committed since it left the main branch (`origin/HEAD`). Records tied to no file are found by search.
2. You pick the ones to include.
3. It shows a draft: for each record, what was decided, why, where it applies, when to revisit it, the options turned down and why, and whether you or an AI decided it. The words it came from are left out.

You paste the draft yourself, after reading it: nothing is sent to GitHub. Paste it whole, with its fence and its first and last line. `/sphica:harvest` knows the section by those two lines and makes no record from it, so the same decisions do not come back as new ones. The pull request's text itself is kept and searchable, the section included. A record is refused when it holds what looks like a key or a password, or one of the invisible or control characters that could hide one. The check can miss a secret, so read the draft before you paste it.

### Rule text from records

`/sphica:rules` drafts lines for CLAUDE.md, AGENTS.md, or `.claude/rules` from the constraints and decisions you pick, each marked with its record key so the overview flags it once the record changes. It never edits the file.

## Forgetting

`/sphica:forget` removes the messages, pull request items, or file excerpts you pick, with their search entries and the bytes left in the database file, after you confirm in a dialog. Records that cited them are judged again and leave active when nothing else supports them; a record's own text stays as it was.
