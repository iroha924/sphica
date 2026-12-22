// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

export function releaseNotes(body: string | null | undefined): string | null;
export function releaseMerge(log: string, tagCommit: string): string | null;
export const ATTESTED: { SBOM: string; provenance: string };
export function attestationArgs(tgz: string, repo: string, tag: string, predicate: string): string[];
