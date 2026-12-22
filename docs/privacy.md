# Privacy

English | [日本語](ja/privacy.md)

Sphica keeps everything it records on your machine. The Sphica project receives none of it: there is no account, no hosted service, and no telemetry.

## What Sphica collects

In your Claude Code and Codex sessions (in Codex, also the `codex exec` runs you start yourself):

- your prompts
- the agent's final reply for each turn
- the paths of changed files
- in Claude Code, the questions the agent asks you with AskUserQuestion, and your answers
- when the session started, and its git branch
- which records Sphica showed the agent on its own, and the path or paths that led to it
- when the agent called Sphica's record tools

From these, Sphica keeps the records your agent extracts: decisions, reasons, rejected options, what was built, and the work in progress. It does this on its own unless you turn it off.

`sphica init` stores which GitHub account is yours: its id and login, when `gh` is signed in.

When you ask for it, Sphica also stores:

- from GitHub (`/sphica:harvest`, `/sphica:glean`): pull request and issue text, comments and reviews, the code a review comment is on, commit messages, and who merged; each with the GitHub login and account id of the person, and their role in the repository when GitHub gives it
- the file lines or notes you give `/sphica:glean`
- past sessions from Claude Code's and Codex's own logs (`sphica init --history`)

The text may contain other personal data, if you or the people you quote put it there.

## What it is used for

To find earlier decisions and implementation, and to show the relevant ones to your agent. Sphica does not build a profile of you.

## Where it goes

Data is stored under `~/.sphica`. Sphica makes no network connections itself. It runs `gh`, with your own sign-in, to read from GitHub, and `sphica doctor` runs `npm`, `claude`, and `codex` to check versions. `sphica uninstall` runs `claude` to see where Sphica was installed from. `/sphica:export` writes records to a file when you ask.

What Sphica shows your agent becomes part of that session, so it is sent to the provider of the model you use (such as Anthropic), under your agreement with them.

## How long it is kept

- In a repository you registered: until you delete it.
- In a repository you have not registered: in a local queue, for up to 30 days and 1,000 records.
- Which records a session was shown: until about 90 days after the last time it was shown one. They are removed when Sphica next logs a delivery, so they stay longer if you stop using it.

## Your choices

- Remove messages and other sources: `/sphica:forget`. Records extracted from them keep their own text. [What forget leaves](data.md#secrets) lists the copies it does not reach.
- Delete everything under `~/.sphica`: `sphica uninstall`.
- Turn off the automatic trace: see [Settings](settings.md).

Sphica masks only secrets with a recognizable shape. Do not paste secrets into a session.

## Contact

Ask questions in a [GitHub issue](https://github.com/iroha924/sphica/issues). Report security problems privately, as [SECURITY.md](../SECURITY.md) describes.

[What gets recorded and where it goes](data.md) has the full detail.
