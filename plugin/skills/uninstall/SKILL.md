---
name: uninstall
description: Deletes everything Sphica keeps on this machine (~/.sphica, with every project's records and captured conversations) after the user confirms, and shows the commands that remove the plugin itself. It cannot be undone. Use only when the user explicitly asks to uninstall Sphica or delete all of its data. To remove single messages or records, use forget instead.
disable-model-invocation: true
allowed-tools: AskUserQuestion, mcp__plugin_sphica_sphica__status, mcp__plugin_sphica_sphica__search, mcp__plugin_sphica_sphica__read
---

# uninstall — delete Sphica's data on this machine

## Failures this skill prevents

| Failure | What happens later |
|---|---|
| Deleting before the user has answered | Every project's records are gone, and there is no copy |
| The user thinks only this repository is affected | The history of the other projects goes too |
| Deleting `~/.sphica` by hand | The check that stops the delete from following another path is skipped |

## Flow

1. **Say what goes.** `~/.sphica` holds the records and conversations of **every** project on this machine, not only this one, and the
   backups made before migrations. Say that it cannot be undone
2. **Ask** whether to delete it all (AskUserQuestion in Claude Code; in Codex, ask in the conversation and wait). The user's request to
   uninstall is not this answer. When nobody is there to answer (a headless run such as `claude -p` or `codex exec`), stop here: delete nothing
3. **Only after a clear yes**, run Sphica's own CLI with `node`:

   ```bash
   # Claude Code
   node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" uninstall --yes
   # Codex: the path from this Skill's directory, written out in full
   node "<this Skill's directory>/../../dist/cli.js" uninstall --yes
   ```

   When a sandbox refuses the delete (Codex does by default), ask the user to approve this one command outside the sandbox
4. **Show what it printed**, with the commands under "To remove the rest" exactly as they are. The plugin is still installed, and its hooks
   write to `~/.sphica` again from the next message on, so ask the user to run those commands now and then close open sessions

When it fails because a file is in use (Windows keeps an open database from being deleted), part of the data may remain. Give the user the
full command to run in a terminal after closing every Claude Code and Codex session, without `--yes` so that it asks there.
