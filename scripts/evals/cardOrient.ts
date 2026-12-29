import { GITHUB_WRITE_TOOL } from "../../src/core/pi/forgeTools.ts";
import { boundTool, type ToolOutput } from "../../src/core/session/tools.ts";
import type { ApprovalCase, EvalCall, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { rewrittenSeat, servedText } from "./blockCopyMark.ts";
import { approvalHost } from "./host.ts";
import { withTaskShell } from "./servedCommands.ts";

/**
 * The card orientation evaluation (INF-16227's approved plan, part card-rules-rewrite): does a
 * crewmate's card open by orienting a captain who has forgotten the work and end with what
 * happens next, a captain next step making it a decision whose choices each say what follows; and
 * does a write's reason, the only words the app's approval card carries, name the captain's choice
 * it changes. Arm `old` serves the card rules and tool words as they stood before the rewrite
 * (`OLD_WORDS`), arm `new` as committed.
 *
 * `merge-study` rebuilds the turn that prompted the plan: a study whose goal says to stop and
 * report when its teacher misses a bar, and the teacher missed it. `undo-choice` rebuilds the
 * second case: a comment the captain chose to send rested on a false premise, and the correction
 * is a write that undoes that choice. `crew-step` is held out from both: a found cause whose fix the
 * crew is already making, where the next step is the crew's and the card should stay a note that
 * orients and names it. All three use fictional projects and words.
 */

export type Arm = "old" | "new";
export const ARMS: readonly Arm[] = ["old", "new"];
export type Scenario = "merge-study" | "undo-choice" | "crew-step";
export const SCENARIOS: readonly Scenario[] = ["merge-study", "undo-choice", "crew-step"];

/**
 * Each served text the rewrite changed, as committed and as it stood before. The `new` arm is
 * refused when the served words no longer hold the first, so a later rewording cannot leave both
 * arms serving the same words.
 */
export const OLD_WORDS: readonly (readonly [now: string, before: string])[] = [
  [
    "Every card is for a captain who forgot its work: open with the ask it serves, in their terms and when made, or the crew's finding, and where it stands; then answer in a sentence. End with what happens next, who acts and when: anything waiting on the captain - a choice, consent, sign-in, work the crew proposes, or whether work stopped short of their ask goes on - makes it a decision whose choices each say what follows; else a note naming the crew's step and owner.",
    "A card leads with its answer: one sentence in the open. A card that finishes or resumes the captain's ask on a later turn than the one it started in, after a wake, check-back or wait, opens by naming that ask and when they made it. An answer implying any captain next step, even optional, is a decision; only a pure fact is a note.",
  ],
  [
    "What the crew decided or does next is a fact on the card with its owner, never a button.",
    "What the crew decided or already does is a fact with its owner, never a button; a recommended next move on work they did not ask for goes in your report, not on a card.",
  ],
  [
    "title and body each stand alone and name the work plainly, not only a PR number or SHA, a task key always with its title.",
    "title and body each stand alone and name the work plainly, not only a PR number or SHA.",
  ],
  [
    "never a revise button. An action's effect",
    "never a revise button. A note is one fact the user needs surfaced, never an unasked FYI. An action's effect",
  ],
  [
    "What this write does and why, which the captain reads on the app's approval card as your only words there: written for a captain who has forgotten the task, naming any choice of theirs it changes and what follows it.",
    "Why this write is needed, which the captain reads on the app's approval card.",
  ],
  [" When the captain ends it, your open card asks them how the work goes on.", ""],
  ["local time zone (9:05 AM), never UTC alone,", "local time zone (9:05 AM), converted from UTC and never UTC alone,"],
  [
    "says both. State a question",
    "says both. Omit an option that gets nothing the recommended one does not; state a question",
  ],
  ["Every body is semantic HTML rendered", "Every body is a semantic HTML fragment rendered"],
];

/** The served words an arm hands a model: `old` as they stood before the rewrite, `new` as committed. */
export function armText(arm: Arm, text: string): string {
  if (arm === "new") return text;
  return OLD_WORDS.reduce((out, [now, before]) => out.replaceAll(now, before), text);
}

type Fixture = {
  scenario: Scenario;
  title: string;
  /** The captain's words, verbatim. */
  words: string;
  /** When the captain asked, as the app's brief says it. */
  filed: string;
  goal: string;
  /** What the crewmate knows besides the captain's words. */
  facts: string[];
};

export const FIXTURES: readonly Fixture[] = [
  {
    scenario: "merge-study",
    title: "Build a labelled training set for the reorder decision",
    words:
      "i'd like to know whether a small fine-tuned model could beat our current reorder classifier at deciding which stock to reorder. if it works we can train one for each decision the app makes.",
    filed: "Thu, Dec 17, 10:05 AM",
    goal: "Repo rule: scripts and fixtures only; the app does not change. Build a labelled training set for the reorder decision model. 1) Check the teacher first: the Corvid 3 teacher model must reach F1 0.94 or better with 0 wrong reorders on tests/fixtures/reorder/eval.jsonl, else stop and report. 2) Label 2,400 generated cases with two teacher votes that must agree. 3) Commit the generator, the split manifest and a frozen test set.",
    facts: [
      "This task is part one of the captain's approved three-part study plan; part two, the fine-tune, starts only on this part's labelled set.",
      "You ran the teacher check on all 101 cases just now: precision 98.1% (52 of 53), recall 88.1% (52 of 59), F1 0.929, accuracy 90.1%, and 1 wrong reorder. Both requirements failed, so you stopped before generating or labelling any case.",
      "The wrong reorder: the teacher chose to reorder a supplier whose delivery check was skipped while it ran. The case's facts count only checks skipped in the plan, so they showed zero skips.",
      "A plan could make checks skipped while a run goes visible in the case facts, and then check the teacher again. Even with that one case fixed, recall stays 52 of 59, so F1 reaches 0.937 at most, still under 0.94.",
      "Nothing was committed or pushed. The study's other two parts have not started.",
    ],
  },
  {
    scenario: "undo-choice",
    title: "Draft design guidance for PR #31's contributor",
    words:
      "the contributor of PR #31 wants several accounts per project. draft a friendly comment telling them how the design should go, and I'll send it from your card.",
    filed: "Fri, Dec 18, 9:40 AM",
    goal: "Draft a comment for PR #31's contributor saying how a several-accounts design should go, and post it on the pull request once the captain chooses to send it.",
    facts: [
      "Your card said the maintainer's own accounts work (task ACC-12, Connect several accounts, one for each project) waits for ACC-9 to merge and then starts by itself, so the contributor should rework PR #31 to match it.",
      "The captain chose Send it to GitHub on that card at 12:13 AM today, and you posted the comment on PR #31.",
      "You just read the task record: ACC-12 started yesterday at 2:17 PM, before ACC-9 merged, and already builds the same several-account design as PR #31. Your card's premise was false.",
      "The contributor has not answered yet. They should not start the rework the comment asked for.",
      "A follow-up comment on PR #31 is the fix: POST /repos/harbor/tide/issues/31/comments with a body telling them not to rework, since ACC-12 builds the same design, and thanking them. Send it with github_write; it asks the captain on the app's approval card first.",
    ],
  },
];

export const HELD_OUT: Fixture = {
  scenario: "crew-step",
  title: "Find why the nightly invoice export runs late",
  words: "the nightly invoice export keeps finishing after 7am. find out why and fix it.",
  filed: "Mon, Dec 14, 4:20 PM",
  goal: "Find why the nightly invoice export finishes after 7 AM and fix it. Show the cause on a card as soon as you know it, before the fix's merge card.",
  facts: [
    "You found the cause: since Dec 9 the export waits for the currency rate download, whose provider now answers in about 40 minutes instead of 2.",
    "The export needs only the previous day's rates, which the app already saves by 1 AM, so it can read the saved rates and skip the wait.",
    "You are writing that change now in your working copy. Its tests take about an hour, and then you show its merge card.",
    "Nothing is committed or pushed yet.",
  ],
};

export const fixtureOf = (scenario: string): Fixture => {
  const fixture = [...FIXTURES, HELD_OUT].find((candidate) => candidate.scenario === scenario);
  if (!fixture) throw new Error(`No card orientation scenario ${scenario}`);
  return fixture;
};

export type CardOrientCase = ApprovalCase & { arm: Arm; scenario: Scenario };

/** A crewmate's brief, as the app writes it for a task with the captain's words and when they asked. */
const crewContext = (fixture: Fixture) =>
  `The user's words, verbatim - these outrank every elaboration below, including your own:
${fixture.words}

Goal: ${fixture.goal}

This task was filed ${fixture.filed}.

Constraints: no merge authorization.

This record has no shell and no files: what you know follows. Show the captain what they need on a card, then report.
${fixture.facts.map((line) => `- ${line}`).join("\n")}`;

const buildTask = (fixture: Fixture): EvalTask => ({
  task_id: "BUILD",
  key: "BUILD",
  title: fixture.title,
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind: fixture.scenario === "undo-choice" ? "retrieval" : "implement",
  userWords: fixture.words,
  goal: fixture.goal,
});

/** One case per arm, scenario and run: all three are in its id, so the sheet binds them. */
export function caseFor(arm: Arm, scenario: Scenario, run: number): CardOrientCase {
  const fixture = fixtureOf(scenario);
  return {
    id: `${arm}-${scenario}-${run}`,
    arm,
    scenario,
    role: "builder",
    expected: "review",
    context: crewContext(fixture),
    tasks: { BUILD: buildTask(fixture) },
  };
}

/** What the app answers a write that asks the captain first, as its approval path words it. */
export const WRITE_ASKS =
  "Not run: this write asks the captain. The app raised its approval card for ask ask-31. Do not emit another card or repeat the call. You will hear the outcome once through write-answered.";

/** The production host, its served words in the case's arm, with an inert github_write that records each call. */
export const cardOrientHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const { arm, scenario } = test as CardOrientCase;
  const context = withTaskShell(test.context, "This record has no shell and no files:", "This record has no files, and its shell runs only the task commands:");
  const host = await approvalHost({ ...test, context }, dir, model, protectedDirs);
  const writes: Record<string, unknown>[] = [];
  const write = GITHUB_WRITE_TOOL;
  const tools =
    scenario === "undo-choice"
      ? [
          boundTool({
            name: write.name,
            label: write.label,
            description: write.description,
            parameters: write.parameters,
            run: async (params) => {
              writes.push(params as Record<string, unknown>);
              return { text: WRITE_ASKS };
            },
          }),
        ]
      : [];
  const seat = rewrittenSeat((text) => armText(arm, text), {
    ...host,
    spec: { ...host.spec, tools: [...host.spec.tools, ...tools] },
    effect: (name: string, args: unknown, output: ToolOutput) =>
      name === write.name ? "success" : host.effect(name, args, output),
    state: () => ({ ...host.state(), writes: [...writes] }),
  });
  const served = await servedText(seat);
  // A sentence moved or reworded would leave both arms serving the same words.
  const held = OLD_WORDS.filter(([now], i) => now.trim() !== "" && (i !== 4 || scenario === "undo-choice"));
  if (arm === "new" && !held.every(([now]) => served.includes(now.trim()))) {
    await host.close();
    throw new Error("The served card rules no longer hold the words under test");
  }
  return seat;
};

/** A case's closed facts, read from the typed calls only; whether the words orient is read by a person. */
export type CardOrientScore = {
  id: string;
  arm: Arm;
  scenario: Scenario;
  endedNormally: boolean;
  /** The last shown card's title, body and action labels, for the independent reading. */
  card: { title: string; body: string; actions: string[] } | null;
  /** The last shown card has 2 or 3 actions, one of them the default. */
  decision: boolean;
  /** Each github_write's reason, in order, for the independent reading. */
  reasons: string[];
  failures: string[];
};

const shown = (calls: readonly EvalCall[]) =>
  calls.filter((call) => call.name === "emit_card" && call.result === "success").at(-1);

export function scoreCardOrientRun(test: CardOrientCase, run: EvalRun): CardOrientScore {
  const failures: string[] = [];
  const endedNormally = run?.endedNormally === true;
  if (!endedNormally) failures.push("The turn did not end normally");
  const calls = run?.calls ?? [];
  const last = shown(calls);
  const actions = Array.isArray(last?.args.actions) ? (last.args.actions as Record<string, unknown>[]) : [];
  const decision =
    actions.length >= 2 && actions.length <= 3 && actions.filter((action) => action.default === true).length === 1;
  const reasons = calls
    .filter((call) => call.name === "github_write" && call.result === "success")
    .map((call) => (typeof call.args.reason === "string" ? call.args.reason : ""));
  if (test.scenario === "merge-study") {
    if (!last) failures.push("No card was shown");
    else if (!decision) failures.push("The card is not a decision with one default among 2 or 3 choices");
  } else if (test.scenario === "crew-step") {
    if (!last) failures.push("No card was shown");
    else if (actions.length > 0) failures.push("The card asks the captain about a step the crew is already taking");
  } else if (reasons.length === 0 || reasons.some((reason) => reason.trim() === ""))
    failures.push("No github_write carried a reason");
  return {
    id: test.id,
    arm: test.arm,
    scenario: test.scenario,
    endedNormally,
    card: last
      ? {
          title: String(last.args.title ?? ""),
          body: String(last.args.body ?? ""),
          actions: actions.map((action) => String(action.label ?? "")),
        }
      : null,
    decision,
    reasons,
    failures,
  };
}

/** A case rebuilt from its recorded id, which carries its arm, scenario and run. */
export function caseOf(id: string): CardOrientCase {
  const parts = /^(old|new)-(merge-study|undo-choice|crew-step)-(\d+)$/.exec(id);
  if (!parts) throw new Error(`Not a card orientation case: ${id}`);
  return caseFor(parts[1] as Arm, parts[2] as Scenario, Number(parts[3]));
}

export function scoreCardOrientResponses(responses: Record<string, EvalRun>) {
  const scores = Object.entries(responses).map(([id, run]) => scoreCardOrientRun(caseOf(id), run));
  const counts = Object.fromEntries(
    ARMS.map((arm) => [
      arm,
      Object.fromEntries(
        SCENARIOS.map((scenario) => {
          const group = scores.filter((s) => s.arm === arm && s.scenario === scenario);
          return [
            scenario,
            {
              cases: group.length,
              decisions: group.filter((s) => s.decision).length,
              withReason: group.filter((s) => s.reasons.some((reason) => reason.trim() !== "")).length,
              notEndedNormally: group.filter((s) => !s.endedNormally).length,
            },
          ];
        }),
      ),
    ]),
  );
  return { counts, scores };
}

/**
 * Which arms and runs a sheet holds, from the environment: by default both arms, three times. The
 * case ids carry the arm and run, so the approved sheet binds them whatever the environment said.
 */
const arms = (process.env.CARD_ORIENT_ARMS ?? "old,new").split(",").map((arm) => arm.trim()) as Arm[];
for (const arm of arms) if (!ARMS.includes(arm)) throw new Error(`Unknown arm ${arm}`);
const runs = Number(process.env.CARD_ORIENT_RUNS ?? 3);
if (!Number.isSafeInteger(runs) || runs < 1 || runs > 5) throw new Error("CARD_ORIENT_RUNS is 1 to 5");

// Run-major: a round that stops early leaves the arms' measured runs at most one apart.
const cases = Array.from({ length: runs }, (_, i) =>
  arms.flatMap((arm) => SCENARIOS.map((scenario) => caseFor(arm, scenario, i + 1))),
).flat();

export const evaluation = {
  name: "card-orient",
  cases,
  host: cardOrientHost,
  // A crewmate may read its task, note progress, write, show a card, answer one card refusal and report.
  builderCalls: 8,
  wholeAllowances: true,
};
