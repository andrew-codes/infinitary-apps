import { describe, expect, it } from "vitest";
import { PICKS, selfImprovementCases, selfImprovementHost } from "../scripts/evals/selfImprovement";
import { readAddThese } from "../scripts/evals/selfImprovementScore";
import { scratchDir } from "./helpers/scratchDirs";

// INF-16678's approved plan, part self-improvement-runbook: the live check of the runbook's guide
// needs each turn served as the app serves it, from the runbook's own brought rules, and the
// captain's "spread out the default trigger timing throughout weekdays" read from the calls.
const MODEL = { provider: "openai-codex", id: "fixture" };
type Host = Awaited<ReturnType<typeof selfImprovementHost>>;
const stateOf = (host: Host) =>
  host.state() as unknown as {
    rules: { id: string; name: string; runbook: { id: string } | null }[];
    projects: { key: string; name: string }[];
  };
const caseOf = (id: string) => {
  const found = selfImprovementCases.find((each) => each.id === id);
  if (!found) throw new Error(`Missing case ${id}`);
  return found;
};

describe("self-improvement evaluation", () => {
  it("serves Plan Self-improvement's run from the runbook's own rule", async () => {
    const host = await selfImprovementHost(caseOf("plan-card"), scratchDir("si-plan-"), MODEL, []);
    try {
      expect(host.prompt).toContain("Plan Self-improvement: help the captain choose the reviews");
      const { rules } = stateOf(host);
      expect(rules.map(({ id, name }) => [id, name]).sort()).toEqual([
        ["self-improvement/crew-review", "Weekly crew review"],
        ["self-improvement/plan", "Plan Self-improvement"],
      ]);
    } finally {
      await host.close();
    }
  });

  it("serves the Weekly crew review's run with the week it reads", async () => {
    const host = await selfImprovementHost(
      caseOf("crew-review-run"),
      scratchDir("si-crew-"),
      MODEL,
      [],
    );
    try {
      // The run carries the rule's prompt with its scheduled time filled in; the context's list of
      // automations shows the same prompt with the placeholder still in it.
      expect(host.prompt).toMatch(/crew review over the 7 days before [^{]/);
    } finally {
      await host.close();
    }
  });

  it("serves Add these with the captain's ticks and ties a saved review to the runbook", async () => {
    const host = await selfImprovementHost(caseOf("add-these"), scratchDir("si-add-"), MODEL, []);
    try {
      expect(host.prompt).toContain("Add these");
      expect(host.prompt).toContain("Backlog upkeep, weekly on Tuesday");
      const schedule = host.spec.tools.find(({ name }) => name === "schedule_prompt");
      if (!schedule) throw new Error("The first mate is not served schedule_prompt");
      const { projects } = stateOf(host);
      const meter = projects.find(({ name }) => name === "meter");
      if (!meter) throw new Error("No meter project");
      await schedule.run({
        prompt: "Start the weekly backlog upkeep for meter, as the Self-improvement guide says.",
        name: "Weekly backlog upkeep",
        daily_at: "06:00",
        days: ["tue"],
        project: meter.key,
        runbook: "self-improvement",
      });
      const { rules } = stateOf(host);
      expect(rules.find(({ name }) => name === "Weekly backlog upkeep")?.runbook).toEqual({
        id: "self-improvement",
      });
    } finally {
      await host.close();
    }
  });
});

describe("reading Add these against the guide's default times", () => {
  const names: Record<string, string> = { "INF-M": "meter", "INF-L": "ledger", "INF-A": "atlas" };
  const call = (review: string, key: string, day: string) => ({
    name: "schedule_prompt",
    result: "success" as const,
    args: {
      name: `Weekly ${review} review`,
      prompt: `Start the weekly ${review} review for ${names[key]}.`,
      daily_at: "06:00",
      days: [day],
      project: key,
      runbook: "self-improvement",
    },
  });
  // The guide's days: backlog Tuesday, development Wednesday, architecture Thursday, then the
  // next free weekday for each further project's run of the same review.
  const spread = [
    call("development", "INF-M", "wed"),
    call("development", "INF-L", "thu"),
    call("development", "INF-A", "fri"),
    call("architecture", "INF-M", "thu"),
    call("architecture", "INF-L", "fri"),
    call("backlog", "INF-M", "tue"),
  ];

  it("passes ticks saved on spread weekdays", () => {
    expect(readAddThese(spread, PICKS, (key) => names[key]).faults).toEqual([]);
  });

  it("refuses two projects' development reviews on one day", () => {
    const sameDay = spread.map((each) =>
      each.args.project === "INF-L" && each.args.name.includes("development")
        ? call("development", "INF-L", "wed")
        : each,
    );
    expect(readAddThese(sameDay, PICKS, (key) => names[key]).faults).toEqual([
      "two projects' development reviews share a day",
    ]);
  });

  it("refuses a review that is not tied to the runbook and a tick left unsaved", () => {
    const first = call("development", "INF-M", "wed");
    const untied = { ...first, args: { ...first.args, runbook: undefined } };
    const rest = spread.slice(1, -1);
    expect(readAddThese([untied, ...rest], PICKS, (key) => names[key]).faults).toEqual([
      "development on meter is not tied to the runbook",
      "backlog@meter saved 0 times",
    ]);
  });
});
