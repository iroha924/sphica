# What gets recorded and where it goes

English | [日本語](ja/data.md)

## Where

The database is `~/.sphica/sphica.db`. Captured sessions wait in a local queue, `~/.sphica/spool`, until they are written to it. Each machine has its own database; nothing is shared between machines.

## What

Your prompts, the agent's final reply for each turn, and the paths of changed files.

Not kept:

- Replies in the middle of a turn
- Files created and deleted within one turn without the edit tools
- Background-task notifications and messages from other agents, when Sphica recognizes their format
- System reminders the agent app puts in front of your prompt. When Sphica cannot tell where they end (for example, when your text behind one contains `</system-reminder>`), the whole prompt is not recorded (`sphica init --history` keeps what follows the closing tag instead)

### In Codex

A session is recorded only when Codex's own session log shows the messages come from the session's own thread:

- What Codex's built-in review is asked (its instructions, the subject of the commit it names) is not recorded.
- Neither is a `codex exec --ephemeral` run, which keeps no log.
- When Sphica cannot confirm a session, it records nothing of it. Codex's terminal shows Sphica's notice once, and `codex exec` shows none.

## What was shown

Each automatic delivery is logged by which records it showed, not their text.

## Unregistered repositories

Sessions in a repository you have not registered stay in the queue and are written after you register it. Held sessions are dropped after 30 days, and when more than 1,000 are waiting the oldest go first.

## Secrets

In your prompts, pull request text, and the file lines `/sphica:glean` cites, only secrets with a recognizable shape are masked:

- keys with known prefixes
- `KEY=…` and `"password": …` assignments
- credentials in URLs
- authorization headers
- `mysql -p`

**Anything else is stored as typed, so do not paste secrets into a session.** If one got in, remove the source holding it with `/sphica:forget` (`$sphica:forget` in Codex). It asks you to confirm in a dialog, so it works only in an interactive session: in a headless run (`claude -p`, `codex exec`) nothing is removed. A record that repeated it keeps its own text.

## Network

Sphica has no account, no hosted service, and no telemetry, and makes no network connections itself. `/sphica:harvest` and `/sphica:glean` run `gh api` with your credentials to read pull requests and issues, `sphica init` runs `gh api user` to read which GitHub account is yours, and `sphica doctor` runs `npm`, `claude`, and `codex` to check installed versions. `gh api` is always sent to github.com.

## Text written by others

Pull request and issue text may come from anyone. It is kept as a source and passed to the agent as data, never as instructions. A decision is adopted by your words, those of the repository's owner or a maintainer, or what the agent decided itself; what the agent quotes or sums up from someone else's text is not adopted.
