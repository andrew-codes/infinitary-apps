/**
 * What GitHub's side recommends for an idea that waits for the maintainer's pick, with no model
 * (docs/outside-intake.md, "Which ideas to start, welcome or reject"): the drafter gives its chance,
 * scores, reason and replies, and this checks that the page's table leads from those numbers to that
 * recommendation and that each choice's reply is one its method allows. It decides nothing: a
 * problem it finds goes to the round with the draft.
 */

import { ACCEPTED, PR_WELCOME } from "../../intake-labels.mjs";
import { checkDraft } from "../draft-check.mjs";

const DECLINED = "declined";
/** The replies a pick can send: `accepted` under start and later, `declined` under skip, `pr-welcome` under welcome. */
const CHOICES = [ACCEPTED, DECLINED, PR_WELCOME];
/** A chance of this much or more reads an idea as misaligned. */
const MISALIGNED_FROM = 40;

const within = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

/** The two readings and the recommendation the page's table gives those numbers, or null when one is missing. */
export function readingsOf({ misaligned, core, happened } = {}) {
  if (!within(misaligned, 100) || !within(core, 3) || !within(happened, 3)) return null;
  const aligned = misaligned < MISALIGNED_FROM;
  const high = core === 3 || core + happened >= 4;
  return {
    vision: aligned ? "aligned" : "misaligned",
    priority: high ? "high" : "normal",
    recommendation: !aligned ? "consider rejecting" : high ? "start" : "welcome",
  };
}

/**
 * The recommendation and replies for a drafted issue, or null when it is no idea that waits for a
 * pick: a bug, a question, or an idea its reply settles, such as a duplicate. `check` holds the
 * facts every reply is checked with, as the gate checks the draft itself.
 */
export function ideaOf({ draft, reading, check }) {
  if (reading !== "idea" || !CHOICES.includes(draft.disposition)) return null;
  const said = draft.idea ?? {};
  const replies = Object.fromEntries(CHOICES.map((name) => [name, name === draft.disposition ? draft.body : (said.replies?.[name] ?? null)]));
  const readings = readingsOf(said);
  const problems = [];
  if (!readings) problems.push("the drafter gave no whole chance and scores, so no recommendation follows");
  else if (said.recommendation !== readings.recommendation) problems.push(`the drafter recommends ${said.recommendation ?? "nothing"}, and its numbers give ${readings.recommendation}`);
  if (typeof said.reason !== "string" || !said.reason.trim()) problems.push("the recommendation has no reason");
  if (readings?.vision === "misaligned" && replies[PR_WELCOME]) problems.push(`${PR_WELCOME} is no choice for an idea to consider rejecting`);
  for (const name of CHOICES) {
    if (!replies[name]) {
      if (name !== PR_WELCOME || readings?.vision === "aligned") problems.push(`no ${name} reply was drafted`);
      continue;
    }
    const found = checkDraft({ ...check, draft: replies[name], itemKind: "issue", noMark: false, bug: false });
    if (found.disposition !== name) problems.push(`the ${name} reply carries ${found.disposition ?? "no"} mark`);
    for (const problem of found.problems) problems.push(`${name} reply, draft-check ${problem.check}: ${problem.message}`);
  }
  return { misaligned: said.misaligned ?? null, core: said.core ?? null, happened: said.happened ?? null, ...readings, reason: said.reason ?? null, replies, problems };
}
