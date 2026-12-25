// Copyright (c) 2026 iroha924 and contributors
// SPDX-License-Identifier: MIT

// The words of a search question, and whether a text holds most of them. The splitter cuts many katakana words into fragments, and counting
// each fragment lets a record holding one such word alone seem to hold most of a short question. So the listed words count once, whole.
// The index keeps the fragments (text.ts terms), so changing the list needs no migration.

import katakana from "./katakana-words.json" with { type: "json" };
import { ftsAny, MAX_WORDS, queryTerms, terms } from "./text.ts";

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });

/** Each listed spelling with every spelling of its word, the first standing for them all */
const SPELLINGS = new Map(katakana.words.flatMap((same) => same.map((w) => [w, same] as const)));
/** The terms the index holds for each spelling, under the spelling that stands for them */
const FRAGMENTS = new Map(katakana.words.map((same) => [same[0], same.map((w) => terms(w, false))]));
const LONGEST = Math.max(...[...SPELLINGS.keys()].map((w) => w.length));
// english-exempt: the long vowel mark is no script's own
const KATAKANA = /^[\p{Script=Katakana}ー]+$/u;
// english-exempt: the same mark
const KATAKANA_RUN = /[\p{Script=Katakana}ー]+/gu;
// english-exempt: the middle dot some writers put between the parts of a word
const DOT = "・";
// english-exempt: what can stand inside a word written apart: a space, a line break, a hyphen, a mark
const GAP = /(?<=[\p{Script=Katakana}ー])[^\p{L}\p{N}]+(?=[\p{Script=Katakana}ー])/gu;

const BREAK = /[^\p{L}\p{M}\p{N}]+/u;

/** Every spelling of a listed word, the one that stands for it first; any other word alone */
export const spellingsOf = (w: string): readonly string[] => SPELLINGS.get(w) ?? [w];

export const spelled = (w: string): string => spellingsOf(w)[0] ?? w;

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
  /** The words with every other katakana run whole, to look for as written */
  written: string[];
  /** Every spelling of its listed words; empty when it has none, and then words and terms are one */
  spellings: string[];
  /** The full-text query for the records that may hold its words; null when it has none */
  match: string | null;
};

export function questionOf(question: string): Question {
  const t = question.normalize("NFKC");
  const cut = queryTerms(t);
  const listed = listedIn(t);
  if (!listed.length) return { words: cut, terms: cut, written: cut, spellings: [], match: ftsAny(cut) };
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
  const counted = once(words);
  const spellings = counted.flatMap((w) => SPELLINGS.get(w) ?? []);
  // A spelling the question does not use is asked for by all its fragments together: one of them alone can be a common word, and the
  // records holding it would fill the cap on candidates
  const match = ftsAny(
    [...new Set([...cut, ...counted.filter((w) => !SPELLINGS.has(w))])],
    spellings.map((w) => terms(w, false)),
  );
  return { words: counted, terms: cut, written: once(written), spellings, match };
}

export type Weighed = {
  /** The question's words the texts hold together */
  matched: string[];
  /** Whether the first of the texts holds any of them */
  own: boolean;
  /** Whether they hold most of the question */
  strong: boolean;
  /** How many words they hold when a listed word whose fragments are all there, apart, counts too: enough to name a record, not to call it a hit */
  near: number;
};

/**
 * What texts hold of a question. Texts holding most of its terms but not most of its words are also taken when most of the words stand in
 * them as written: the splitter can cut a run so that a listed word in it is not found, and a writer can put a space or a line break in one.
 */
export function weigh(q: Question, ...texts: string[]): Weighed {
  const held = texts.map((text) => heldIn(q, text));
  const among = (ws: string[], has: (h: Held, w: string) => boolean) =>
    ws.filter((w) => held.some((h) => has(h, w)));
  const inWords = (h: Held, w: string) => h.words.has(w);
  const apart = (h: Held, w: string) =>
    (FRAGMENTS.get(w) ?? []).some((parts) => parts.every((f) => h.words.has(f)));
  const answer = (strong: boolean, has: (h: Held, w: string) => boolean): Weighed => ({
    matched: among(q.words, has),
    own: q.words.some((w) => held[0] && has(held[0], w)),
    strong,
    near: q.words.filter((w) => held.some((h) => has(h, w) || apart(h, w))).length,
  });
  const counted = answer(false, inWords);
  if (most(counted.matched.length, q.words.length)) return { ...counted, strong: true };
  if (!q.spellings.length || !most(among(q.terms, inWords).length, q.terms.length)) return counted;
  const joined = new Map(held.map((h) => [h, h.text.replace(GAP, "")]));
  const stands = (h: Held, w: string) =>
    inWords(h, w) || (KATAKANA.test(w) && spellingsOf(w).some((x) => joined.get(h)?.includes(x)));
  return most(among(q.written, stands).length, q.written.length) ? answer(true, stands) : counted;
}

type Held = { words: Set<string>; text: string };

function heldIn(q: Question, text: string): Held {
  const words = new Set(terms(text));
  if (!q.spellings.length) return { words, text: "" };
  const t = text.normalize("NFKC").replaceAll(DOT, "");
  const here = q.spellings.filter((w) => t.includes(w));
  // Splitting costs the most, and no listed word crosses a space or a mark, so only the pieces with one of the question's words are split again
  if (here.length)
    for (const piece of t.split(BREAK))
      if (here.some((w) => piece.includes(w))) for (const { word } of listedIn(piece)) words.add(word);
  return { words, text: t };
}
