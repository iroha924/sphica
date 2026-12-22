// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

type Git = (args: string[], options?: object) => string;
export function gitIn(cwd: string): Git;
export function pluginTags(git: Git, remote?: string): { version: string; commit: string }[];
export function fetchPluginTag(git: Git, version: string, remote?: string): string | null;
export function unpack(tgz: string, dir: string): string;
export function treeOf(git: Git, tgz: string, work: string): string;
