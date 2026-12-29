# What Sphica can't do yet

English | [日本語](ja/limitations.md)

## Records

- Only what you traced, harvested, or gleaned becomes a structured record. The rest of a conversation is searchable as captured text (`search` with `sources: true`).
- Showing a record does not make the agent follow it.
- A code location in a record is checked against your working tree when it is read. Finding the code name (a function name, say) the record points to does not mean the decision still holds.

## Automatic trace

- The automatic trace is a request the agent may skip, and it uses your subscription's usage. It goes only to new sessions started from the terminal, in both Claude Code and Codex. Elsewhere (an editor extension, another Codex client, `codex exec`), Sphica only says that sessions wait.

## Decisions the agent made itself

- Whether the agent decided something itself is judged from what its reply says, so it can be wrong.
- An AI's decision is adopted only when the trace runs in an interactive session: Claude Code's terminal, or a Codex turn a person started in the session's own thread (measured with Codex's terminal). In headless and SDK runs, `codex exec`, and a Codex child thread it stays a candidate (recorded, but not adopted), and once a Codex child thread has called one of Sphica's record tools, no reply of that session is adopted.
- The agent never withdraws an AI's decision. When a later record contradicts it, the AI's decision is held back from being shown until you settle it, and so is the later record unless it is your decision.
- When Sphica cannot tell which turn ran one of its record tools, every reply Claude Code's agent writes in that project from then on stays a candidate, and records already saved as candidates are not adopted afterwards. If the hook only timed out, replies of other turns can be adopted again once the next recording sends what the hook saw (when the hook knew the turn). If the hook was turned off, the host sent no tool call id, or the call came before Sphica was installed, the stop stays for good. `/sphica:doctor` lists the calls behind a stop and since when. Your decisions are not affected.

## Shell commands

- For shell commands, Sphica only sees whether a command names a file. It may show decisions for a file the command never reads, and a shell command that edits a file is not treated as an edit (in Codex, a patch passed to `apply_patch` through the shell is treated as an edit).
- A dead end's command is matched by its words, whole and in a row, within one command of one line. Sphica reads no other shell syntax: a mention outside quotes (`echo pnpm test --watch`) matches, and a command joined to the one before it without a space (`npm ci;pnpm test --watch`) or written another way (`npm.cmd`) does not.

## Reviews

- Before a review, Sphica compares your working tree with the default branch, whatever the review itself was given (a commit or a base branch in Codex's built-in review). In Codex, a review skill the agent reads in any other way than one plain command (after `cd`, through a pipe, inside a longer script) gets nothing, and neither does the built-in review of a `codex exec --ephemeral` run.

## Decisions in a pull request

- `/sphica:pr-notes` compares your branch with `origin/HEAD` as last fetched. For a pull request into another branch it lists more records than that pull request needs.
- Decisions from a conversation not traced yet are not in the list. Run `/sphica:trace` first.
- GitHub shows `Closes #12` or `@name` inside the draft's fence as plain text. Whether that also keeps GitHub from closing the issue or notifying the person has not been checked. The Skill names the issues a record says are closed, so check them once the pull request is open.
- When the first or last line of the draft is removed, `/sphica:harvest` and `/sphica:glean` read the rest as ordinary text. When that line was lost because the text was over 128 KB or held a key Sphica masks, harvest makes no record from that text at all, and glean takes none of it as yours.
- Sphica finds the first and last line only by ordinary line breaks (LF or CRLF), as in the draft it makes. In a text whose lines were changed to end in a lone CR or a Unicode line separator, or that holds a NUL character, a pasted draft can be read as ordinary text, saved again, and taken as yours.
- `/sphica:pr-notes` finds a key or a password by its shape, and can miss one: a format it does not know, or a name with a joiner next to a space or a rare control character in it. Nothing is sent, so read the draft before you paste it. A few harmless texts are refused too, such as one with a non-joiner between two Latin letters or a flag emoji made of tag characters.
- Trace and `/sphica:glean` can still cite a draft as evidence, since it stands in the conversation and in the pull request. Glean does not take the words between its first and last line as yours; trace does when you paste a draft into the conversation without its fence.

## Skills in Codex

- In Codex, `$sphica:trace`, `$sphica:harvest`, and `$sphica:glean` can write only when Codex tells Sphica which directory the session is in. Current Codex does. When it does not, they write nothing and tell you why.
- `/sphica:memory-check`, `/sphica:why`, and `/sphica:pr-notes` stay read-only in Claude Code because the Skill removes the write tools, Bash, subagents, and Sphica's record tools for its turn (they come back when you reply). Codex has no way for a Skill to remove tools, so `$sphica:memory-check`, `$sphica:why`, and `$sphica:pr-notes` keep to reading only by their instructions.
