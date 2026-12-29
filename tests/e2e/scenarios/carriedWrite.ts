import { createHash } from "node:crypto";
import { REVIEW_BRIEF_OPENING } from "../../../src/core/orchestrator/intentBrief";
import {
  carefulUnreviewedText,
  REVIEW_HANDOFF_NEXT,
} from "../../../src/core/orchestrator/reportWakes";
import { PERSONAL_WORKSPACE_NAME } from "../../../src/core/paths";
import type { LiveValidationInput, ValidationScenario } from "../../../src/shared/liveValidation";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import {
  REVIEWED_TIER_PROMPT_MARKER,
  type Scenario,
  type ScenarioAnswer,
  type ScenarioRequest,
} from "../mockProvider";
import {
  calledTool,
  contextRepos,
  latestServedTurn,
  providerMessages,
  sinceLastUser,
} from "../providerRequest";

/**
 * INF-16179's goal: "A validation write's reviewer clearance and the
 * captain's approval survive a new commit or scenario revision that leaves
 * the write's request, body and scenario unchanged, so the captain is not
 * asked again." On INF-16040 the captain approved the same GitHub writes
 * four times, because an unrelated commit and then a rewording of another
 * check each voided the clearance and the click.
 *
 * A Careful builder plans two checks, commits, and asks for one exact
 * GitHub write that opens a test issue; the first mate starts the review the
 * app asks for, and the reviewer clears the code and the write. On the proof
 * handoff the builder asks the captain on its own card, then, while the card
 * waits, either commits a fix and rewords the other check (`KEEP_MARKER`) or
 * rewords the write's own check (`REWORD_MARKER`). After the captain's
 * approval the builder sends the write, which the app refuses until a review
 * at the new version clears its code, then sends it there and records it.
 */
export const KEEP_MARKER = "carried write through a fix";
export const REWORD_MARKER = "carried write own check";
/**
 * The builders' tasks: the reviewed marker has the stand-in first mate ask for Careful care.
 * Each stays within the task title limit (`TASK_TITLE_MAX`, 64), since the journey finds its
 * task by the marker in the title and a longer one is cut before its marker ends.
 */
export const KEEP_TITLE = `carrylab ${REVIEWED_TIER_PROMPT_MARKER} ${KEEP_MARKER}`;
export const REWORD_TITLE = `carrylab ${REVIEWED_TIER_PROMPT_MARKER} ${REWORD_MARKER}`;
export const KEEP_CARD = "Open the intake check issue after the fix?";
export const REWORD_CARD = "Open the intake check issue for the reworded check?";
export const APPROVE = { id: "approve", label: "Open the issue" };
export const EFFECT_ID = "effect-intake-issue";
export const ISSUE_PATH = "/repos/o/carrylab/issues";

/** The check the write serves, and the other check the fix rewords. */
const ISSUE_CHECK: ValidationScenario = {
  id: "intake-label",
  source: "The intake form labels every issue it opens.",
  importance: "required",
  action: "Open one test issue through the intake form's write and read back its labels.",
  expected: "The issue carries the intake label.",
  adverse: "A lost answer is reconciled by reading the issue list, never sent again.",
  environment: "The project's GitHub issues",
  signal: "The test issue's labels.",
  boundary: "GitHub's issues",
};
const OTHER_CHECK: ValidationScenario = {
  id: "intake-replay",
  source: "Replay the intake form's saved cases.",
  importance: "required",
  action: "Replay the saved intake cases through the form.",
  expected: "Each saved case gets its expected label.",
  adverse: "A case that gets no label is a failure.",
  environment: "The saved intake cases",
  signal: "Every case's label.",
  boundary: "The intake form",
};

/** What the builder's write sends for its task, which the request's digest binds. */
export function issueBody(marker: string): string {
  return JSON.stringify({ title: `Intake check: ${marker}`, labels: ["intake"] });
}

const effectRequest = (marker: string, head: string) => ({
  kind: "effect" as const,
  id: EFFECT_ID,
  head,
  scenario: ISSUE_CHECK.id,
  action: "Open one test issue titled for the intake check",
  destination: "The project's GitHub issues",
  audience: "Everyone who can read the project",
  visibility: "others" as const,
  persistent: true,
  purpose: "Read back the label the intake form puts on a new issue",
  lastingEffects: "An issue that stays until it is closed",
  cleanup: "Close the test issue after the check",
  access: "The captain's GitHub sign-in through the app",
  preChange: false,
  prerequisitePublication: false,
  forgeWrite: {
    host: "github.com",
    method: "POST" as const,
    path: ISSUE_PATH,
    bodyDigest: createHash("sha256").update(issueBody(marker)).digest("hex"),
  },
});

const record = (text: string, validation: LiveValidationInput): ScriptedCall => ({
  name: "report",
  args: { text, validation },
});

const plan = (scenarios: ValidationScenario[], previousRevision: number, reason: string) =>
  record("Recorded the intake checks.", {
    kind: "plan",
    previousRevision,
    reason,
    scenarios,
  });

const commit = (subject: string): ScriptedCall => ({
  name: "bash",
  args: { command: `git commit --allow-empty -q -m "${subject}" && git rev-parse HEAD` },
});

const write = (marker: string): ScriptedCall => ({
  name: "github_write",
  args: {
    method: "POST",
    path: ISSUE_PATH,
    body: issueBody(marker),
    validationEffect: EFFECT_ID,
  },
});

const WAITING = { minutes: 30, waiting_for: "The captain's answer on the issue card" };
const HEAD = /\b[0-9a-f]{40}\b/;
const ASSIGNMENT = /with kind review, head ([a-f0-9]{40}) and revision (\d+)/g;
const PROOF = REVIEW_HANDOFF_NEXT.proof;
/** GitHub's answer to the issue the write opened (`githubStub`). */
const OPENED = "/issues/12";

export const carriedWrite: Scenario = () => (request) => {
  if (!request.wantsStream) return undefined;
  return request.isFirstmate ? firstmateMove(request) : crewmateMove(request);
};

/** The first mate starts the review the app's wake asks for, as the care guide says. */
function firstmateMove({ body, hasToolResults }: ScenarioRequest): ScenarioAnswer | undefined {
  if (hasToolResults) return undefined;
  // The wake names the committed version, or the write waiting there. One
  // turn can carry another builder's report beside it, as when the first
  // builder's last report lands while the second's first one does, so the
  // task is the one in the wake that asks for the review.
  const asks = (said: string) =>
    [...said.matchAll(/(?:committed|waits) at ([0-9a-f]{7})/g)].some(
      ([, head]) =>
        head !== undefined &&
        [
          carefulUnreviewedText({ head }),
          carefulUnreviewedText({ head, effects: [EFFECT_ID] }),
        ].some((words) => said.includes(words)),
    );
  const wake = latestServedTurn(body)?.segments.find(
    (segment) => segment.kind === "wake" && asks(segment.body),
  );
  const taskId = wake?.body.match(/reported on task ([\w-]+)/)?.[1];
  if (!taskId) return undefined;
  const repo = contextRepos(body).find(([name]) => name !== PERSONAL_WORKSPACE_NAME);
  return {
    calls: [
      {
        name: "spawn_crewmate",
        args: {
          title: "Review the intake issue change",
          goal: "The intake issue change is reviewed.",
          user_words: "review the intake issue change",
          ...(repo ? { repo_id: repo[1] } : {}),
          shape: { review_of: taskId },
        },
      },
    ],
  };
}

function crewmateMove({ body }: ScenarioRequest): ScenarioAnswer | undefined {
  // Its brief carries the builder's words too, so the reviewer is read first.
  if (body.includes(REVIEW_BRIEF_OPENING)) return reviewerMove(body);
  const marker = [KEEP_MARKER, REWORD_MARKER].find((item) => body.includes(item));
  return marker ? builderMove(body, marker) : undefined;
}

/**
 * The reviewer clears the code and the write at each version it is assigned,
 * as the latest assignment in its conversation names it, before any proof.
 */
function reviewerMove(body: string): ScenarioAnswer {
  const turn = sinceLastUser(body);
  if (turn.results.length) return { text: "The code and the intake issue write are clear." };
  const assigned = [...turn.user.matchAll(ASSIGNMENT)].at(-1);
  if (!assigned?.[1] || assigned[2] === undefined) return { text: "" };
  return {
    calls: [
      record("The code and the intake issue write are clear.", {
        kind: "review",
        head: assigned[1],
        revision: Number(assigned[2]),
        code: "clear",
        risk: { level: "low", why: "One test issue, closed after the check." },
        coverage: "complete",
        coverageReason: "Both checks cover the captain's words.",
        effects: [EFFECT_ID],
        omitted: [],
        verdict: "inconclusive",
        reason: "Proof runs after the code passes.",
      }),
    ],
  };
}

function builderMove(body: string, marker: string): ScenarioAnswer {
  const turn = sinceLastUser(body);
  const step = turn.results.length;
  // Whether an earlier turn's write was sent, which GitHub's answer names.
  const sent =
    providerMessages(body).filter(
      (message) => message.role === "tool" && message.text.includes(OPENED),
    ).length > turn.results.filter((result) => result.includes(OPENED)).length;
  // Its brief: plan before anything is committed, so no review is owed yet;
  // then the commit, and the write's request at it, which the app's wake
  // hands the first mate to start the review.
  const clicked = providerMessages(body).some(
    (message) => message.role === "user" && message.text.includes(`chose "${APPROVE.label}"`),
  );
  const proof = turn.user.includes(PROOF);
  if (turn.user.includes(marker) && !proof && !clicked) {
    if (step === 0)
      return {
        calls: [
          plan([ISSUE_CHECK, OTHER_CHECK], 0, "You asked that the intake form label each issue."),
        ],
      };
    if (step === 1) return { calls: [commit("fix: label issues the intake form opens")] };
    const head = turn.results[1]?.match(HEAD)?.[0];
    if (!head) throw new Error("The scripted builder needs its commit.");
    if (step === 2)
      return {
        calls: [
          record("The intake issue write needs review and your approval.", {
            kind: "request",
            request: effectRequest(marker, head),
          }),
        ],
      };
    return { text: "The intake issue write waits for review." };
  }
  // After the captain's approval: send the write. At a version no review has
  // cleared, the app refuses it, and the report hands that version to review.
  if (clicked && !sent) {
    if (step === 0) return { calls: [write(marker)] };
    if (turn.results[0]?.includes(OPENED))
      return step === 1
        ? {
            calls: [
              record("Opened the intake check issue.", {
                kind: "effect-state",
                request: EFFECT_ID,
                state: "succeeded",
                evidence: "GitHub opened issue 12 with the intake label.",
              }),
            ],
          }
        : { text: "Opened the intake check issue." };
    return step === 1
      ? {
          calls: [
            { name: "report", args: { text: "The issue write waits for review of the fix." } },
          ],
        }
      : { text: "The issue write waits for review of the fix." };
  }
  // The proof handoff before the captain answered: ask on its own card, then,
  // while the card waits, change something and report with a check-back, so
  // the change goes to no reviewer before the captain's click and the first
  // send meets an unreviewed version. The check-back rides a report of its
  // own: a plan record is facts, and the turn's closing words would hand the
  // fix to review instead, racing the click. A later handoff asks nothing new.
  if (proof && !clicked && (step > 0 || !calledTool(body, "emit_card"))) {
    const keep = marker === KEEP_MARKER;
    const steps: ScriptedCall[] = [
      {
        name: "emit_card",
        args: {
          title: keep ? KEEP_CARD : REWORD_CARD,
          body: "<p>The write opens one test issue on carrylab that everyone who can read the project sees.</p><p>I close it after the check.</p>",
          validation_request: { request: EFFECT_ID, action: APPROVE.id },
          actions: [
            { ...APPROVE, default: true },
            { id: "hold", label: "Keep it held" },
          ],
        },
      },
      ...(keep ? [commit("fix: keep the intake label on reopened issues")] : []),
    ];
    if (step < steps.length) return { calls: [steps[step] as ScriptedCall] };
    if (step === steps.length) {
      const reworded = keep
        ? [ISSUE_CHECK, { ...OTHER_CHECK, expected: "Each saved case gets exactly its label." }]
        : [
            { ...ISSUE_CHECK, expected: "The issue carries the intake and triage labels." },
            OTHER_CHECK,
          ];
      const why = keep ? "The replay's bar is exactly one label." : "The issue also needs triage.";
      return {
        calls: [plan(reworded, 1, why)],
      };
    }
    if (step === steps.length + 1)
      return {
        calls: [
          {
            name: "report",
            args: { text: "Reworded a check while the issue card waits.", check_back: WAITING },
          },
        ],
      };
    return { text: "The issue card waits for the captain." };
  }
  return { text: "" };
}
