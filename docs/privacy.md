# Privacy

English | [日本語](ja/privacy.md)

Sphica keeps everything it records on your machine. The Sphica project receives none of it: there is no account, no hosted service, and no telemetry.

## What Sphica collects

Sphica keeps two kinds of data.

**What was said and written:**

- from your Claude Code and Codex sessions: your prompts, the agent's final reply for each turn, and in Claude Code the questions the agent asks you with AskUserQuestion with your answers
- from GitHub, when you run `/sphica:harvest` or `/sphica:glean`: pull request and issue text, comments and reviews, the code a review comment is on, commit messages, and who merged, each with the GitHub login and account id of the person, and their role in the repository when GitHub gives it
- the file lines or notes you give `/sphica:glean`, and past sessions from Claude Code's and Codex's own logs when you run `sphica init --history`
- the records your agent extracts from all of these: decisions, reasons, rejected options, what was built, and the work in progress. It extracts from sessions on its own unless you turn that off

**What happened, without its text:**

- the repositories you register: the host, owner, and name from their remote
- your sessions: ids, start time, git branch, and the paths of changed files
- which records Sphica showed the agent on its own, when, and the file paths that led to it
- the calls to Sphica's record tools: which tool, when, in which session, and whether a person or a program ran it
- which GitHub account is yours: its id and login, stored by `sphica init` when `gh` is signed in

Runs no person started (`claude -p`, subagents) leave nothing of the first kind, but can leave some of the second.

The text may contain other personal data, if you or the people you quote put it there.

## What it is used for

To find earlier decisions and implementation, and to show the relevant ones to your agent. Sphica does not build a profile of you.

## Where it goes

Data is stored under `~/.sphica`. Sphica makes no network connections itself. It runs `gh`, with your own sign-in, to read from GitHub, and `sphica doctor` runs `npm`, `claude`, and `codex` to check versions. `sphica uninstall` runs `claude` to see where Sphica was installed from. `/sphica:export` writes records to a file when you ask.

What Sphica shows your agent becomes part of that session, so it is sent to the provider of the model you use (such as Anthropic), under your agreement with them.

## How long it is kept

Until you delete it, except:

- Sessions in a repository you have not registered wait in a local queue, for up to 30 days and 1,000 records.
- What Sphica showed in a session is dropped about 90 days after the last entry for that session, a little at a time as Sphica logs new ones. It stays longer if you stop using Sphica.

The calls to Sphica's record tools have no time limit, and those made in Claude Code are kept in a repository you have not registered too.

## Your choices

- Remove messages and other sources: `/sphica:forget`. Records extracted from them keep their own text, and what happened (the second kind above) stays. [What forget leaves](data.md#secrets) lists the copies it does not reach.
- Delete everything under `~/.sphica`, both kinds: `sphica uninstall`.
- Turn off the automatic trace: see [Settings](settings.md).

Sphica masks only secrets with a recognizable shape. Do not paste secrets into a session.

## Contact

Ask questions in a [GitHub issue](https://github.com/iroha924/sphica/issues). Report security problems privately, as [SECURITY.md](../SECURITY.md) describes.

[What gets recorded and where it goes](data.md) has the full detail.
