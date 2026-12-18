// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

export type EmbeddedPackage = {
  name: string;
  version: string;
  license: string;
  source: string;
  in: string;
  text: string;
};
export function embeddedPackages(dir?: string): { packages: EmbeddedPackage[]; problems: string[] };
export function markedPackages(text: string): Set<string>;
export function embeddedProblems(
  metas: Record<string, unknown>,
  read: (input: string) => string,
  listed: { name: string; version: string }[],
): string[];
export type EmbeddedComponent = {
  type: "library";
  name: string;
  version: string;
  purl: string;
  licenses: { license: { id: string } }[];
};
export function embeddedBom(packages: { name: string; version: string; license: string }[]): {
  bomFormat: "CycloneDX";
  specVersion: string;
  version: number;
  components: EmbeddedComponent[];
};
export function embeddedBomText(packages: { name: string; version: string; license: string }[]): string;
export const EMBEDDED_BOM: string;
export function withEmbedded<T extends { components?: unknown[] }>(
  bom: T,
  packages: { name: string; version: string; license: string }[],
): T & { components: unknown[] };
