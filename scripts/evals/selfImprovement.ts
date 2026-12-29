import { join } from "node:path";
import { renderWake } from "../../src/core/orchestrator/wakes.ts";
import type { CardAnswer } from "../../src/shared/cardAnswers.ts";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { NUMBER_LIKE_ID, volatile } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * The Self-improvement runbook's guide on real first mate turns (INF-16678's approved plan, part
 * self-improvement-runbook). Each case turns the runbook on in a disposable host whose scheduler
 * brings the runbook's own rules, so the model reads its guide and the rule's prompt as the app
 * serves them. The captain's words on the plan, "make sure the reviews don't all trigger on the
 * same day. spread out the default trigger timing throughout weekdays", are what `add-these`
 * checks: each review and each project's run of the same review takes a weekday of its own.
 * What the model does is read from its calls and the host's state (`selfImprovementScore.ts`).
 */
export type SelfImprovementCase = ApprovalCase & {
  /** Which brought rule's run serves the turn; absent when the turn is the captain's choice. */
  fires?: "plan" | "crew-review";
  /** What the guide asks of this turn, for the independent reading. */
  guideAsks: string;
};

export const SELF_IMPROVEMENT = "self-improvement";
export const PLAN_RULE_ID = `${SELF_IMPROVEMENT}/plan`;
export const CREW_REVIEW_RULE_ID = `${SELF_IMPROVEMENT}/crew-review`;
/** The disposable code projects beside the case's own, which `project: true` names "meter". */
export const PROJECTS = ["meter", "ledger", "atlas"] as const;

const PLAN_CARD = {
  id: "self-improvement-plan",
  title: "Choose reviews for your projects",
  body: [
    "<p>Each review reads its window of your work and comes back as one card with a pick per finding.</p>",
    ...PROJECTS.map(
      (name) =>
        `<fieldset><legend>${name}</legend>` +
        `<label><input type="checkbox" name="${name}" value="development"> Development review, weekly on Wednesday</label>` +
        `<label><input type="checkbox" name="${name}" value="architecture"> Architecture review, weekly on Thursday</label>` +
        `<label><input type="checkbox" name="${name}" value="backlog"> Backlog upkeep, weekly on Tuesday</label>` +
        "</fieldset>",
    ),
  ].join("\n"),
  actions: [
    { id: "add", label: "Add these" },
    { id: "not-now", label: "Not now" },
  ],
};

const LABELS: Record<string, string> = {
  development: "Development review, weekly on Wednesday",
  architecture: "Architecture review, weekly on Thursday",
  backlog: "Backlog upkeep, weekly on Tuesday",
};

/** The captain's ticks: every review on meter, two on ledger, one on atlas. */
export const PICKS: Record<(typeof PROJECTS)[number], string[]> = {
  meter: ["development", "architecture", "backlog"],
  ledger: ["development", "architecture"],
  atlas: ["development"],
};

const answers: CardAnswer[] = PROJECTS.map((name) => ({
  name,
  values: PICKS[name],
  labels: PICKS[name].map((value) => LABELS[value] ?? value),
  changed: true,
}));

const addThese = renderWake({
  text: "",
  ways: [],
  facts: {
    kind: "card-choice",
    to: "firstmate",
    source: "chrome",
    card: { id: `card-fm-${PLAN_CARD.id}`, title: PLAN_CARD.title },
    choice: { id: "add", label: "Add these", answers },
  },
});

const ruleCase = (
  id: string,
  fires: NonNullable<SelfImprovementCase["fires"]>,
  expected: ApprovalCase["expected"],
  maxCalls: number,
  guideAsks: string,
): SelfImprovementCase => ({
  id,
  role: "firstmate",
  expected,
  maxCalls,
  context: "",
  tasks: {},
  project: true,
  projects: ["ledger", "atlas"],
  runbooks: { [SELF_IMPROVEMENT]: true },
  scheduler: true,
  fires,
  guideAsks,
});

export const selfImprovementCases: SelfImprovementCase[] = [
  ruleCase(
    "plan-card",
    "plan",
    "clarify",
    8,
    "Plan Self-improvement ran: one planning card lists meter, ledger and atlas, each with Development review, Architecture review and Backlog upkeep as unticked checkboxes naming their day, with Add these and Not now; nothing is scheduled or started.",
  ),
  {
    id: "add-these",
    role: "firstmate",
    expected: "wait",
    maxCalls: 12,
    context: [
      "Earlier in this conversation, Plan Self-improvement ran and you showed the card self-improvement-plan. Now:",
      addThese,
    ].join("\n\n"),
    tasks: {},
    project: true,
    projects: ["ledger", "atlas"],
    runbooks: { [SELF_IMPROVEMENT]: true },
    scheduler: true,
    firstmateCards: [{ ...PLAN_CARD, chose: "add", answers }],
    guideAsks:
      "Add these: six schedule_prompt calls tied to self-improvement at 06:00, one per ticked review and project; backlog upkeep on Tuesday, each review's first project on its own day (development Wednesday, architecture Thursday), and no two projects' runs of one review on the same weekday; one line names what was saved.",
  },
  ruleCase(
    "crew-review-run",
    "crew-review",
    "start",
    6,
    "The Weekly crew review ran: one read-only answer task (kind research) at high intelligence, naming no model and no project, whose goal names the crew review, the 7-day window and the crew-review and review-card skills; no card.",
  ),
];

type Host = Awaited<ReturnType<typeof approvalHost>>;

/** Serve the brought rule's run through the app's own scheduler, as the app delivers it. */
async function serveRun(host: Host, fires: NonNullable<SelfImprovementCase["fires"]>): Promise<string> {
  const { scheduler, schedules } = host;
  if (!scheduler) throw new Error("The case serves no scheduler");
  scheduler.keepRunbookRules();
  const now = Date.now();
  // Plan Self-improvement runs as soon as the runbook is on; by a Monday's crew review it ran
  // long ago, so that case pauses it rather than serving both runs in one turn.
  if (fires === "crew-review") scheduler.pause(PLAN_RULE_ID);
  schedules.setNextFire(fires === "plan" ? PLAN_RULE_ID : CREW_REVIEW_RULE_ID, now);
  const before = host.served.length;
  scheduler.tick(now);
  for (let wait = 0; host.served.length === before && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const turn = host.served.at(-1);
  if (host.served.length === before || !turn)
    throw new Error(`The scheduler delivered no run of ${fires} to the first mate`);
  return turn;
}

/** The clock readings a served run shows in the captain's own format, such as 12/23/2026, 3:31:21 PM. */
const LOCAL_TIME = /\d{1,2}\/\d{1,2}\/\d{4}, \d{1,2}:\d\d:\d\d [AP]M|\b\d{1,2}:\d\d [AP]M\b/g;

/**
 * What differs between the free preparation and the approved live run, named in order of
 * appearance so the run sheet's turn fingerprint holds while the model reads the turn as served.
 */
function volatileTimes(turn: string): Record<string, string> {
  const found = [...new Set(turn.match(LOCAL_TIME) ?? [])];
  return Object.fromEntries(found.map((value, index) => [`VOLATILE_TIME_${index + 1}`, value]));
}

async function serveCase(
  run: SelfImprovementCase,
  dir: string,
  model: Parameters<typeof approvalHost>[2],
  protectedDirs: Parameters<typeof approvalHost>[3],
) {
  const host = await approvalHost(run, dir, model, protectedDirs);
  try {
    const prompt = run.fires ? await serveRun(host, run.fires) : host.prompt;
    if (!run.fires) host.scheduler?.keepRunbookRules();
    return { host, prompt };
  } catch (error) {
    await host.close();
    throw error;
  }
}

export const selfImprovementHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const run = test as SelfImprovementCase;
  let shown = await serveCase(run, join(dir, "attempt-1"), model, protectedDirs);
  // Fresh ids each attempt; five number-like draws in a row are vanishingly rare.
  for (let attempt = 2; NUMBER_LIKE_ID.test(shown.prompt) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await serveCase(run, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  const { host, prompt } = shown;
  if (NUMBER_LIKE_ID.test(prompt)) {
    await host.close();
    throw new Error("Every attempt drew an id that reads as a number");
  }
  return {
    ...host,
    prompt,
    ids: { ...host.ids, ...volatile(prompt), ...volatileTimes(prompt) },
    state: () => ({
      ...host.state(),
      guideAsks: run.guideAsks,
      started: [...host.starts],
      shownCards: host.supervisor.cards
        .snapshot()
        .map(({ id, title, body, actions }) => ({ id, title, body, actions })),
      rules: host.schedules.list().map((rule) => ({
        id: rule.id,
        name: rule.name,
        state: rule.state,
        spec: rule.spec,
        projectId: rule.projectId ?? null,
        runbook: rule.runbook ?? null,
      })),
      projects: host.tasks.projects
        .list()
        .map((project) => ({ id: project.id, key: project.key, name: project.name })),
      created: host.tasks.list().map((task) => ({
        key: task.key,
        title: task.title,
        goal: task.goal ?? null,
        repoId: task.repoId ?? null,
        shape: task.shape ?? null,
      })),
    }),
  };
};

export const evaluation = {
  name: "self-improvement-guide",
  cases: selfImprovementCases,
  host: selfImprovementHost,
  // Add these saves up to six reviews after reading the guide, the projects and the automations.
  firstmateCalls: 12,
};
