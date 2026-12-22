# Settings

English | [日本語](ja/settings.md)

| Setting | Default | Claude Code option | Environment variable |
|---|---|---|---|
| Automatic trace | on | `auto_trace` | `SPHICA_AUTO_TRACE` (`off`) |
| Your own review commands whose names do not contain `review`, comma-separated | none | `review_commands` | `SPHICA_REVIEW_COMMANDS` |

## Claude Code

Set the plugin's options in `/config` (Claude Code 2.1.269 or later), or set the variables in the environment Claude Code starts from.

- **Automatic trace.** `"SPHICA_AUTO_TRACE": "off"` under `env` in `settings.json` works too. The automatic trace stays off when either the option or the variable says off, so to turn it back on, turn the option on and unset the variable.
- **Review commands.** When `review_commands` names any command, `SPHICA_REVIEW_COMMANDS` is not read.

## Codex

Codex plugins have no options page, so the settings are the environment variables.

- **The terminal.** In a session that runs through Codex's background server (the terminal does by default), Sphica's hooks see the environment that server started with, not the terminal you open later. A value you set afterwards takes effect the next time the server starts (`codex app-server daemon restart` starts it again; work running in Codex may be interrupted).
- **`codex exec`.** It does not use that server, so its hooks see the environment it was started from.
- **A server started from inside an agent's shell** (for example `! codex` in Claude Code) keeps that agent's variables too: Sphica then takes every session that runs through it for that agent's child and records nothing until the server starts again.

## Your GitHub account

If `gh` is signed in, `/sphica:init` binds that GitHub account as yours, so your words adopt a decision even in someone else's repository where you are only a contributor (in pull requests harvested after binding).

Only the first account is bound, and there is no command to change it: move the database aside and run init again. Without `gh`, init still sets up and says why nothing was bound; `/sphica:doctor` shows the bound account.
