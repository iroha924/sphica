# What the agent sees on its own

English | [日本語](ja/delivery.md)

Without being asked, Sphica adds a few past records to what the agent sees, each marked as a past record rather than an instruction.

The agent also searches with Sphica's `search` and opens full records with `read`. When no record holds most of the words searched for, `search` names up to 3 active records that hold at least two of them (a katakana word outside Sphica's built-in list can count as two), marked as weaker matches. `status` tells it how much of the history has been traced, so an empty search is less likely to be mistaken for "never decided".

## When

- At session start: the current work and project-wide constraints, and, when earlier sessions wait to be traced, a request to trace them after your request is done (only when the session was started from the terminal).
- On a prompt of yours that names a recorded code symbol, file path, or option. Notices of finished background work and messages from subagents or other sessions, which hosts deliver as prompts too, bring up nothing.
- Before the agent reads or edits a file a decision applies to, and before a shell command that names such a file (naming it is not proof the command reads it). A read shows each record once per session, and what reads show in one conversation is limited. When a read has no room left for any of its records, the agent is told so once (again after a compaction or `/clear` of the main conversation; a subagent's own compaction does not count) and later reads like it show nothing; edits have room of their own.
- Before a shell command that runs the command a recorded dead end is about: the call is stopped, with the dead end as the reason. A dead end stops a conversation once (once more after a compaction or `/clear`), and a conversation is stopped at most three times. Running the call again goes through. Past three stops, or for a dead end the conversation has already seen, the dead end is shown without stopping, within the read limit. When it does not fit there, the agent is told so once, as with reads.
- Before a review. When you run your own review command (any name containing `review`, or a name listed in the review commands [setting](settings.md)), it gets the decisions your local change touches. `/sphica:review` checks them itself.

## In Codex

The same happens at these moments:

- at session start and on a prompt
- before an `apply_patch` edit
- before a shell command that names a file a decision applies to (Codex reads files through shell commands, so this covers reads)
- before a shell command that runs a dead end's command (stopped once, as in Claude Code)

Before a review, Codex gets the same decisions in three cases:

- its built-in review (`/review`, `codex review`)
- a review skill you name in the prompt (`$my-review`)
- a review skill the agent picks itself, when it prints the skill's file with one plain command such as `cat <path>/SKILL.md`

A skill is a review when its name contains `review` or is listed in `SPHICA_REVIEW_COMMANDS`. `$sphica:review` checks them itself.

## Agents that get less

Two kinds of agent get less, because what they were given at the start or on reads was seldom of use to them.

### Subagents

A subagent, and a Codex child thread such as its built-in review's, starts with one line asking it to search Sphica's records first, not the current work and constraints. Its reads and edits get records as above.

### Runs another agent started

A run another agent started from its shell gets nothing at session start and nothing for what it reads. These are:

- `claude -p` started from Claude Code's Bash
- `codex exec` started from Claude Code's Bash or a Codex shell, when its session log says `codex exec` or it keeps no log (`--ephemeral`)

A shell command that names a file gets nothing either, even one that writes it (`sed -i`). Edits through the edit tools or `apply_patch`, reviews, and dead-end stops are as above. A run you start yourself in a terminal gets everything.

Sphica tells these runs apart by the marker the starting agent's session leaves in the environment, so a Codex terminal session that runs through a background server started from an agent's shell (see [Settings](settings.md#codex)) is taken for such a run too if Codex fails to name its session log to the hook.
