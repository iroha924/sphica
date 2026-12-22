// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

type Observed = { status: number | null; body: unknown };
export function repoSettings(
  run: (args: string[]) => string,
  repo: string | null,
): { name: string; state: "on" | "off" | "unknown" }[];
export function observe(run: (args: string[]) => string, endpoint: string): Observed;
