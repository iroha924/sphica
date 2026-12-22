# Privacy

English | [日本語](ja/privacy.md)

Sphica keeps everything it records on your machine. The Sphica project receives none of it: there is no account, no hosted service, and no telemetry.

## What Sphica collects

In your interactive Claude Code and Codex sessions:

- your prompts
- the agent's final reply for each turn
- the paths of changed files
- in Claude Code, the questions the agent asks you with AskUserQuestion, and your answers
- which records were shown to the agent

When you ask for it, Sphica also stores:

- pull request and issue text (`/sphica:harvest`, `/sphica:glean`) and the file lines `/sphica:glean` cites
- past sessions from Claude Code's and Codex's own logs (`sphica init --history`)

These may contain personal data, if you or the people you quote put it there.

## What it is used for

To find earlier decisions and implementation, and to show the relevant ones to your agent. Sphica does not build a profile of you.

## Where it goes

Data is stored under `~/.sphica`. Sphica makes no network connections itself. It runs `gh`, with your own sign-in, to read from GitHub.

What Sphica shows your agent becomes part of that session, so it is sent to the provider of the model you use (such as Anthropic), under your agreement with them.

## How long it is kept

- In a repository you registered: until you delete it.
- In a repository you have not registered: in a local queue, for up to 30 days and 1,000 records.
- Which records a session was shown: until about 90 days after the last time it was shown one.

## Your choices

- Remove messages and other sources: `/sphica:forget`. [What forget leaves](data.md#secrets) lists the copies it does not reach.
- Delete everything under `~/.sphica`: `sphica uninstall`.
- Turn off the automatic trace: see [Settings](settings.md).

Sphica masks only secrets with a recognizable shape. Do not paste secrets into a session.

## Contact

Ask questions in a [GitHub issue](https://github.com/iroha924/sphica/issues). Report security problems privately, as [SECURITY.md](../SECURITY.md) describes.

[What gets recorded and where it goes](data.md) has the full detail.
