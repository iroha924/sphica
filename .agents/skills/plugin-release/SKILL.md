---
name: plugin-release
description: Ships changes to Sphica's MCP servers, CLI, capture and delivery hooks, or plugin Skills and Agents to users, as a Git tag of this repository. Covers bundle entry points and the modules they depend on, matching versions, and confirming delivery to both Claude and Codex. For DB schema or role changes, use knowledge-schema first, then this Skill to ship.
---

# Ship the package

## Triggers

- Changing `server/src/mcp.ts`, `server/src/cli.ts`, `server/src/capture.ts`, `server/src/deliver.ts`, or modules they import
- Changing `plugin/hooks/hooks.json`
- Changing `plugin/skills/`
- Bumping the shipped version, or releasing it
- Investigating why local changes do not reach Claude Code or Codex

## Does not trigger

- Changing the DB schema or roles. Use `knowledge-schema` first for that (the schema ships in the package, so the release uses this Skill)

## Distribution path

**Users install the tag `plugin-v<version>`**, through the marketplace's `git-subdir` source (its `ref` names the tag, its `path` is `plugin`).
The tag is a commit without a parent that holds `plugin/`, the files of the released tarball, and a `.gitattributes` that keeps git from rewriting their
line endings on Windows (`scripts/lib/plugin-tag.mjs`). Both hosts fetch it with git and copy `plugin/` into their cache. main tracks no build, and npm is not used:
the `sphica` package there stopped at 0.6.78 and stays only so that nobody else can take the name. `npm pack` is still how the files are put together, and it asks no registry.

- **No install scripts run, and no dependencies are installed.** The tag must be self-contained
  (it ships one file each, bundled with `bun build`). The DB is `node:sqlite` (built into Node), so there are no native dependencies
- `init` reads the bundled `db/schema.sql`. CI checks it by running `init` in a temporary HOME with the CLI from the unpacked tarball
- `dist/` holds 6 entries: `cli.js` (init, doctor, uninstall), `mcp.js` (the read MCP server), `mcp-record.js` (the record MCP server the
  trace, harvest, and glean Skills write through), `capture.js` (recording hooks), `deliver.js` (delivery hooks), and `git-worker.js`
  (the child process that compares a work tree in a git directory Sphica writes; `server/src/git-worker.ts` holds the details)
- The cache updates only when the version changes. `bun run bundle` or a commit alone does not deliver anything; nothing arrives until the release is merged
- The CLI reads `dist/cli.js` where it is run, so working in the CLI is no proof that it works in MCP
- The hooks call `${CLAUDE_PLUGIN_ROOT}/dist/capture.js` and `dist/deliver.js`, so they too run at the cache's version
- The hook entries run only when their own path matches `capture.(ts|js)` / `deliver.(ts|js)`. Renaming a bundle (to `.mjs`, say) turns the hook into a silent no-op: it exits 0 and prints nothing
- **`plugin/dist` is not tracked by git.** The build is made at release time

### How Skills do their work

Only the init, doctor, and uninstall Skills call the CLI: Claude Code runs `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js"`, Codex the path from the Skill's directory
(`bun run pairs` checks both lines, and that each Skill names its command's flags). The others use MCP tools: the read server (`sphica`) and the record server (`record`). In Claude Code a plugin's tool is
named `mcp__plugin_sphica_<server>__<tool>`, and a Skill's `allowed-tools` lists the ones it uses. Codex uses the same servers from
`plugin/mcp/codex.json`.

There is no `sphica` command on the PATH. When the Skills cannot run, `docs/troubleshooting.md` gives the `node` command for a terminal.

## Delivery hook speed

A delivery hook runs in a fresh `node` process per call under a 5-second limit, and there building a pattern costs far more than matching one.
A change to the matching in `server/src/deliver.ts` or `server/src/review.ts` runs `node server/evals/scale/run.ts` before and after the change and puts both tables in the PR body.

## Adding dependencies

`dist/` contains dependency code as is, so **bundling to 0 npm dependencies does not remove the duty to include notices**.
MIT requires the copyright notice and license text; Apache-2.0 section 4 requires a copy of the License and the contents of NOTICE (if any).

- After adding a dependency to `server/`, pass `bun run notices`. It fails if a package's SPDX cannot be read
- `bun run bundle` rebuilds `plugin/THIRD_PARTY_NOTICES.md` from `node_modules` and `scripts/licenses/embedded`. It is untracked and ships in what is released
- For packages that do not include their license text, supply a copy in `scripts/licenses/<SPDX>.txt`. Where there is no copy, cite the source
- Packages the MCP SDK carries inside its own `dist` are not in `node_modules`' dependency tree: list them in `scripts/licenses/embedded/index.json` with their license text beside it, then run `node scripts/sbom-embedded.mjs --write`. `bun run bundle` fails while the list, the bundles, and `embedded.cdx.json` disagree
- **Do not add GPL / AGPL / SSPL dependencies.** They would stop us from shipping under MIT

## Shipping

First, classify the change with `bun run release:plan -- --base <previous release commit>`. For a `plugin` release it also reads, with the owner's gh, the settings only an admin can see (immutable releases, SHA pinning required for actions, and the ruleset that keeps `plugin-v*` tags from being replaced) and fails unless all are on.

**The owner does only one thing per release: approve the `plugin-release` environment on the run page, plus, after arrival, `/reload-plugins` in open sessions and trusting the hooks in Codex's `/hooks`.**
That approval is the only gate before users. Claude does not do it in the owner's place, neither on the page nor through the API (`gh api .../pending_deployments`), even though this machine's `gh` could.
Claude runs every other command exactly as written in the steps below.

| Step | What the owner does | Why |
|---|---|---|
| 6 | Open the run from the link the run comments on the PR, read the PR (including its Release notes) and the OSV scan in the run summary, and approve `plugin-release` with Review deployments | The owner is the only reviewer, and the release pushes the plugin tag, merges, and creates the GitHub Release without asking again |

Do not merge Renovate's dependency PRs (1 a month) or lockfile maintenance PRs directly; pull them into a PR of this repository and close the original
after pulling it in (closed first, Renovate may ignore that update). A PR whose only package inputs are `server/package.json` and `server/bun.lock` needs no bump
when CI's static part (Node 24.15) finds the packed tarball the same as the last release apart from the version and README (`scripts/release-verdict.mjs`,
then `check-mcp-version.mjs --verdict`); pre-commit leaves that decision to CI (`--defer-deps`), and the push to main reuses the verdict of the pull request run same-tree reused (`scripts/main-version-check.mjs`). A tarball that differs, or a comparison that cannot run
(origin unreachable, no plugin tag for the base version), asks for a bump as before. Ship vulnerability fixes without waiting for the monthly one.

| Kind | Changes | Versions to move |
|---|---|---|
| `none` | Dev docs that do not ship, repository dev Skills, tests only, a change to the root `README.md` alone (it goes into the tarball, but ships with the next release), and a change to the server's dependency files whose packed tarball CI found the same as the last release | None |
| `plugin` | MCP, CLI, capture, hooks, plugin Skills and Agents, shared modules | Every place `VERSION_SOURCES` in `scripts/lib/release-scope.mjs` lists: `plugin/package.json` and the 3 places of the plugin channel |

The source of truth for the classification is `scripts/lib/release-scope.mjs`; the version gate and
the release command read the same file.

1. Decide the release version. For `plugin`, bring all of these to it
   - `plugin/package.json` (`"private": true` keeps it off npm)
   - `plugin/.claude-plugin/plugin.json`
   - `plugin/.codex-plugin/plugin.json`
   - The `ref` of the marketplace's source, `plugin-v<version>` (never a branch: the same commit would give different files over time)
   - The git tag `v<version>`
2. Do not put `version` directly under the marketplace entry. `plugin.json` silently wins, and a stale value hides updates
These are set up once, before the first release (without them, the release stops or goes ahead unprotected).

- The `plugin-release` environment: the owner as the only required reviewer, self-review prevention off (the owner's account pushes the tag),
  admin bypass off, deployments allowed only from tags `v*`. `scripts/release-env.mjs` stops the release in `prepare` and again in `publish` if any of this drifts
- A ruleset limiting creating, updating, and deleting tags `v*` to the owner
- A ruleset on the tags `plugin-v*` that restricts updating and deleting, with no bypass, and leaves creating allowed (the run's token creates them).
  `bun run release:plan` and `release:status` read it

3. Open a PR with the "Release notes" section filled in, and pass CI (`check`, `pr-body`, and `release`, the dry run). Keep main merged into the PR branch
   (if main has moved ahead, the tree CI checked and the tag's tree do not match). Read the `/sphica:review` result of the last head
   (and GitHub's Codex review if it left one); fix or decline each finding and resolve every thread before tagging
4. Run `git tag v<version> <head>` on **the PR head** and push it. Tagging the head, not main, lets the candidate be checked before the merge.
   Only the owner's account can create tags (the ruleset limits it). Claude pushes with the owner's credentials on this machine.
   From the tag push until the run finishes, push nothing to main, not even a README-only change: the run stops when the tag's commit
   no longer contains main (`scripts/release-gate.mjs`), and the finish fails when the merge's tree differs from the tag's
5. `.github/workflows/release.yml` runs. `prepare` checks that the tag matches every version, that the tag's commit is the head of an open PR into main,
   that `check`, `pr-body`, and `release` succeeded on that head, and that no review thread is left open (`scripts/release-gate.mjs`), and that only the owner can approve `plugin-release` (`scripts/release-env.mjs`);
   it does not rerun `verify` (the gate's `check` on the same head ran it on both Node lines), but bundles, runs `npm pack`, and checks the result with `scripts/check-tarball.mjs` (the file list, starting outside the repository, `init` in a temporary HOME).
   The PR's `release` dry run runs the same build path, so a tag never takes a path CI has not run.
   It also stops when the PR has no Release notes, and records a digest of the notes the owner is about to read.
   The SHA-512 appears in the job summary, and the run comments on the PR with its URL. Claude hands that URL to the owner.
   Beside `prepare`, `osv` scans the tag commit's dependencies with osv-scanner (`scripts/osv-summary.mjs`): the run summary shows the scanned SHA and
   `found` (with a table of packages and IDs), `none`, or `unavailable` (the scanner did not finish, exited with a code other than 0 or 1, or left results that disagree with that code or cannot be read), and the PR comment carries the same one line.
   The scanner is the osv-scanner release binary checked against the SHA-256 pinned in release.yml (`OSV_SCANNER_SHA256`).
   Neither findings nor a failed scan stop the release; `publish` waits only for the scan to finish. When the job fails before it can scan,
   the summary or the comment says so. Claude tells the owner the line when handing over the URL
6. The owner approves the `plugin-release` environment on the run page. `publish` then runs both checks again, compares the SHA-512 of the same tarball,
   and attests its provenance and SBOM. Then `plugin-tag`, the only one of the two jobs that can write to the repository, compares the SHA-512 again and runs `node scripts/plugin-tag.mjs --tgz <tgz>`, which pushes the tag `plugin-v<version>` with the run's own token. It stops when that tag exists with other files. Users do not get the version yet: main still names the last one
7. `merge` merges the PR with `gh pr merge <PR> --merge --match-head-commit <head>` using the run's token. **Users get the version from here**, since main's marketplace entry now names the new tag. A merge by that token starts no other workflow,
   so `refresh-scans` then starts `osv-scanner.yml` and `scorecard.yml` on main with `gh workflow run` (a dispatch by the token does start them)
   and lists each run's URL in its summary. A failed dispatch only warns; the release does not fail for it
8. `finish` runs `scripts/release-finish.mjs`. It checks that the merge commit's tree equals the tag's (`git diff --exit-code <head> <merge commit>`), that the tarball
   has the provenance and SBOM attestations from this tag (`gh attestation verify <tgz> --repo iroha924/sphica --signer-workflow iroha924/sphica/.github/workflows/release.yml --source-ref refs/tags/v<version>`, and again with `--predicate-type https://cyclonedx.org/bom`),
   that `plugin-v<version>` holds exactly the tarball's files, and that the marketplace on main names it. It then creates the GitHub Release from the PR body's "Release notes" section as is, only if the notes still match the digest from step 5
   (`gh release create v<version> <tgz> --verify-tag --title v<version> --notes-file <file>`; not git log, which OpenSSF Best Practices' `release_notes` does not accept) closes the issues the PR closes that are still open (a merge by the run's token does not close them), and comments the result on the PR
9. Claude follows the run with `gh run watch <run-id> --exit-status`. When it succeeds, list the two remote tags, the marketplace,
   and the Claude/Codex caches with `bun run release:status`, and confirm no step remains. Items it failed to observe show as `unknown`, not `none` or `not found`.
   Then watch the two scan runs `refresh-scans` listed (`gh run view <release run-id> --log --job <refresh-scans job id>` shows the URLs) with
   `gh run watch <id> --exit-status`. A line without a URL is reported as not observed; do not take an earlier run of the same workflow in its place

**Do not re-tag the same `v<version>`.** Its `plugin-v<version>` can never be replaced, and provenance's references could no longer be followed.

When a job fails or is cancelled (a job over its timeout is), `report-failure` comments on the PR with those jobs, whether `plugin-v<version>` was pushed (`yes`, `no`, or `unknown`; for `unknown`, check `git ls-remote origin refs/tags/plugin-v<version>` by hand), and whether the PR was merged (`unknown` when the merge job itself was stopped: look at the PR).

- `prepare` stopped only because review threads are open: nothing shipped and the tag still points at the head. Resolve each (decline it in the PR body's "Declined findings"), then run `gh run rerun <run-id> --failed`, without bumping the version. If a finding needs a fix, the fix is a new head the tag does not point to: bump the version and tag again
- `publish` stopped at "Is traffic outside the allowed endpoints blocked": nothing shipped and the tag still points at the head. Read the log of the step and of harden-runner's pre and post steps, and find the cause before rerunning. Two lines there name a cause:
  `Unable to detect default network interface, using eth0` (the agent then sets its rules on `eth0` alone, so a runner with another interface, such as `enp39s0` on AWS, is not blocked), and `TLS_STATUS returned <status>. Defaulting to TLS enabled.` (harden-runner then installs its enterprise agent in place of agent v0.18.2; whether that one blocks here is not known, and since 2.24.1 the post step of a public repository prints no agent logs then, so only the pre step's line shows it).
  On 2026-12-17 the pinned agent v0.18.2 blocked all 8 probe jobs, 2 of them on AWS (`enp39s0`). The pre step may also log up to 3 timeouts reaching `agent.api.stepsecurity.io` (5 of the 8 probe jobs gave up after 3, 1 logged none); that line alone is not the cause.
  When the cause needs no change in the repository, run `gh run rerun <run-id> --failed` without bumping the version; the owner approves once more.
  `scripts/release-gate.mjs` and the Release notes check run again in the rerun, and it needs the run's artifacts, which are kept for 7 days. A fix in the repository, or a new harden-runner pin,
  changes the tagged commit: a new head, a version bump, and a new tag
- The plugin tag was not pushed (failed in `prepare`, `publish`, or `plugin-tag` for any other reason): nothing shipped. When `plugin-tag` failed for a cause outside the repository, rerun it as the next item says. Otherwise fix it, bump the version, and ship again with a new tag
- The plugin tag was pushed but `plugin-tag` or `merge` still failed: users still get the last version, since main does not name the new tag. Fix the cause. When it needs no change in the
  repository, run `gh run rerun <run-id> --failed`, after confirming that main and the PR's Release notes have not changed since the approval (this rerun does not run
  `scripts/release-gate.mjs` again). `plugin-tag` leaves a tag that already holds these files as it is and goes on. Otherwise bump the version and ship again with a new tag, and leave the unused `plugin-v` tag where it is
- A released version turns out to be broken: ship a fixed one. When that takes long, the owner decides whether main's marketplace entry goes back to the last good
  `plugin-v` tag in the meantime (a PR that changes the versions back is refused by the version check, so ask the owner how to merge it). Clients that updated already keep the broken one until the next version
- `finish` failed after the merge: the version is out. Fix the cause and rerun the failed job with `gh run rerun <run-id> --failed` (creating the Release is skipped
  when it exists; a draft one is refused, so delete the draft first, not the tag), or run the failed check by hand with the commands in step 8
- `refresh-scans` warned that a dispatch failed, or a scan run it started failed: the release and the merge are done, so nothing is released again.
  Start the scan on main by hand with `gh workflow run <osv-scanner.yml or scorecard.yml> --repo iroha924/sphica --ref main` and watch that run

So that the marketplace never points to a tag that does not exist, the run pushes the tag before it merges (steps 6 then 7). For the same reason, never merge a release PR by hand.

## Confirming it arrived

**Claude runs every step here on the owner's machine**, including the backup and moving an old-generation DB aside. Do not hand the owner a list of
commands (measured 2026-09-26: handed over, the owner answered that only `/reload-plugins` is theirs). The owner runs only `/reload-plugins`
in open sessions and trusts the hooks in Codex's `/hooks`. `doctor` compares the plugin of both hosts with the repository under "Plugin versions".

1. If the release changed the DB generation, copy `~/.sphica/sphica.db` (with `-wal` and `-shm`) to a dated backup, move it aside, and run
   `init` (`node <the new cache>/dist/cli.js init`) in each registered repository (the old records are not carried over; say so in the report). A revision change within a
   generation needs the migration `knowledge-schema` says to design first
   **A release that raises the revision migrates after step 2, not here.** A connection checks the revision only when it opens, so a
   record server of the old version that is already running keeps saving into the migrated database, without what the new revision
   adds (after the move to revision 13 it would close a question and write no `unit_answer` row). Update both plugins first (step 2),
   have the owner run `/reload-plugins` in open sessions and close the others, then confirm with `pgrep -fl mcp-record` that no record
   server runs from the old version's cache. Codex starts it as `./dist/mcp-record.js` from the plugin's directory, so its line shows no
   version: read that process's directory with `lsof -a -p <pid> -d cwd`. A list you cannot read, or a process whose version you cannot
   tell, is not "none": do not migrate. Only then run `init` in each registered repository. Between the reload and `init` the read
   and record servers stop with "expects revision N"; capture keeps recording
   (in Codex, only after its hooks are trusted again, step 2)
2. Claude Code: `claude plugin marketplace update sphica && claude plugin update sphica@sphica`. Codex:
   `codex plugin marketplace upgrade sphica && codex plugin add sphica@sphica`. Then ask the owner to run `/reload-plugins` in open sessions.
   In sessions without an interactive terminal, MCP stays at the old version until the next session.
   In Codex, ask the owner to open `/hooks` and trust Sphica's hooks: since 0.164.0 Codex ties trust to all the files of the plugin, so
   every update stops all of them, capture included, until they are trusted again
3. In `doctor` (`node ~/.claude/plugins/cache/sphica/sphica/<version>/dist/cli.js doctor`), check that the plugin matches between the repository
   and both hosts' caches, and that no reconnect instruction remains for the running MCP
4. From a session after the update, call `status` and `search`, and check the contents of the changed MCP tools, Skills, and Agents. If capture
   changed, also check that this session's messages are found by `search` with `sources: true`, and that the "Recording" line in `doctor`
   has nothing waiting. If delivery changed, read and then edit a file with an anchored record and check the hook's context arrived (a read shows each record once per session)
5. Claude also runs the installed plugin headless, pointing `SPHICA_DB` at a temporary database so the owner's `~/.sphica` is untouched: in a scratch
   repository with one anchored record, `claude -p` (a prompt that reads the file, and the user's own review command) and `codex exec` (the same, after
   the owner trusted the hooks in `/hooks`; `--dangerously-bypass-hook-trust` shows only that the hooks work, not that they are trusted). Check the
   delivery rows, the first Sphica tool call, and the final answer. Report how many runs showed the behavior, not one run as proof
   For `codex exec`, `SPHICA_DB` is not enough: Codex starts MCP servers without it, so `read` and `search` hit the owner's `~/.sphica` (measured 2026-09-27).
   Put the database at `<tmp>/.sphica/sphica.db` and run with `HOME=<tmp>`, `CODEX_HOME=$HOME/.codex` (the installed plugin and its trust), and the real
   Node directory first on `PATH` (mise shims look under `HOME`)

`plugin/skills/review/reviewers/` also goes through the cache, so saving or restarting a session does not give the new text.
When changing aspects, read `plugin-agent-authoring` first too.

## Plugin Skills

- For a Skill that should start only when explicitly called, pair `disable-model-invocation: true` in SKILL.md (Claude Code) with
  `policy.allow_implicit_invocation: false` in the Skill directory's `agents/openai.yaml` (Codex). Codex does not read the former.
  `verify:ai` checks that Codex is never looser than Claude Code (it may be stricter, as trace is: Codex picks trace on its own only when
  the session-start notice names its file), and that the description says "Use only when the user explicitly asks" exactly for such a Skill (an agent decides
  from the description whether to start it)
- Pre-approval of MCP tools in `allowed-tools` is unverified on a real host for the record server's tools. Check it after delivery with
  `claude -p "/sphica:<skill>" --plugin-dir <plugin> --permission-mode default --output-format json` and an empty `permission_denials`
- When checking after delivery, confirm in Codex that the body is read when explicitly started with `$sphica:<skill>` too

Check the human-facing CLI output and the AI-facing MCP replies separately.
