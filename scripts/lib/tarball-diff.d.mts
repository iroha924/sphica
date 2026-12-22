// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

export interface Verdict {
  verdict: "same" | "differs" | "unknown";
  paths: string[];
  reason: string;
  release: { version: string; commit: string } | null;
}
export function verdictFor(o: {
  git: (args: string[], options?: object) => string;
  packed: string;
  version: string;
  work: string;
  remote?: string;
}): Verdict;
