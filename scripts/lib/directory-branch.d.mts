// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

export const DIRECTORY_BRANCH: string;
export const EXIT: { differs: number; unprotected: number; unprotectedAndDiffers: number };
export function madeBy(git: (args: string[]) => string, commit: string): string;
export function branchTip(git: (args: string[]) => string): { commit: string; tree: string } | null;
export function missingRules(
  rules: { type: string; ruleset_id: number }[],
  rulesetOf: (id: number) => { bypass_actors?: { actor_type: string; actor_id: number | null }[] },
): string[];
export function branchReport(status: number | null): {
  line: string;
  issue: string | null;
  unknown: string | null;
};
