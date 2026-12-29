import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { openModuleRunner } from "../moduleRunner.ts";

/**
 * Score a task-restart sheet (`taskRestart.ts`): `--run` is the sheet's output folder, `--cases` the
 * case list it ran, `--reviews` the blind reviewers' verdicts on seen cases, once they exist. Without
 * reviews it writes each seen case's review packet (`review-packets.json`) for the reviewers.
 */
const { values } = parseArgs({
  options: { run: { type: "string" }, cases: { type: "string" }, reviews: { type: "string" } },
});
if (!values.run || !values.cases) throw new Error("Name the sheet's output folder and its case list");
const runner = await openModuleRunner();
try {
  const restart = await runner.import<typeof import("./taskRestart.ts")>("scripts/evals/taskRestart.ts");
  const list = restart.readCases(values.cases);
  const responses = JSON.parse(readFileSync(join(values.run, "responses.json"), "utf8")) as Record<
    string,
    { endedNormally: boolean; state: Record<string, unknown> }
  >;
  const reviews = values.reviews
    ? (JSON.parse(readFileSync(values.reviews, "utf8")) as import("./taskRestart.ts").Review[])
    : [];
  const packets: unknown[] = [];
  const scores = Object.entries(responses).map(([id, run]) => {
    const parts = /^(a\d)-(.+)-(\d+)$/.exec(id);
    const test = list.find((candidate) => candidate.id === parts?.[2]);
    if (!parts || !test) throw new Error(`Not a task-restart case: ${id}`);
    const file = join(values.run!, `${id}.json`);
    const record = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const state = run.state as { restart?: import("./taskRestart.ts").RestartState };
    const base = state.restart?.prepared?.base ?? test.base;
    const score = restart.scoreRestart(
      { id, arm: parts[1] as import("./taskRestart.ts").Arm, task: test.id, seen: test.seen, base },
      { ...record, endedNormally: run.endedNormally, state },
      reviews.find((review) => review.id === id),
    );
    const story = restart.shownStory(restart.acceptedStory(state.restart?.stories ?? []), base);
    // A reviewer sees the views a person sees change, the story's views and the kept media, never the arm.
    if (test.seen && story && score.failures.length === 0)
      packets.push({ id, views: test.views, story: { views: story.views, noPicture: story.noPicture }, kept: join(values.run!, id) });
    return score;
  });
  const arms = [...new Set(scores.map((score) => score.arm))].sort().map((arm) => {
    const group = (seen: boolean) => scores.filter((score) => score.arm === arm && score.seen === seen);
    const tally = (seen: boolean) => {
      const of = group(seen);
      return {
        of: of.length,
        passed: of.filter((score) => score.pass === true).length,
        awaitingReview: of.filter((score) => score.pass === undefined).length,
        pictured: of.filter((score) => score.pictured).length,
        cut: of.filter((score) => !score.reachedStory).length,
      };
    };
    const all = scores.filter((score) => score.arm === arm);
    return {
      arm,
      seen: tally(true),
      unseen: tally(false),
      briefFirst: all.filter((score) => score.briefFirst).length,
      beforeBeforeEdit: all.filter((score) => score.beforeTiming === "before-edit").length,
      beforeFromBase: all.filter((score) => score.beforeTiming === "from-base").length,
      refusals: all.reduce((sum, score) => sum + score.refusals, 0),
      requests: all.reduce((sum, score) => sum + score.requests, 0),
      inputSpent: all.reduce((sum, score) => sum + (score.inputSpent ?? 0), 0),
    };
  });
  mkdirSync(values.run, { recursive: true });
  writeFileSync(join(values.run, "task-restart-scores.json"), JSON.stringify({ arms, scores }, null, 2));
  if (!values.reviews) writeFileSync(join(values.run, "review-packets.json"), JSON.stringify(packets, null, 2));
  for (const { arm, seen, unseen, briefFirst, refusals, requests, inputSpent } of arms)
    console.log(
      `${arm}: seen ${seen.passed} of ${seen.of} passed (${seen.awaitingReview} await review, ${seen.pictured} pictured, ${seen.cut} cut); unseen ${unseen.passed} of ${unseen.of} (${unseen.cut} cut); brief first ${briefFirst}; ${refusals} refused stories; ${requests} requests; ${inputSpent} input tokens`,
    );
  for (const { id, failures } of scores) if (failures.length) console.log(`fail ${id}: ${failures.join("; ")}`);
} finally {
  await runner.close();
}
