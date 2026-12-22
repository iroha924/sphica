// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

export function failureReport(input: {
  needs: Record<string, { result: string }>;
  tag: string;
  released: boolean | null;
  run: string;
}): string | null;
