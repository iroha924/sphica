# Security Policy

## Supported versions

Only the latest release, the one the marketplace on `main` names, receives security fixes.
Older versions do not get backports, so please upgrade before reporting.

## Reporting a vulnerability

**Do not open a public issue for a security report.** Use GitHub's private vulnerability reporting instead:

1. Open <https://github.com/iroha924/sphica/security/advisories/new>.
2. Describe the problem, the affected version (`/sphica:doctor` shows it), the steps to reproduce it, and the impact you observed.
3. Submit the form. Only the maintainer is notified.

Sphica is maintained by one person. Reports are handled on a best-effort basis. Issues that expose credentials, run commands, or compromise a release are handled before any other work.
After a fix is released, a GitHub Security Advisory is published and the reporter is credited unless they ask not to be.

## Scope

In scope:

- The Claude Code and Codex plugin released from this repository: the MCP servers, the hooks, the CLI, and the Skills
- The `sphica` package on npm: 0.6.78 is its last version, and it gets no fixes. Report one that shows the same problem in the current release
- The release pipeline in `.github/workflows/`

Out of scope. Please report these to their own projects:

- Claude Code, Codex, Node.js, `git`, and the GitHub CLI
- The behavior of the model that reads Sphica's records

## What Sphica trusts

Sphica keeps its records in a local SQLite file (`~/.sphica/sphica.db`), with recordings that are not yet written and a few helper files elsewhere under `~/.sphica/`. It does not run a network server.
Pull request text read by the harvest Skill, as well as recorded conversations, may have been written by someone else.
Sphica treats that text as data. Sphica ships two MCP servers. The read server (status, search, read) opens the database read-only.
The record server writes records only through tools bound to one run (`trace_begin`, `harvest_begin`, or `glean_begin` starts it; `record_check` and `record_save` take its id), and removes sources only through `forget_apply` after the owner confirms. Apart from that, only the database migration `init` runs removes a source: when it merges two projects of one repository, a source both hold is kept once. Capture writes recordings through its own connection.
A way to make Sphica write outside those paths, or to make recorded text act as instructions, is in scope.

## Checking a release

In Japanese: [リリースを自分で確かめる](docs/ja/verify-release.md)

Each release is built by GitHub Actions from a tag on the head of a pull request whose CI has passed.
It is released only after the maintainer approves the release environment on GitHub, with no stored secret.
Users install the files on the tag `plugin-v<version>`. The same files are attached to the [GitHub Release](https://github.com/iroha924/sphica/releases) of `v<version>` as `sphica-<version>.tgz`, and that file is signed.

To check the signature of the latest release yourself, run this in an empty directory with the GitHub CLI (`gh`):

```bash
gh release download --repo iroha924/sphica --pattern "sphica-*.tgz"
gh attestation verify sphica-*.tgz --repo iroha924/sphica
```

It shows which workflow built the file and from which commit. The signature is made through Sigstore, so there is no key to fetch.

The SBOM (the list of dependencies bundled into the plugin) has an attestation of its own:

```bash
gh attestation verify sphica-*.tgz --repo iroha924/sphica --predicate-type https://cyclonedx.org/bom
```

To check that the tag you installed from holds the same files, compare the two (`<version>` is the release's):

```bash
git clone --quiet --depth 1 --branch plugin-v<version> https://github.com/iroha924/sphica.git tag
tar xzf sphica-<version>.tgz
diff -r tag/plugin package && echo same
```

Releases up to 0.6.78 went to npm and have no `plugin-v` tag.

## Dependency updates

Dependabot opens weekly pull requests to update the GitHub Actions used in CI, and Renovate opens monthly ones for the npm dependencies bundled into the plugin.
