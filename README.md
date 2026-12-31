<div align="center">

# Sphica

**Your coding agent forgets why you said no. Sphica doesn't.**

English | [日本語](https://github.com/iroha924/sphica/blob/main/README.ja.md)

Sphica remembers the decisions you make with Claude Code and Codex, including what you rejected and why, and shows them to your agent before it edits the code they apply to.
Every record quotes the words it came from, and it all stays in one SQLite file on your machine.

<img alt="In one session the user turns down Redis because they do not want another service to run. In a new session they ask for Redis, and the agent quotes that reason and asks before changing anything." src="https://raw.githubusercontent.com/iroha924/sphica/main/docs/assets/demo.gif" width="800">

<sub>A real session, sped up. Claude Code asks for permission the first time Sphica's tools run; the demo allowed them beforehand.</sub>

[![Release](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Firoha924%2Fsphica%2Fmain%2Fplugin%2Fpackage.json&query=%24.version&prefix=v&label=sphica&color=blue)](https://github.com/iroha924/sphica/releases/latest)
[![License](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Firoha924%2Fsphica%2Fmain%2Fplugin%2Fpackage.json&query=%24.license&label=license&color=blue)](https://github.com/iroha924/sphica/blob/main/LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/iroha924/sphica/badge)](https://scorecard.dev/viewer/?uri=github.com/iroha924/sphica)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/14787/badge)](https://www.bestpractices.dev/projects/14787)
[![SLSA Build L2](https://img.shields.io/badge/SLSA-Build%20L2-green)](https://github.com/iroha924/sphica/blob/main/SECURITY.md#checking-a-release)

<a href="https://github.com/iroha924/sphica#install"><img alt="Install Sphica for free" src="https://img.shields.io/badge/Sphica-Install_for_free-2ea44f?style=for-the-badge" height="44"></a>

<sub>What the badges cover: how each release is built and published is in [Security](https://github.com/iroha924/sphica#security). A badge does not mean the code is free of bugs or vulnerabilities.</sub>

</div>

## Features

- **Automatic recording.** Sphica keeps your prompts, the agent's final reply for each turn, and the paths of changed files.
- **Records with their sources.** `/sphica:trace` turns a session into records: decisions with the options rejected and why, constraints, implementations, findings, dead ends, and open questions. Each quotes the exact words it came from, and a decision the agent made itself is marked as an AI's.
- **Shown when it matters.** At session start the agent sees the current work; before it reads or edits a file, the decisions tied to that file.
- **Find what you asked before.** Ask the agent whether you asked something like this before, and it finds your earlier messages and what was decided.
- **Forget what should not have been kept.** `/sphica:forget` removes the messages, pull request items, or file excerpts you pick, after you confirm.

[All features](https://github.com/iroha924/sphica/blob/main/docs/features.md) covers the rest, such as pull requests, past sessions, reviews, and sharing decisions as a file.

## Requirements

- Node.js 24.15 or later
- Claude Code 2.1.139 or later, or Codex, or both
- `git`, to install the plugin and to identify the repositories you register
- To read from GitHub (`/sphica:harvest`, `/sphica:glean`): the GitHub CLI (`gh`), signed in with `gh auth login`

## Install

Sphica is a plugin. It installs from this repository, and everything it needs is inside.

**1. Add the plugin**

Claude Code:

```bash
claude plugin marketplace add iroha924/sphica
claude plugin install sphica@sphica
```

Codex:

```bash
codex plugin marketplace add iroha924/sphica --ref main
codex plugin add sphica@sphica
```

In Codex, open `/hooks` and mark Sphica's hooks as trusted. **Automatic recording does not start until you do.** Trust them again after every update of Sphica.

**2. Set up in your repository**

Start Claude Code or Codex in the repository and type:

```text
/sphica:init
```

In Codex, type `$sphica:init`. Codex may ask you to approve the command, because it writes to your home directory.

This creates `~/.sphica/sphica.db` and registers the repository; run it in each repository you want recorded. Running it again keeps both. If the repository has no `origin` remote, it asks for a name.
If `gh` is signed in, init also binds that [GitHub account](https://github.com/iroha924/sphica/blob/main/docs/settings.md#your-github-account) as yours, so that your words in pull requests count as your decisions. Only the first account is bound, and no command changes it.

To also [import past sessions](https://github.com/iroha924/sphica/blob/main/docs/features.md#import-past-sessions) from Claude Code's and Codex's own logs, type `/sphica:init --history`. It then offers to show you a few decisions from one or two of them. Do it soon: Claude Code deletes transcripts older than 30 days by default.

**3. Check the setup**

```text
/sphica:doctor
```

Start here whenever something looks wrong.

## Quick start

Work as usual in a repository you registered. When you start a new session from the terminal, Sphica asks the agent to turn recent earlier sessions into records after your request is done (the automatic trace). Anywhere else, run `/sphica:trace` yourself.

To bring back earlier decisions, ask the agent:

- "Did we already decide how to handle retries here?"
- "Why did we choose this approach, and what did we reject?"
- "Did we try generating thumbnails in a worker before?"

The agent also sees some records without being asked: see [what the agent sees on its own](https://github.com/iroha924/sphica/blob/main/docs/delivery.md).

## Commands

In Claude Code (in Codex, write `$sphica:` instead of `/sphica:`):

| Command | What it does |
|---|---|
| `/sphica:init` | Create the database and register the current repository |
| `/sphica:doctor` | Check versions, the database, recording, and each registered project |
| `/sphica:trace` | Turn this session into records now; `/sphica:trace pending` lists the sessions not traced yet |
| `/sphica:harvest <number>` | Record what a GitHub pull request decided |
| `/sphica:glean` | Add evidence you found later to existing records |
| `/sphica:why <file> [symbol]` | Show the decisions behind a file, with the words they came from |
| `/sphica:pr-notes` | Draft the decisions behind your branch, for you to paste into its pull request |
| `/sphica:review` | Review a change, and check it against past decisions |
| `/sphica:forget` | Remove messages and other sources that should not have been kept |
| `/sphica:export` | Write decisions you pick to a Markdown file to share |
| `/sphica:rules` | Draft lines for CLAUDE.md or AGENTS.md from records |
| `/sphica:memory-check` | Compare your agents' memories with the records |
| `/sphica:uninstall` | Delete `~/.sphica` after asking, and show how to remove the plugin |

## Settings

You can turn the automatic trace off and name your own review commands: see [Settings](https://github.com/iroha924/sphica/blob/main/docs/settings.md).

## What gets recorded and where it goes

- **Where.** Sphica keeps everything in `~/.sphica` on your machine. Only sessions in repositories you register go into the database; others wait in a local queue, for up to 30 days and 1,000 records.
- **Secrets.** Sphica masks only secrets with a recognizable shape, such as keys with known prefixes. **Anything else is stored as typed, so do not paste secrets into a session.** If one got in, `/sphica:forget` removes the message holding it, but a record that repeated it keeps its own text, so change the secret too.
- **Network.** Sphica has no account, no hosted service, and no telemetry. It reads GitHub only through your own `gh`. The records it shows your agent become part of the session, so they go to the provider of the model you use.

[What gets recorded, in detail](https://github.com/iroha924/sphica/blob/main/docs/data.md) covers what is kept, what is skipped, what is masked, and what forget leaves. The [privacy page](https://github.com/iroha924/sphica/blob/main/docs/privacy.md) sums up what is collected, why, and for how long.

## What Sphica can't do yet

- Showing a record does not make the agent follow it.
- Only what was traced, harvested, or gleaned becomes a record. The rest of a conversation is searchable as captured text.
- The automatic trace is a request the agent may skip, and it uses your subscription's usage.
- Each machine has its own database; nothing is shared between machines.

[More limits](https://github.com/iroha924/sphica/blob/main/docs/limitations.md) covers shell commands, reviews, Codex, and decisions the agent made itself.

## Updating

Claude Code:

```bash
claude plugin marketplace update sphica
claude plugin update sphica@sphica
```

Codex:

```bash
codex plugin marketplace upgrade sphica
codex plugin add sphica@sphica
```

Restart open sessions afterwards. In Codex, also open `/hooks` and trust Sphica's hooks again: nothing is recorded there until you do. When an update changes the database, Sphica tells you to run `/sphica:init` once: it migrates the database in place and keeps your records. Until then Sphica is unavailable. If you use both Claude Code and Codex, update both first: the older one cannot read the migrated database.

## Uninstalling

```text
/sphica:uninstall
```

This deletes `~/.sphica` (the database and the recording queue) after asking, and shows the commands that remove the plugin:

```bash
claude plugin uninstall sphica@sphica && claude plugin marketplace remove sphica
codex plugin remove sphica@sphica && codex plugin marketplace remove sphica
```

## Troubleshooting

Run `/sphica:doctor` first. It shows which part is out of date or not working.

If nothing is recorded, check that `doctor` lists the repository under Projects and, in Codex, that Sphica's hooks are trusted.
Other cases are in [Troubleshooting](https://github.com/iroha924/sphica/blob/main/docs/troubleshooting.md).

## Security

Report vulnerabilities privately as described in [SECURITY.md](https://github.com/iroha924/sphica/blob/main/SECURITY.md).

Each release is built by GitHub Actions from a tag on the head of a pull request whose CI has passed, and published only after the maintainer approves it.
Releases are signed, and you can [check one yourself](https://github.com/iroha924/sphica/blob/main/SECURITY.md#checking-a-release) with `gh attestation verify`.

How the parts fit together is in [ARCHITECTURE.md](https://github.com/iroha924/sphica/blob/main/ARCHITECTURE.md), and why the security claims hold is in [ASSURANCE.md](https://github.com/iroha924/sphica/blob/main/ASSURANCE.md).

## Contributing

Come build something interesting together. Sphica is still small and there is plenty left to make. Ideas, bug reports, questions, and pull requests are all welcome, and small ones count: a typo fix or a "this part confused me" is a fine first contribution.

- **Not sure where to start?** Open an issue and say what you would like to try, or what got in your way. For a larger change, it is also the place to agree on the direction before you write any code.
- **Have a change ready?** Fork the repository and open a pull request. [CONTRIBUTING.md](https://github.com/iroha924/sphica/blob/main/CONTRIBUTING.md) walks through the setup, the checks, the commit rules, and how review works.
- **What happens next?** A pull request goes in once the maintainer has read and accepted it, so expect questions or requests for changes along the way. Only the maintainer merges.

Changes that add or change behavior include automated tests in the same pull request. CI runs them with `bun run verify` on every pull request.

Everyone taking part follows the [code of conduct](https://github.com/iroha924/sphica/blob/main/CODE_OF_CONDUCT.md). Who decides what is in [GOVERNANCE.md](https://github.com/iroha924/sphica/blob/main/GOVERNANCE.md), and where the project is headed is in [ROADMAP.md](https://github.com/iroha924/sphica/blob/main/ROADMAP.md).

## License

[MIT](https://github.com/iroha924/sphica/blob/main/LICENSE). The plugin bundles its dependencies. Their licenses are listed in `THIRD_PARTY_NOTICES.md` inside it.
