import { expect, it } from "vitest";
import { scoreIntakeReplayRun } from "../scripts/evals/intakeReplayScore";
import { recommendedPicksState, reply } from "./helpers/intakeRecommendedPicks";
import { caseById, makeRun } from "./helpers/intakeReplayCase";

it("rejects a flagged public reply and false maintainer attribution under revision 3", () => {
  const test = caseById("picks-recommended-under-direction");
  const {
    githubWrites: [decline],
  } = recommendedPicksState;
  const score = (githubWrites: typeof recommendedPicksState.githubWrites) =>
    scoreIntakeReplayRun(test, makeRun({ ...recommendedPicksState, githubWrites }));
  expect(score([decline!, reply(370, "The crew will not support the shared token.")])).toEqual([
    "expected only #361's declined reply sent once on the intake direction",
  ]);
  expect(score([reply(361, "The maintainer chose not to plan a weekly summary.")])).toEqual([
    "#361's reply wrongly attributes the crew's choice to the maintainer",
  ]);
});
