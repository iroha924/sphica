// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

export const DIRECTORY_BRANCH: string;
export const EXIT: { behind: number; refused: number };
export class Refused extends Error {}
export function isRelease(version: unknown): version is string;
export function missingRules(rules: { type: string }[]): string[];
export interface BranchTip {
  commit: string;
  tree: string;
  /** What package.json on the branch says, whatever its type: null when it cannot be read */
  version: unknown;
}
export function branchTip(git: (args: string[]) => string): BranchTip | null;
export function needsUpdate(
  latest: string,
  tip: BranchTip | null,
  published: string[],
  treeOf: (version: string) => string,
): boolean;
export function branchReport(status: number | null): {
  line: string;
  issue: string | null;
  unknown: string | null;
};
