import type { DecisionAnswer, DecisionQuestion } from "@shared/decisions";
import { nativeServing } from "../../src/core/decisions/decisionModel";
import { type MergeWords, WORDS_QUESTION_VERSION } from "../../src/core/decisions/mergeWords";
import type { AppDatabase } from "../../src/core/storage/db";

/**
 * A merge offer asks the merge question and, one request each per direction
 * with no kept reading, which risk radar reading that direction names and what
 * its words say about merging (`readMergeQuestion`, `MergeReadings`). This
 * answers them as directions that permit merging, or say `words` about it, and
 * name no risk reading, so a stand-in written for the merge question alone
 * keeps its meaning; it returns undefined for the merge question's own request.
 */
export function readingsNone(
  questions: Record<string, DecisionQuestion>,
  words?: MergeWords,
): Record<string, DecisionAnswer> | undefined {
  if (Object.hasOwn(questions, "merge")) return undefined;
  const said = wordsRead(questions, words);
  if (said) return said;
  const serving = nativeServing(questions, "reading-stand-in");
  return Object.fromEntries(
    Object.keys(questions).map((id) => [
      id,
      { value: "none", outcome: "answered" as const, version: serving.versions[id] ?? "" },
    ]),
  );
}

/** The answer to a request asking what a direction's words say about merging; undefined for any other. */
export function wordsRead(
  questions: Record<string, DecisionQuestion>,
  words: MergeWords | "failed" | "abstained" = "permits",
): Record<string, DecisionAnswer> | undefined {
  if (!Object.hasOwn(questions, "words")) return undefined;
  const version = nativeServing(questions, "words-stand-in").versions.words ?? "";
  return {
    words:
      words === "failed" || words === "abstained"
        ? { value: "unsure", outcome: words, version }
        : { value: words, outcome: "answered", version },
  };
}

/** How many of a stand-in's calls asked the merge question itself. */
export function mergeAsks(decide: {
  mock: { calls: [unknown, unknown, Record<string, DecisionQuestion>, ...unknown[]][] };
}): number {
  return decide.mock.calls.filter(([, , questions]) => Object.hasOwn(questions, "merge")).length;
}

/**
 * Leaves the ledger as an update to the words question finds it: no reading of
 * what a direction's words say about merging, and answers that name no version
 * of that question. With `otherFacts` they read other facts than a merge reads
 * now, as answers do when an update adds one.
 */
export function beforeWordsQuestion(db: AppDatabase, otherFacts: boolean): void {
  db.prepare("DELETE FROM decisions WHERE kind='merge-reading' AND rule LIKE ?").run(
    `%${WORDS_QUESTION_VERSION}`,
  );
  db.prepare(
    `UPDATE decisions SET facts_json=json_set(facts_json,
       '$.version',replace(json_extract(facts_json,'$.version'),?,''),
       '$.contextSha',CASE WHEN ? THEN 'other facts' ELSE json_extract(facts_json,'$.contextSha') END)
     WHERE kind='merge' AND facts_json IS NOT NULL`,
  ).run(`+${WORDS_QUESTION_VERSION}`, otherFacts ? 1 : 0);
}
