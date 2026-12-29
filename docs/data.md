# What gets recorded and where it goes

English | [日本語](ja/data.md)

## Where

The database is `~/.sphica/sphica.db`. Captured sessions wait in a local queue, `~/.sphica/spool`, until they are written to it. Each machine has its own database; nothing is shared between machines. `~/.sphica` also holds the backups `/sphica:init` makes before a migration (the newest 3), and `hook-log`, which says when each of Sphica's hooks ran, how long it took, and which step it was on. The log holds no words, paths, or session ids, and `/sphica:doctor` reads it to show hooks that were cut off or slow. It is one file a day, of about 5 MB at most, deleted after about 8 days while the hooks run. `told` holds an empty file, named by a hash, for each unregistered repository you were told about. `capture.json` holds how the last write from the queue to the database went: when it ran, its error if it failed, how many recordings of unregistered repositories still wait if it did not, and when waiting recordings were last dropped and how many.

Outside `~/.sphica`, Sphica keeps empty marker files in the system's temporary directory, named by a hash, and passes the session's id on in the environment file Claude Code gives it. `/sphica:review` can also leave the diff, its prompts, and its results in ignored files in your repository or in the temporary directory.

## What

From sessions: your prompts, the agent's final reply for each turn, and the paths of changed files. In Claude Code, also the questions the agent asks you with AskUserQuestion, and your answers. Each session also keeps when it started and its git branch. A registered repository is stored under the host, owner, and name of its remote. One repository is one project whether you cloned it over HTTPS or SSH. On GitHub.com, GitLab.com, and Azure DevOps, the letter case of the address does not matter either, and Azure DevOps's old `visualstudio.com` addresses count as the same repository (except SSH addresses with `/_ssh/`). On any other host, HTTPS and SSH match when their paths are the same, letter case included. One without a remote is stored under the name you give it, and `~/.sphica/projects.json` keeps which folder that is. In Codex, the `codex exec` runs you start yourself are recorded too.

The records extracted from these keep their own text. One about a place in your code also keeps the line where that place is (up to 200 characters, with recognizable secrets masked), and a record of a failed attempt can keep the command that failed.

From GitHub, `/sphica:harvest` and `/sphica:glean` keep pull request and issue text, comments and reviews, the code a review comment is on, commit messages, and who merged. Each keeps the GitHub login and account id of the person, and their role in the repository when GitHub gives it. `/sphica:init` stores the id and login of your own GitHub account.

Not kept as messages or changed files (what Sphica showed in them, and their calls to its record tools, are logged as below, and what they save with those tools is kept):

- Headless Claude Code and Agent SDK runs (`claude -p`), runs another agent started from its shell, and subagents
- Replies in the middle of a turn
- The middle of a message over 128 KB: only its first and last 8 KB are kept, or less of an end that is mostly secrets
- Files created and deleted within one turn without the edit tools
- Background-task notifications and messages from other agents, when Sphica recognizes their format
- System reminders the agent app puts in front of your prompt. When Sphica cannot tell where they end (for example, when your text behind one contains `</system-reminder>`), the whole prompt is not recorded (`/sphica:init --history` keeps what follows the closing tag instead)

### In Codex

A session is recorded only when Codex's own session log shows the messages come from the session's own thread:

- What Codex's built-in review is asked (its instructions, the subject of the commit it names) is not recorded.
- Neither is a `codex exec --ephemeral` run, which keeps no log.
- When Sphica cannot confirm a session, it records nothing of it. Codex's terminal shows Sphica's notice once, and `codex exec` shows none.

## What was shown

Each automatic delivery in a registered repository is logged by which records it showed, not their text, with the path or paths that led to it, also in headless runs and subagents, and at a session start or prompt where nothing was shown. A session's log is dropped about 90 days after its last entry: each new entry removes a few of those past it.

Each call to Sphica's record tools is logged too: the tool, the time, the session and turn, and whether it was an interactive session, a headless run, or the Agent SDK. Claude Code's hook logs these calls in repositories you have not registered as well. This log has no time limit; `/sphica:uninstall` removes it with the rest.

To tell which files a turn changed, Sphica keeps the output of `git status` (paths, modes, and git's object ids), the commit, and the files' sizes and times, not their contents, under `~/.sphica/worktree` for about 30 days after a session's last turn, in repositories you have not registered too.

The time limits on this page apply while Sphica runs: if you stop using it, what is there stays until `/sphica:uninstall`.

## Unregistered repositories

Sessions in a repository you have not registered stay in the queue and are written after you register it. The sessions of one without a remote are not recorded until you name it with `/sphica:init --name`. What waits is dropped after 30 days. When more than 1,000 records (messages and changed files, over all unregistered repositories) are waiting, the oldest go first, so one long session can lose its start: register the repository soon. The first session that starts in such a repository while its recordings wait tells you how many there are, once for each repository; `codex exec` shows no notice.

Until the first `/sphica:init` there is no database, and the sessions of every repository with a remote wait in the queue under the same limits: 30 days, and the newest 1,000 records. After you delete `~/.sphica/sphica.db` or move it away, new sessions wait the same way, apart from those of unregistered repositories already waiting.

A recording the database refuses goes to `~/.sphica/spool/rejected` with no time limit. `/sphica:doctor` shows how many there are and why.

## Secrets

In your prompts, pull request text, and the file lines `/sphica:glean` cites, only secrets with a recognizable shape are masked:

- keys with known prefixes
- PEM private key blocks (`-----BEGIN … PRIVATE KEY-----` to its `END` line), but not PGP ones
- `KEY=…` and `"password": …` assignments
- credentials in URLs
- authorization headers
- `mysql -p`

The text of a record is not masked: it is what your agent wrote.

**Anything else is stored as typed, so do not paste secrets into a session.** If one got in, remove the source holding it with `/sphica:forget` (`$sphica:forget` in Codex). It asks you to confirm in a dialog, so it works only in an interactive session: in a headless run (`claude -p`, `codex exec`) nothing is removed.

Forget does not reach every copy, so change the secret too. These stay:

- A record that repeated it keeps its own text, and one about a place in your code keeps its line.
- A SHA-256 of the removed text stays, so that Sphica does not store the same text again.
- When `/sphica:glean` withdrew a record on your word, the history of that record keeps the start of what you said (up to 200 bytes). When it settled a conflict between two records on your word, up to 400 bytes stay.
- Copies outside the database: files still waiting in the queue or set aside by it, and the backups `/sphica:init` makes before it migrates the database. The confirmation says where the backups are; delete them yourself.
- The hosts' own logs, Claude Code's transcripts under `~/.claude/projects` and Codex's rollouts under `~/.codex/sessions`, and any file `/sphica:export` wrote.

## Network

Sphica has no account, no hosted service, and no telemetry, and makes no network connections itself. `/sphica:harvest` and `/sphica:glean` run `gh api` with your credentials to read pull requests and issues, `/sphica:init` runs `gh api user` to read which GitHub account is yours, and `/sphica:doctor` runs `claude` and `codex` to check installed versions, and `/sphica:uninstall` runs `claude` to name the marketplace to remove Sphica from. `gh api` is always sent to github.com. `/sphica:review` runs `gh pr view` and `gh pr diff` when you give it a pull request.

When you agree to it, `/sphica:review` starts the other agent's CLI (`codex` from Claude Code, `claude` from Codex) with your own sign-in and gives it the change to review. That change, the files the other agent reads around it, the findings it checks, and the Sphica records it looks up go to that CLI's provider.

## Text written by others

Pull request and issue text may come from anyone. It is kept as a source and passed to the agent as data, never as instructions. A decision is adopted by your words, those of the repository's owner or a maintainer, or what the agent decided itself; what the agent quotes or sums up from someone else's text is not adopted.
