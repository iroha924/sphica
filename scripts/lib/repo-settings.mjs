// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Repository settings a release relies on that only an admin can read, so release.yml's GITHUB_TOKEN cannot check them.
// release:plan and release:status read them locally with the owner's gh and report each one as on, off, or unknown.

// Users install what a plugin tag holds, so whoever could move one would ship code past the owner's approval. Creating one stays allowed,
// as release.yml's token does: the plugin-tag job stops at a version that has one, and nothing points users at a tag but a merge into main
const guardsPluginTags = (ruleset) => {
  const types = (ruleset?.rules ?? []).map((rule) => rule.type);
  const { include, exclude } = ruleset?.conditions?.ref_name ?? {};
  return (
    ruleset?.target === "tag" &&
    ruleset.enforcement === "active" &&
    ruleset.bypass_actors?.length === 0 &&
    include?.includes("refs/tags/plugin-v*") === true &&
    exclude?.length === 0 &&
    types.includes("update") &&
    types.includes("deletion") &&
    // Restricting creation too would stop the run at its push, after the owner approved
    !types.includes("creation")
  );
};

/**
 * The state of each setting from what `gh api` returned: `{ status, body }` per endpoint, status null when gh could not run.
 * Immutable releases answers 200 with `enabled` (observed with it off, although the docs say 404). A 404 is unknown, never off:
 * it also means a wrong repository name or no access.
 */
function settingsState({ immutable, actions, tags }) {
  const state = (on, off) => (on ? "on" : off ? "off" : "unknown");
  return [
    {
      name: "immutable releases",
      state: state(
        immutable.status === 200 && immutable.body?.enabled === true,
        immutable.status === 200 && immutable.body?.enabled === false,
      ),
    },
    {
      name: "SHA pinning required for actions",
      state: state(
        actions.status === 200 && actions.body?.sha_pinning_required === true,
        actions.status === 200 && actions.body?.sha_pinning_required === false,
      ),
    },
    {
      name: "plugin tags cannot be replaced or deleted",
      state: state(
        tags.status === 200 && tags.body.some(guardsPluginTags),
        tags.status === 200 && !tags.body.some(guardsPluginTags),
      ),
    },
  ];
}

/** Reads one endpoint with gh: the HTTP status from gh's error text, the parsed body on success. */
export function observe(run, endpoint) {
  try {
    return { status: 200, body: JSON.parse(run(["api", endpoint])) };
  } catch (e) {
    const text = String(e && typeof e === "object" && "stderr" in e ? e.stderr : e);
    const code = /\(HTTP (\d{3})\)/.exec(text)?.[1];
    return { status: code ? Number(code) : null, body: null };
  }
}

/** Every ruleset in full: the list leaves out the rules and who bypasses them. One that cannot be read makes the whole unread */
function observeRulesets(run, repo) {
  const list = observe(run, `repos/${repo}/rulesets?per_page=100`);
  if (!Array.isArray(list.body)) return { status: null, body: null };
  const all = list.body.map(({ id }) => observe(run, `repos/${repo}/rulesets/${id}`));
  const failed = all.find(({ status }) => status !== 200);
  return failed ? { status: failed.status, body: null } : { status: 200, body: all.map(({ body }) => body) };
}

/** Each setting's state for the repository, every one unknown when repo is null (its name could not be read) */
export function repoSettings(run, repo) {
  const unseen = { status: null, body: null };
  return settingsState({
    immutable: repo ? observe(run, `repos/${repo}/immutable-releases`) : unseen,
    actions: repo ? observe(run, `repos/${repo}/actions/permissions`) : unseen,
    tags: repo ? observeRulesets(run, repo) : unseen,
  });
}
