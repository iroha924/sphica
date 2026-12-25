// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The words of a search question, and whether a text holds most of them. The splitter cuts many katakana words into fragments, and counting
// each fragment lets a record holding one such word alone seem to hold most of a short question. So the listed words count once, whole.
// The index keeps the fragments (text.ts terms), so changing the list needs no migration.

import katakana from "./katakana-words.json" with { type: "json" };
import { MAX_WORDS, queryTerms, terms } from "./text.ts";

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

/** Each listed spelling with every spelling of its word, the first standing for them all */
const SPELLINGS = new Map(katakana.words.flatMap((same) => same.map((w) => [w, same] as const)));
const LONGEST = Math.max(...[...SPELLINGS.keys()].map((w) => w.length));
// english-exempt: the long vowel mark is no script's own
const KATAKANA = /^[\p{Script=Katakana}ー]+$/u;
// english-exempt: the same mark
const KATAKANA_RUN = /[\p{Script=Katakana}ー]+/gu;
// english-exempt: the middle dot some writers put between the parts of a word
const DOT = "・";

/** A listed word by the spelling that stands for it; any other word as it is */
export const spelled = (w: string): string => SPELLINGS.get(w)?.[0] ?? w;

const most = (some: number, of: number): boolean => some * 2 > of;

type Listed = { start: number; end: number; word: string };

/**
 * The listed words of a text, the longest from the left, where the splitter's cuts fall on both ends. Elsewhere the letters may belong to
 * two other words: server and response written together in katakana hold serverless.
 */
function listedIn(text: string): Listed[] {
  const cuts = [...Array.from(segmenter.segment(text), (s) => s.index), text.length];
  const found: Listed[] = [];
  let from = 0;
  for (const [i, start] of cuts.entries()) {
    if (start < from) continue;
    const ends = cuts.slice(i + 1, i + 1 + LONGEST).filter((c) => SPELLINGS.has(text.slice(start, c)));
    const end = ends.at(-1);
    if (end === undefined) continue;
    found.push({ start, end, word: spelled(text.slice(start, end)) });
    from = end;
  }
  return found;
}

export type Question = {
  /** Its content words, each once, in order: what a search counts and shows */
  words: string[];
  /** The same words as the index cuts them */
  terms: string[];
  /** What the index is asked for: the terms, and the fragments of every spelling of a listed word */
  asked: string[];
  /** The words with every other katakana run whole, to look for as written */
  written: string[];
  /** Every spelling of its listed words; empty when it has none, and then words and terms are one */
  spellings: string[];
};

export function questionOf(question: string): Question {
  const t = question.normalize("NFKC");
  const cut = queryTerms(t);
  const listed = listedIn(t);
  if (!listed.length) return { words: cut, terms: cut, asked: cut, written: cut, spellings: [] };
  const words: string[] = [];
  const written: string[] = [];
  let from = 0;
  for (const { start, end, word } of [...listed, { start: t.length, end: t.length, word: "" }]) {
    const between = t.slice(from, start);
    const ws = queryTerms(between);
    words.push(...ws, word);
    written.push(...ws.filter((w) => !KATAKANA.test(w)), ...(between.match(KATAKANA_RUN) ?? []), word);
    from = end;
  }
  const once = (ws: string[]) => [...new Set(ws.filter(Boolean))].slice(0, MAX_WORDS);
  const spellings = [...new Set(listed.flatMap(({ word }) => SPELLINGS.get(word) ?? []))];
  const counted = once(words);
  const unlisted = counted.filter((w) => !SPELLINGS.has(w));
  return {
    words: counted,
    terms: cut,
    asked: [...new Set([...cut, ...unlisted, ...spellings.flatMap((w) => terms(w, false))])],
    written: once(written),
    spellings,
  };
}

export type Judged = {
  /** The question's words the texts hold together, and those the first of them holds */
  matched: string[];
  own: string[];
  /** Whether that is most of the question */
  strong: boolean;
};

/**
 * What texts hold of a question. A record held by its terms alone is also taken when most of the words stand in it as written: the splitter can
 * cut a run so that a listed word in it is not found, and only such a record, which the index's terms already match, is taken this way.
 */
export function judge(q: Question, ...texts: string[]): Judged {
  const held = texts.map((text) => heldIn(q, text));
  const answer = (strong: boolean, has: (h: Held, w: string) => boolean): Judged => ({
    matched: q.words.filter((w) => held.some((h) => has(h, w))),
    own: q.words.filter((w) => held[0] && has(held[0], w)),
    strong,
  });
  const cut = answer(false, (h, w) => h.words.has(w));
  if (most(cut.matched.length, q.words.length)) return { ...cut, strong: true };
  const count = (ws: string[], has: (h: Held, w: string) => boolean) =>
    ws.filter((w) => held.some((h) => has(h, w))).length;
  if (
    !q.spellings.length ||
    !most(
      count(q.terms, (h, w) => h.words.has(w)),
      q.terms.length,
    )
  )
    return cut;
  const stands = (h: Held, w: string) =>
    h.words.has(w) || (KATAKANA.test(w) && (SPELLINGS.get(w) ?? [w]).some((x) => h.text.includes(x)));
  return most(count(q.written, stands), q.written.length) ? answer(true, stands) : cut;
}

type Held = { words: Set<string>; text: string };

function heldIn(q: Question, text: string): Held {
  const words = new Set(terms(text));
  if (!q.spellings.length) return { words, text: "" };
  const t = text.normalize("NFKC").replaceAll(DOT, "");
  // Splitting costs the most, and no word crosses a line, so only the lines with one of the question's words are split again
  for (const line of t.split("\n"))
    if (q.spellings.some((w) => line.includes(w))) for (const { word } of listedIn(line)) words.add(word);
  return { words, text: t };
}
