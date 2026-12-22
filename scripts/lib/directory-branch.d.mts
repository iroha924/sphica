// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

export const DIRECTORY_BRANCH: string;
export interface BranchTip {
  commit: string;
  tree: string;
  version: string;
}
export function branchStep(
  next: { version: string; tree: string },
  tip: BranchTip | null,
): "create" | "update" | "same";
export function branchTip(git: (args: string[]) => string): BranchTip | null;
export function branchReport(
  version: string | null | undefined,
  latest: string | null | undefined,
): { line: string; issue: string | null; unknown: string | null };
