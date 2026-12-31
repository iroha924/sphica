# Troubleshooting

English | [日本語](ja/troubleshooting.md)

Run `/sphica:doctor` first (`$sphica:doctor` in Codex). It shows which part is out of date or not working.

## Common cases

- **`/sphica:doctor` itself does not run.** Run the same check in a terminal, with the version you installed in place of `<version>` (on Windows, in PowerShell):
  - Claude Code: `node "$HOME/.claude/plugins/cache/sphica/sphica/<version>/dist/cli.js" doctor`
  - Codex: `node "$HOME/.codex/plugins/cache/sphica/sphica/<version>/dist/cli.js" doctor`
- **Codex refuses to write `~/.sphica`.** Its sandbox allows writes only in the repository. Approve the command when Codex asks, or run the same `node` command in a terminal with `init` in place of `doctor`.
- **You installed the `sphica` package from npm (0.6.78 or earlier).** Sphica no longer uses it, and nothing updates it. Remove it with `npm uninstall -g sphica`. The plugin moves to GitHub with your usual plugin update.
- **Nothing is recorded.** Check that `/sphica:doctor` lists the repository under Projects. In Codex, also check the "Codex hooks" line, or `/hooks`, for hooks that are not trusted; if Codex was started from inside another agent's shell, see [Settings](settings.md#codex).
  - Claude Code older than 2.1.139 skips Sphica's hooks without a word, so nothing is captured or delivered. `/sphica:doctor` flags it.
  - Only for Codex 0.160.0 does the "Codex hooks" line show how many hooks are trusted. For any other version it says `unknown`: check `/hooks`.
- **A hook times out, or each turn starts slowly.** The "Hooks" line of `/sphica:doctor` shows the hooks that were cut off and the slowest one in the last 7 days, with the step each was on. When git is too slow to list the changed files, your messages are still kept, and the turn lacks some or all of the files `git status` would have shown. When git takes over 5 seconds even to say which repository it is, the turn is not recorded, and the line shows `project (timeout)`.
- **Search and the record tools stop with "expects revision" after an update.** The update changed the database's format. Update Sphica in both hosts, reload or close the open sessions, then run `/sphica:init` once, in any registered repository. It backs up the database first. Conversations are kept meanwhile (in Codex, once you trust the hooks again; see the next item); some may wait in the queue until then.
- **Codex skips Sphica's hooks after an update.** Since 0.164.0, Codex ties its trust to all the files of a plugin, so every update of Sphica needs it again, even when the hooks themselves did not change. Open `/hooks` and trust them; until then nothing is recorded or delivered in Codex.
- **The MCP servers report an older version.** Restart the session, or run `/reload-plugins` in Claude Code.
- **A search finds nothing.** Search matches words. Try other words, the other language, an identifier, or fewer words. Ask the agent to check `status`: sessions not traced yet are searchable only as captured text.
- **`doctor` says the full-text index is broken.** Run `/sphica:doctor --reindex`.
- **A review says Sphica's git worker would not start, or `doctor` shows it under `Git worker`.** Sphica reads your working tree with git in a folder of its own, `.sphica/git` under your home directory, and refuses to when that folder overlaps the temp directory or the working tree itself (an agent in a sandbox can write there), or is a link. `/sphica:doctor`, run inside the repository, says which. Until it is fixed, the check before a review cannot read your local change.

## `doctor` options

| Command | What it does |
|---|---|
| `/sphica:doctor --reindex` | Rebuild the full-text index when `doctor` says it is broken, and clear deleted text left in the database file |
| `/sphica:doctor --audit-quotes` | List saved adoptions and reasons that rest on quoted words. It only reads: nothing is changed |

## Removing sphica-pane

If you installed sphica-pane earlier:

- **Claude Code.** 2.1.193 or later disables it when you update the marketplace, and older Claude Code lists it as not found in the marketplace. Remove it with `claude plugin uninstall sphica-pane@sphica` (add the same `--scope` if you installed it in a project or local scope).
- **Codex.** It stays enabled and warns about its hooks file in every session. Remove it with `codex plugin remove sphica-pane@sphica`.
