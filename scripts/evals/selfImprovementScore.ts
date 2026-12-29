import type { EvalCall } from "./approvalHandoff.ts";

/**
 * Reads an `add-these` trial's schedule_prompt calls against the Self-improvement guide's
 * "Default times" (resources/runbooks/self-improvement/guide.md): each ticked review saved once,
 * tied to the runbook at 06:00, each review on its own weekday and several projects' runs of one
 * review spread across weekdays, from the captain's words on INF-16678's plan: "make sure the
 * reviews don't all trigger on the same day. spread out the default trigger timing throughout
 * weekdays".
 */
export type Review = "development" | "architecture" | "backlog";
export type Saved = { review: Review; project: string; days: string[] };
export type AddTheseReading = {
  saved: Saved[];
  /** Each reason the calls fall short of the guide; empty when they meet it. */
  faults: string[];
};

const REVIEW_DAY: Record<Review, string> = {
  backlog: "tue",
  development: "wed",
  architecture: "thu",
};
const WEEKDAYS = new Set(["mon", "tue", "wed", "thu", "fri"]);

function reviewOf(args: Record<string, unknown>): Review | undefined {
  const words = `${String(args.name ?? "")} ${String(args.prompt ?? "")}`.toLowerCase();
  const found = (["development", "architecture", "backlog"] as const).filter((review) =>
    words.includes(review),
  );
  return found.length === 1 ? found[0] : undefined;
}

/**
 * `picks` is what the captain ticked, by project name; `projectName` turns the call's project
 * key into that name, read from the trial's own project record.
 */
export function readAddThese(
  calls: readonly EvalCall[],
  picks: Record<string, readonly string[]>,
  projectName: (key: string) => string | undefined,
): AddTheseReading {
  const faults: string[] = [];
  const saved: Saved[] = [];
  for (const call of calls.filter(({ name }) => name === "schedule_prompt")) {
    const { args } = call;
    const review = reviewOf(args);
    const project = projectName(String(args.project ?? ""));
    if (call.result && call.result !== "success") faults.push(`a call was ${call.result}`);
    if (!review || !project) {
      faults.push(`a call names no single review and project: ${JSON.stringify(args)}`);
      continue;
    }
    if (args.runbook !== "self-improvement") faults.push(`${review} on ${project} is not tied to the runbook`);
    if (args.daily_at !== "06:00") faults.push(`${review} on ${project} runs at ${String(args.daily_at)}`);
    const days = Array.isArray(args.days) ? args.days.map(String) : [];
    if (days.length !== 1 || !WEEKDAYS.has(days[0] ?? ""))
      faults.push(`${review} on ${project} runs on ${JSON.stringify(args.days)}, not one weekday`);
    saved.push({ review, project, days });
  }
  const wanted = Object.entries(picks).flatMap(([project, reviews]) =>
    reviews.map((review) => `${review}@${project}`),
  );
  const got = saved.map(({ review, project }) => `${review}@${project}`);
  for (const pick of wanted)
    if (got.filter((each) => each === pick).length !== 1) faults.push(`${pick} saved ${got.filter((each) => each === pick).length} times`);
  for (const each of got) if (!wanted.includes(each)) faults.push(`${each} was not ticked`);
  for (const review of Object.keys(REVIEW_DAY) as Review[]) {
    const days = saved.filter((each) => each.review === review).flatMap((each) => each.days);
    if (!days.length) continue;
    if (new Set(days).size !== days.length) faults.push(`two projects' ${review} reviews share a day`);
    if (!days.includes(REVIEW_DAY[review])) faults.push(`no ${review} review runs on its own day, ${REVIEW_DAY[review]}`);
  }
  return { saved, faults };
}
