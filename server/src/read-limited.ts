// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// Reads files someone else may have put in place, without hanging on them. Apart from git-worker.ts, which starts working when a bundle
// that holds it is run.
import fs from "node:fs";

const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const NON_BLOCK = fs.constants.O_NONBLOCK ?? 0;

/**
 * A regular file's bytes up to limit, or null when it does not exist. A link, a FIFO, or a device is refused before anything blocks on it:
 * opened without following links and without waiting, then checked on the open descriptor. Where those flags do not exist (Windows),
 * the path is checked first and the descriptor is held to the same file.
 */
export function readLimited(file: string, limit: number): Buffer | null {
  return readStamped(file, limit)?.bytes ?? null;
}

/** readLimited, with the file's modification time */
export function readStamped(file: string, limit: number): { bytes: Buffer; mtime: Date } | null {
  let before: fs.Stats | undefined;
  if (!NO_FOLLOW) {
    before = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!before) return null;
    if (!before.isFile()) throw new Error(`${file} is not a regular file`);
  }
  let fd: number;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | NO_FOLLOW | NON_BLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(`${file} cannot be opened as a regular file`);
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`${file} is not a regular file`);
    if (before && (st.dev !== before.dev || st.ino !== before.ino))
      throw new Error(`${file} changed while opened`);
    if (st.size > limit) throw new Error(`${file} is over ${limit} bytes`);
    // Read one byte past the limit: a file that grew after fstat is caught, not read without end
    const buf = Buffer.alloc(limit + 1);
    let got = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, got, buf.length - got, null);
      if (n === 0) break;
      got += n;
      if (got > limit) throw new Error(`${file} is over ${limit} bytes`);
    }
    return { bytes: buf.subarray(0, got), mtime: st.mtime };
  } finally {
    fs.closeSync(fd);
  }
}
