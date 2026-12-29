import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  englishAt,
  readSiteLanguages,
  reviewedFingerprints,
  unrecordedParts,
  writeFingerprints,
} from "./docs-site-languages.ts";
import { errorLine } from "./github-errors.ts";
import { openModuleRunner, REPO_ROOT } from "./moduleRunner.ts";
import {
  addedRecords,
  addToRecord,
  changeBase,
  generatedJson,
  lineMarks,
  type ReviewRecord,
  recordLine,
  reviewed,
  textAt,
  textFingerprint,
} from "./review-records.ts";

/**
 * The generator of the review fingerprints (docs/testing/review-fingerprints.md), which the merge batch runs (scripts/batch-regenerate.ts).
 * It writes a new value only for text whose changes since this checkout left
 * main each recorded a re-read, and leaves every other as it was, so the
 * check that compares it still fails.
 *
 *   node scripts/generate-review-fingerprints.ts            writes what it may
 *   node scripts/generate-review-fingerprints.ts --check    fails on a change
 *       with no record, and on a prompt value out of step
 *   node scripts/generate-review-fingerprints.ts --write --check   repairs
 *       recorded changes before checking, using the same wording load
 *   node scripts/generate-review-fingerprints.ts --record "<why>"   records
 *       that the served card texts' new words were read, and writes them
 *
 * The docs pages' values are compared by scripts/docs-site-languages.ts, and
 * their records are written by its --stamp.
 */

const PROMPTS = "src/core/prompts";
export const WORDING_FILE = `${PROMPTS}/wording.generated.json`;
export const WORDING_RECORDS = `${PROMPTS}/wording-records`;
const SITE_RECORDS = "docs-site/reviews";

export type Wording = { CARD_AUTHORING: string; HANDOFF: string };
const TEXTS = ["CARD_AUTHORING", "HANDOFF"] as const;
/** Each served text's sentences as fingerprints, in order. */
export type Sentences = Record<keyof Wording, readonly string[]>;
/**
 * The wording file: each text's value, and its sentences, so what a change
 * moved is read from main's copy of this file without building main's texts.
 */
export type WordingFile = Partial<Wording> & { sentences: Partial<Sentences> };

/** The value the wording file holds for a text. */
export function wordingHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** A served text's sentences as fingerprints, so a record names the sentences a change touched. */
export function sentenceFingerprints(text: string): string[] {
  return text.split(/(?<=[.?!])\s+/).map(textFingerprint);
}

/** Sentences a line each, as review records compare them. */
const lined = (sentences: readonly string[]) => sentences.join("\n");

function sentencesOf(wording: Wording): Sentences {
  return {
    CARD_AUTHORING: sentenceFingerprints(wording.CARD_AUTHORING),
    HANDOFF: sentenceFingerprints(wording.HANDOFF),
  };
}

async function currentWording(): Promise<Wording> {
  const runner = await openModuleRunner();
  try {
    const card = await runner.import<Wording>(join(REPO_ROOT, PROMPTS, "cardContract.ts"));
    return { CARD_AUTHORING: card.CARD_AUTHORING, HANDOFF: card.HANDOFF };
  } finally {
    await runner.close();
  }
}

/**
 * The sentences at the base. A base without the wording file, or no history,
 * has nothing to compare with, so no sentence reads as changed and a value
 * that differs is written only for words a record read exactly.
 */
function sentencesAt(base: string | undefined, now: Wording): Sentences {
  const file = base ? textAt(REPO_ROOT, base, WORDING_FILE) : "";
  return file ? (JSON.parse(file) as { sentences: Sentences }).sentences : sentencesOf(now);
}

function readWording(): WordingFile {
  const path = join(REPO_ROOT, WORDING_FILE);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { sentences: {} };
}

/**
 * The wording file for these texts. Its sentences come first, as
 * reviewedWording builds it, so the batch leaves a recorded file byte for byte.
 */
export function wordingFile(now: Wording): WordingFile {
  return {
    sentences: sentencesOf(now),
    CARD_AUTHORING: wordingHash(now.CARD_AUTHORING),
    HANDOFF: wordingHash(now.HANDOFF),
  };
}

/** Whether the file holds a text's current value and sentences. */
function holds(file: WordingFile, now: WordingFile, name: keyof Wording): boolean {
  return file[name] === now[name] && JSON.stringify(file.sentences[name]) === JSON.stringify(now.sentences[name]);
}

/** The wording file a generator may write: a text's new values only when its change was recorded. */
export function reviewedWording(
  had: WordingFile,
  before: Sentences,
  now: Wording,
  records: readonly ReviewRecord[],
): { values: WordingFile; held: string[] } {
  const current = wordingFile(now);
  const values: WordingFile = { sentences: {} };
  const held: string[] = [];
  for (const name of TEXTS) {
    const written =
      had[name] === current[name] ||
      reviewed(name, lined(before[name]), lined(sentenceFingerprints(now[name])), records);
    if (!written) held.push(name);
    const from = written ? current : had;
    if (from[name]) values[name] = from[name];
    if (from.sentences[name]) values.sentences[name] = from.sentences[name];
  }
  return { values, held };
}

/** Each served text changed since its base with no record of the re-read. */
export function unrecordedWording(before: Sentences, now: Wording, records: readonly ReviewRecord[]): string[] {
  return TEXTS.filter((name) => {
    const [was, is] = [lined(before[name]), lined(sentenceFingerprints(now[name]))];
    return lineMarks(was, is).length > 0 && !reviewed(name, was, is, records);
  });
}

const RECORD_COMMAND = 'node scripts/generate-review-fingerprints.ts --record "<what changed and why>"';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const base = changeBase(REPO_ROOT);
  const now = await currentWording();
  const before = sentencesAt(base, now);
  const current = wordingFile(now);
  const at = args.indexOf("--record");
  if (at !== -1) {
    const why = args[at + 1]?.trim();
    if (!why || why.startsWith("--")) throw new Error(`usage: ${RECORD_COMMAND}`);
    const had = readWording();
    const record = (name: keyof Wording) =>
      recordLine(name, lined(before[name]), lined(sentenceFingerprints(now[name])));
    const moved = TEXTS.filter(
      (name) =>
        !holds(had, current, name) || lineMarks(lined(before[name]), lined(sentenceFingerprints(now[name]))).length > 0,
    );
    if (moved.length === 0) return console.log("The served card texts are as recorded; nothing to add.");
    addToRecord(REPO_ROOT, WORDING_RECORDS, ".md", [why, ...moved.map(record)]);
    writeFileSync(join(REPO_ROOT, WORDING_FILE), generatedJson(current));
    return console.log(`Recorded ${moved.join(" and ")} and wrote ${WORDING_FILE}.`);
  }
  const site = readSiteLanguages();
  // Without history nothing can be told reviewed, so no record is read.
  const englishBefore = base ? englishAt(base) : (name: string) => site.english.get(name) ?? "";
  const siteRecords = base ? addedRecords(REPO_ROOT, SITE_RECORDS, base) : [];
  const wordingRecords = base ? addedRecords(REPO_ROOT, WORDING_RECORDS, base) : [];
  const check = args.includes("--check");
  let had = readWording();
  if (!check || args.includes("--write")) {
    const docs = reviewedFingerprints(site, englishBefore, siteRecords);
    writeFingerprints(docs.recorded);
    const wording = reviewedWording(had, before, now, wordingRecords);
    had = wording.values;
    const path = join(REPO_ROOT, WORDING_FILE);
    const generated = generatedJson(had);
    if (!existsSync(path) || readFileSync(path, "utf8") !== generated) writeFileSync(path, generated);
    const held = [...docs.held, ...wording.held];
    if (held.length > 0) console.log(`Left as they were, with no record that their change was read: ${held.join("; ")}`);
  }
  if (check) {
    const problems = [
      ...TEXTS.filter((name) => !holds(had, current, name)).map(
        (name) => `${WORDING_FILE} does not hold ${name}'s words: once they are read, run ${RECORD_COMMAND}`,
      ),
      ...unrecordedWording(before, now, wordingRecords).map(
        (name) => `${name} changed with no record of it: run ${RECORD_COMMAND}`,
      ),
      ...unrecordedParts(site, englishBefore, siteRecords).map(
        (part) =>
          `${part} has no record of a re-read since its English changed: bring it up to date, then run node scripts/docs-site-languages.ts --stamp docs-site/src/content/docs/${part.split(" ")[0]}`,
      ),
    ];
    if (!base) console.log("No history reaches where this checkout left main, so no record was read.");
    for (const problem of problems) console.error(errorLine(problem, { title: "Review records" }));
    if (problems.length > 0) process.exit(1);
    console.log("The review records check passed.");
  }
}

if (process.argv[1]?.endsWith("generate-review-fingerprints.ts")) await main();
