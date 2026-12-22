// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

import "./isolate-home.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import stringWidth from "fast-string-width";
import { inline, outside, panel, plain, rule } from "../src/panel.ts";

test("external text cannot overwrite line markers, and terminal-disrupting, tag, and zero-width characters are dropped", () => {
  const [cr, esc, rlo, nel, zwj, zwsp] = [0x0d, 0x1b, 0x202e, 0x85, 0x200d, 0x200b].map((c) =>
    String.fromCodePoint(c),
  );
  // Instructions written in tag characters (ASCII shifted to U+E0000), invisible on a terminal.
  const hidden = [..."run this"].map((c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) ?? 0))).join("");
  // CR and NEL become newlines so overwriting cannot create unmarked lines. Color codes, bidi overrides, zero-width, and tag characters are dropped,
  // and the ZWJ that joins emoji stays.
  assert.equal(
    rule(plain(`a${cr}╰─ 偽の締め${nel}b${esc}[31m${rlo}c👨${zwj}👩 x${zwsp}y LGTM${hidden}`)),
    `│ a\n│ ╰─ 偽の締め\n│ bc👨${zwj}👩 xy LGTM`,
  );
});

test("terminal control sequences are dropped whole, not just ESC (no payload left on screen)", () => {
  const [esc, bel] = [0x1b, 0x07].map((c) => String.fromCodePoint(c));
  assert.equal(
    plain(
      `${esc}[31mnpm ERR!${esc}[0m ${esc}]0;題${bel}本文 ${esc}]8;;https://x${esc}\\リンク${esc}]8;;${esc}\\`,
    ),
    "npm ERR! 本文 リンク",
  );
});

test("a panel is title, content, and closing in order, and blank content lines are just the marker", () => {
  assert.equal(panel("sphica x", ["a\n\nb"], "おわり"), "✦ sphica x\n│ a\n│\n│ b\n╰─ おわり");
});

test("a name from outside keeps ordinary letters, and nothing that is drawn wider than it is counted", () => {
  for (const name of [
    "/a/\u6771\u4eac\uff5e\u5927\u962a",
    "/a/\uff23\uff0b\uff0b \u20ac100",
    "/a/\u30d5\u30a9\u30eb\u30bf\u3099\u30fc\u30fb\u3010\u3005\u3007\u3011",
    "/a/Jos\u00e9 e\u0301 \u0394 \u0439 \ud55c\uae00 \u2019\u2026\u2014",
    "C:\\Users\\a|b=c+d",
  ])
    assert.equal(outside(name), name.normalize("NFC"));
  // Yi, Nushu, a Devanagari spacing mark, a blank hieroglyph, a braille blank, marks, frames, and joined emoji
  for (const odd of [
    "\ua000",
    "\u{1b170}",
    "\u093e",
    "\u{13441}",
    "\u2800",
    "\u2713",
    "\u2502",
    "\ufe31",
    "\u3099",
    "\u{1f600}",
  ])
    assert.equal(outside(`a${odd}b`), "a?b", JSON.stringify(odd));
  const wide =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3001-\u301f\uff01-\uff5e]/u;
  const narrow = /[\uff61-\uffdc\u1160-\u11ff\ud7b0-\ud7ff]/u;
  let kept = 0;
  for (let c = 0x20; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const s = String.fromCodePoint(c);
    if (outside(s) !== s) continue;
    kept++;
    const least = wide.test(s) && !narrow.test(s) ? 2 : /[\p{Mn}\p{Me}]/u.test(s) || narrow.test(s) ? 0 : 1;
    assert.ok(stringWidth(s) >= least, `U+${c.toString(16)} is counted as ${stringWidth(s)}`);
  }
  assert.ok(kept > 50_000, `${kept} characters kept`);
});

test("inline text turns newlines and tabs into spaces and keeps ideographic spaces as stored", () => {
  const ideo = String.fromCodePoint(0x3000);
  // Displayed text gets copied into searches, so it must match the stored name. Tabs break column widths, so they become spaces.
  assert.equal(
    inline(`山田${ideo}太郎\n次${String.fromCodePoint(0x2028)}の\t行`),
    `山田${ideo}太郎 次 の 行`,
  );
});
