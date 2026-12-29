import type { ChangePresentation } from "./changePresentation";
import { LIVE_VALIDATION_WORDS, type LiveValidation, type SameFiles } from "./liveValidation";
import { type LiveValidationSummary, liveValidationSummary } from "./liveValidationSummary";

/** Public words belong to the author; result, order, evidence and counts belong to the record. */
export function presentationValidation(
  state: LiveValidation | undefined,
  head: string,
  rows: ChangePresentation["validationRows"],
  sameFiles?: SameFiles,
): LiveValidationSummary | undefined {
  const summary = liveValidationSummary(state, head, false, sameFiles);
  if (!summary || !state) {
    if (rows?.length) throw new Error("Public validation rows need a live validation record.");
    return undefined;
  }
  // A no-surface summary has already emptied its rows, so the author's rows are
  // checked against the record's scenarios; such a record takes a row for each
  // of them or none, since the step before its review asked for them (#1620).
  const recorded = state.scenarios.map((scenario) => scenario.id);
  const noSurface = summary.label === LIVE_VALIDATION_WORDS.noSurface;
  if (!rows && (recorded.length === 0 || noSurface)) rows = [];
  const ids = new Set(rows?.map((row) => row.id));
  if (
    !rows ||
    (rows.length !== recorded.length && !(noSurface && rows.length === 0)) ||
    ids.size !== rows.length ||
    (rows.length > 0 && recorded.some((id) => !ids.has(id)))
  )
    throw new Error(
      "Give one public validation row for every recorded scenario, with no missing, repeated or unknown ids.",
    );
  if (
    [LIVE_VALIDATION_WORDS.noSurface, LIVE_VALIDATION_WORDS.awaiting].some(
      (label) => label === summary.label,
    )
  )
    return { ...summary, rows: [] };
  return {
    ...summary,
    rows: summary.rows.map((row) => {
      const publicRow = rows.find((item) => item.id === row.id)!;
      return {
        ...row,
        // Kept files stay with their validation owner, never in the public story.
        evidence: [],
        action: publicRow.scenario,
        reason:
          row.result === "Accepted without live proof"
            ? `Accepted without live proof. ${publicRow.evidence}`
            : publicRow.evidence,
      };
    }),
  };
}
