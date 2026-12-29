import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isBridgedAppTool } from "../src/core/axi/appToolRegistry";
import { DISTINCTIVE_BRIDGED_APP_TOOLS } from "../src/core/axi/appToolWords";
import { BROWSER_RULES, browserCommands } from "../src/core/axi/browserCommands";
import { claudeCrewmateTools } from "../src/core/claude/claudeTaskTools";
import { MERGE_WRITE_REFUSAL } from "../src/core/forge/apiWriteGuard";
import { renderBriefKnowledge } from "../src/core/knowledge/context";
import { CREWMATE_ANSWER_ASK } from "../src/core/orchestrator/answerDelivery";
import { captainWordsCards } from "../src/core/orchestrator/captainOverrides";
import {
  THREAD_APP_CARD_PREAMBLE,
  THREAD_STEER_PREAMBLE,
} from "../src/core/orchestrator/captainWakes";
import { STANDING_WITHOUT_WRITE } from "../src/core/orchestrator/cardYeses";
import { REBUILD_WORDS } from "../src/core/orchestrator/changeRebuild";
import { foldRecoveryText } from "../src/core/orchestrator/crewFolds";
import { waitingReplyNote } from "../src/core/orchestrator/crewmateCardChecks";
import {
  notYourProgramRefusal,
  programStartedAnswer,
} from "../src/core/orchestrator/crewmatePrograms";
import { crewmateRestartText } from "../src/core/orchestrator/crewSession";
import { BATCH_SENT_BACK_WORDS } from "../src/core/orchestrator/deliveryWakes";
import { idleNoteNudgeText, idleThreadNudgeText } from "../src/core/orchestrator/idleWakes";
import {
  renderAnswerBasisSection,
  renderAnswerShapeSection,
  renderBasisSection,
  renderFollowupBrief,
  renderIntentBrief,
  renderProgramPartSection,
  renderResultShapeSection,
  renderReviewBrief,
  renderReviewedPlanSection,
  renderRigorSection,
} from "../src/core/orchestrator/intentBrief";
import { notStandingWords } from "../src/core/orchestrator/keptWriteYes";
import {
  COVERED_BATCH_STEP,
  COVERED_OUTSIDE_LEFT_OUT_STEP,
} from "../src/core/orchestrator/mergeAuthorization";
import { mergeCardAnswer } from "../src/core/orchestrator/mergeCardSteps";
import { renderPlanCritiqueBrief } from "../src/core/orchestrator/planCritiqueWords";
import { unknownWaitRefusal, wholeAsksReceipt } from "../src/core/orchestrator/reportIntake";
import { REVIEW_CARD_RULES } from "../src/core/orchestrator/reportWakes";
import { foldStandingWords, restartStandingWords } from "../src/core/orchestrator/restartStanding";
import { renderSideEffectSection } from "../src/core/orchestrator/sideEffectBrief";
import { GUIDANCE_MARK_WORDS, renderWake, type WakeFacts } from "../src/core/orchestrator/wakes";
import { seedWorkspaceSkills } from "../src/core/personal/workspaceSkills";
import { CREWMATE_TOOLS } from "../src/core/pi/crewmateTaskTools";
import { createCrewmateTools } from "../src/core/pi/crewmateTools";
import { renderCaptureText, renderPlaceText } from "../src/core/pi/panelTools";
import {
  buildCrewmateSystemPrompt,
  type CrewmateBackend,
  type CrewmateComputers,
  type CrewmateProcedureFacts,
} from "../src/core/pi/piResources";
import { RIGOR_SAFETY } from "../src/core/prompts/validationResources";
import { BUILTIN_RUNBOOK_ORDER, Runbooks } from "../src/core/runbooks/runbooks";
import { CHANGE_RECOVERY, changeRecoveryCheck } from "../src/core/session/workRecovery";
import { deliveredAsk } from "../src/core/tasks/reportEntry";
import { seedTask } from "../src/core/tasks/seedTask";
import type { AlreadyAllowed } from "../src/shared/captainAllowances";
import type { WorkInvokeChannel } from "../src/shared/ipc";
import { emptyValidation } from "../src/shared/liveValidation";
import { setup as cardServiceSetup } from "./helpers/cardServiceHarness";
import { crewmateToolDelegate } from "./helpers/crewmateToolDelegate";

/**
 * INF-9584 part 3 (`served-words`): every served mention of a bridged crewmate
 * app tool goes through one words helper (`src/core/axi/appToolWords.ts`).
 *
 * No bare bridged snake_case tool name may appear in any crewmate served
 * surface (prompts, tool descriptions/parameters, runbooks, skills, briefs,
 * wakes, or refusals): a crewmate reaches every one only as a command.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RUNBOOKS_DIR = join(ROOT, "resources", "runbooks");

const BARE_TOOL_RE = new RegExp(`\\b(${DISTINCTIVE_BRIDGED_APP_TOOLS.join("|")})\\b`, "g");
const PLAIN_TOOL_MENTION_RE =
  /`(report|tasks|reply|knowledge)`|\bthe (report|tasks|reply|knowledge) (?:tool|query)\b|(?<!-axi )\b([Rr]eport)(?:'s\s+(?:waits_on|validation|responses|check_back|waiting_on_captain|needs_firstmate|finished)|\.(?:validation|responses|waits_on|check_back|waiting_on_captain|needs_firstmate)|\s+(?:to the first mate\s+)?(?:with\s+)?(?:finished(?!\s+work\b)|waiting_on_captain|needs_firstmate|check_back|waits_on))|(?<!-axi )\bwith (tasks|reply)\b/g;

const RUNTIMES: (CrewmateBackend | undefined)[] = [undefined, "pi", "claude", "antigravity"];
const KINDS: (CrewmateProcedureFacts | undefined)[] = [
  undefined,
  { delivery: "direct-pr", rigor: "standard" },
  { delivery: "direct-pr", rigor: "reviewed" },
  { delivery: "direct-pr", rigor: "quick" },
  { delivery: "queue-pr", rigor: "reviewed" },
  { delivery: "local-only", rigor: "standard" },
  { delivery: "local-only", rigor: "reviewed" },
  { delivery: "local-only", rigor: "quick" },
  { delivery: "none", rigor: "none" },
];

const COMPUTERS: CrewmateComputers = {
  here: "Work Mac",
  workers: [{ name: "Work Mac", ssh: true }],
  files: true,
};

const CREWMATE_WAKES: WakeFacts[] = [
  {
    kind: "program-bound",
    to: "crewmate",
    key: "INF-99",
    task: { id: "t1", title: "Audit files" },
    calls: 10,
    bound: 10,
  },
  {
    kind: "batch-sent-back",
    head: "0123456789abcdef0123456789abcdef01234567",
    reason: "breaks test",
    notRun: ["linux"],
    earlier: [],
  },
  {
    kind: "checks-settled",
    change: "PR #12",
    head: "0123456789abcdef",
    outcome: "observed",
    checks: [{ name: "unit", state: "fail" }],
  },
  {
    kind: "run-watch",
    name: "CI",
    runId: 42,
    outcome: "failed",
    state: "failed",
    jobs: [{ id: 1, name: "unit", failedAt: null }],
  },
  {
    kind: "pull-comments",
    change: "PR #12",
    comments: [{ id: 1, kind: "comment", author: "alice", relation: "can-write" }],
  },
  {
    kind: "response-request",
    requestId: "req-1",
    guidance: "Answer the first mate's question.",
  },
  {
    kind: "idle-nudge",
    thread: false,
    answer: true,
  },
  {
    kind: "dependency-closed",
    dependency: { key: "INF-7", title: "Audit files", program: true },
    closed: "done",
    wait: "blocks",
  },
  {
    kind: "dependency-closed",
    dependency: { key: "INF-7", title: "Audit files", program: true },
    closed: "dropped",
    wait: "blocks",
  },
  {
    kind: "base-closed-unmerged",
    base: { key: "INF-8", title: "Base work", head: "0123456789abcdef" },
    closed: "dropped",
  },
];

/** Every branch of the held-batch repair's refusal: a fix or a member, whose approval ended or whose combine failed, yours or another task's. */
const BATCH_REPAIR_REFUSED: WakeFacts[] = [
  ...[undefined, "INF-42"].map(
    (other): WakeFacts => ({
      kind: "batch-repair-refused",
      role: "fix",
      ...(other ? { other } : {}),
      head: "1111111111111111111111111111111111111111",
      held: "2222222222222222222222222222222222222222",
      reason: "conflicts with the held batch",
    }),
  ),
  ...(["approval", "combine"] as const).flatMap((cause) =>
    [undefined, "INF-42"].map(
      (other): WakeFacts => ({
        kind: "batch-repair-refused",
        role: "member",
        cause,
        ...(other ? { other } : {}),
        head: "3333333333333333333333333333333333333333",
        held: "2222222222222222222222222222222222222222",
        reason: "the batch could not carry it",
      }),
    ),
  ),
];

type Surface = { name: string; text: string };

/** More names than a refusal lists inline (`REFUSAL_LIST_CAP`), so it names the read for the rest. */
const LISTED_PAST_CAP = Array.from({ length: 12 }, (_, at) => `pin-q${at}`);

/** The refusal a crewmate's close of an unknown card gets, read from the card service itself. */
function unknownCloseCardWords(): string {
  const { tasks, make } = cardServiceSetup();
  seedTask(tasks, { id: "t1", title: "Fix the pin", status: "running" });
  const cards = make();
  try {
    for (const id of LISTED_PAST_CAP)
      cards.emitCrewmateCard(
        "t1",
        {
          id,
          title: "Which way?",
          body: "<p>Two ways to go.</p>",
          actions: [
            { id: "left", label: "Left" },
            { id: "right", label: "Right", default: true },
          ],
        },
        "m",
      );
    cards.close("card-missing", { kind: "crewmate", taskId: "t1" });
  } catch (refused) {
    const words = (refused as Error).message;
    // A refusal listing every card inline names no read, so it would prove nothing here.
    expect(words).toContain("for the rest");
    return words;
  } finally {
    cards.dispose();
  }
  throw new Error("closing an unknown card was not refused");
}

/** The refusal a crewmate's new card carrying a reply gets while the captain's reply under another card waits, read from the card service itself. */
function waitingReplyEmitWords(): string {
  const { tasks, make } = cardServiceSetup();
  seedTask(tasks, { id: "t1", title: "Fix the pin", status: "idle" });
  const cards = make();
  try {
    const first = cards.emitCrewmateCard(
      "t1",
      { title: "The pin moved", body: "<p>It moved.</p>", actions: [] },
      "m",
    );
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "report");
    cards.addMessage(first, "captain", "Why did it move?");
    cards.emitCrewmateCard(
      "t1",
      {
        id: "pin-answer",
        title: "The pin moved on purpose",
        body: "<p>On purpose.</p>",
        actions: [],
        reply: "It moved on purpose.",
      },
      "m",
    );
  } catch (refused) {
    return (refused as Error).message;
  } finally {
    cards.dispose();
  }
  throw new Error("a new card carrying a reply was not refused");
}

/**
 * The refusals a revision of someone else's card gets when only its thread
 * takes words: the card has closed, or a choice on it carries an effect. Read
 * from the card service itself; the first mate and crewmates both meet them.
 */
function contributionRefusalWords(): string[] {
  const { tasks, make } = cardServiceSetup();
  seedTask(tasks, { id: "t1", title: "Fix the pin", status: "idle" });
  seedTask(tasks, { id: "t2", title: "Fix the footer", status: "idle" });
  const cards = make();
  const other = { actor: "crewmate", taskId: "t2" } as const;
  const words = { title: "Pins", body: "<p>Pins.</p>", actions: [] };
  const refusal = (mutation: ReturnType<typeof cards.contribute>) => {
    if (mutation.effect !== "refused" || !mutation.refusal)
      throw new Error(`not refused: ${mutation.effect}`);
    return mutation.refusal;
  };
  try {
    const card = (actions: { id: string; label: string; effect?: unknown }[]) => {
      const id = cards.emitCrewmateCard(
        "t1",
        { title: "The pin moved", body: "<p>It moved.</p>", actions } as never,
        "m",
      );
      cards.closeOut({ kind: "crewmate", taskId: "t1" }, "idle");
      return id;
    };
    const opened = card([
      { id: "open", label: "Open browser", effect: { kind: "open", target: "browser" } },
    ]);
    const effect = refusal(
      cards.contribute(
        other,
        { ...words, id: opened },
        { expectedRevision: cards.cardRead(opened)?.revision },
      ),
    );
    const closing = card([]);
    const revision = cards.cardRead(closing)?.revision;
    cards.close(closing, { kind: "crewmate", taskId: "t1" }, "answered elsewhere");
    const closed = refusal(
      cards.contribute(other, { ...words, id: closing }, { expectedRevision: revision }),
    );
    return [effect, closed];
  } finally {
    cards.dispose();
  }
}

/** The refusal the first mate's close of a crewmate's card gets, read from the card service itself. */
function notYoursCloseWords(): string {
  const { tasks, make } = cardServiceSetup();
  seedTask(tasks, { id: "t1", title: "Fix the pin", status: "idle" });
  const cards = make();
  try {
    const id = cards.emitCrewmateCard(
      "t1",
      { title: "The pin moved", body: "<p>It moved.</p>", actions: [] },
      "m",
    );
    cards.closeOut({ kind: "crewmate", taskId: "t1" }, "idle");
    cards.close(id, { kind: "firstmate" });
  } catch (refused) {
    return (refused as Error).message;
  } finally {
    cards.dispose();
  }
  throw new Error("the first mate's close of a crewmate's card was not refused");
}

/** A plan critique's brief as its critic reads it. */
function planCritiqueBriefWords(): string {
  return renderPlanCritiqueBrief({
    planTitle: "Move the pin",
    goal: "Move the pin.",
    userWords: "move the pin",
    thread: [],
    card: { file: "plan.html" },
    plannerReport: "The plan is up.",
    plannerKey: "INF-7",
  });
}

/** The mark a report's needs_firstmate carries when it arrives cut. */
const CUT_ASK_MARK = () => deliveredAsk("x".repeat(5000), "needs_firstmate", "INF-1").delivered;

/** A host whose task has a captain's reply waiting on its author, for the note a held completion card adds. */
const THREAD_ANSWER_HOST = {
  cards: { threadAwaitingAuthor: () => true },
} as unknown as Parameters<typeof waitingReplyNote>[0];

/**
 * What the captain already allowed, as a crewmate reads it: the standing
 * override (with holds it passes, and with only its standing words once the
 * count holds were retired) beside a kept yes.
 */
const STANDING = { words: "merge it once it is green", until: "task" as const };
const ALLOWED: AlreadyAllowed[] = [
  {
    override: { ...STANDING, holds: ["asks-first"] },
    allowances: [
      {
        words: 'Use my account, on the card "Run the sign-in check on your account"',
        covers: "Signing in with the captain's own account for the sign-in check",
        card: "card-1",
        at: 1,
      },
    ],
  },
  { override: { ...STANDING, holds: [] }, allowances: [] },
];

/** Each way a crewmate reads its Already allowed list, its standing override and the kept write's hold. */
function allowedSurfaces(): Surface[] {
  return [
    ...ALLOWED.flatMap((allowed, at) => [
      {
        name: `wake task-allowed-changed (${at})`,
        text: renderWake({
          facts: {
            kind: "task-allowed-changed",
            task: { id: "t1", key: "INF-1", title: "Fix the sign-in check" },
            allowed,
          },
        }),
      },
      ...(allowed.override
        ? [
            {
              name: `wake task-override-changed (${at})`,
              text: renderWake({
                facts: {
                  kind: "task-override-changed",
                  task: { id: "t1", key: "INF-1", title: "Fix the sign-in check" },
                  override: allowed.override,
                },
              }),
            },
          ]
        : []),
      { name: `restartStandingWords (${at})`, text: restartStandingWords({ allowed }, undefined) },
      { name: `foldStandingWords (${at})`, text: foldStandingWords("folded", { allowed }) ?? "" },
    ]),
    { name: "notStandingWords", text: notStandingWords("card-2") },
  ];
}

async function collectCrewmateSurfaces(): Promise<Surface[]> {
  const surfaces: Surface[] = [];

  for (const runtime of RUNTIMES) {
    for (const kind of KINDS) {
      surfaces.push({
        name: `crewmate prompt (${runtime ?? "unplaced"}, ${kind ? `${kind.delivery}/${kind.rigor}` : "unknown"})`,
        text: buildCrewmateSystemPrompt(
          runtime,
          true,
          true,
          kind,
          COMPUTERS,
          true,
          true,
          undefined,
          "use",
          true,
          { name: "English (en)" },
        ),
      });
    }
  }

  for (const tool of CREWMATE_TOOLS) {
    if (!isBridgedAppTool(tool.name)) continue;
    surfaces.push({ name: `crewmate tool ${tool.name} description`, text: tool.description });
    surfaces.push({
      name: `crewmate tool ${tool.name} parameters`,
      text: JSON.stringify(tool.parameters),
    });
  }

  // Also scan the bound Pi and Claude tools that sessions actually serve to models.
  const delegate = crewmateToolDelegate();
  for (const tool of createCrewmateTools(delegate)) {
    if (!isBridgedAppTool(tool.name)) continue;
    surfaces.push({ name: `bound Pi tool ${tool.name} description`, text: tool.description });
    surfaces.push({
      name: `bound Pi tool ${tool.name} parameters`,
      text: JSON.stringify(tool.parameters),
    });
  }
  for (const tool of claudeCrewmateTools(delegate)) {
    if (!isBridgedAppTool(tool.name)) continue;
    surfaces.push({ name: `bound Claude tool ${tool.name} description`, text: tool.description });
    surfaces.push({
      name: `bound Claude tool ${tool.name} parameters`,
      text: JSON.stringify(z.toJSONSchema(z.object(tool.inputSchema))),
    });
  }

  const runbooks = new Runbooks(RUNBOOKS_DIR, {
    getRunbookStates: () => Object.fromEntries(BUILTIN_RUNBOOK_ORDER.map((id) => [id, true])),
    setRunbookStates: () => {},
  });
  const seenSkills = new Set<string>();
  for (const facts of [
    {
      kind: "implement" as const,
      place: "project" as const,
      delivery: "direct-pr" as const,
      care: "reviewed" as const,
      backend: "pi" as const,
    },
    {
      kind: "fix" as const,
      place: "project" as const,
      delivery: "queue-pr" as const,
      care: "reviewed" as const,
      backend: "claude" as const,
    },
    {
      kind: "review" as const,
      place: "project" as const,
      delivery: "direct-pr" as const,
      care: "none" as const,
      backend: "pi" as const,
    },
    {
      kind: "plan" as const,
      place: "personal" as const,
      delivery: "none" as const,
      care: "none" as const,
      backend: "pi" as const,
    },
    {
      kind: "research" as const,
      place: "project" as const,
      delivery: "none" as const,
      care: "none" as const,
      reader: true,
      backend: "pi" as const,
    },
    {
      kind: "unclear" as const,
      place: "project" as const,
      delivery: "none" as const,
      care: "none" as const,
      sideEffect: true,
      backend: "pi" as const,
    },
  ]) {
    const served = runbooks.crew(facts);
    surfaces.push({ name: `runbook crew text (${JSON.stringify(facts)})`, text: served.text });
    for (const skill of served.skills) {
      for (const [file, base64] of Object.entries(skill.files)) {
        if (!file.endsWith(".md")) continue;
        const key = `${skill.name}/${file}`;
        if (seenSkills.has(key)) continue;
        seenSkills.add(key);
        surfaces.push({
          name: `runbook skill ${key}`,
          text: Buffer.from(base64, "base64").toString("utf8"),
        });
      }
    }
  }

  const scratch = mkdtempSync(join(tmpdir(), "served-words-"));
  try {
    await seedWorkspaceSkills({ sourceDir: ROOT, workspaceDir: scratch });
    const panelSkill = join(scratch, ".claude", "skills", "personal-panel", "SKILL.md");
    surfaces.push({
      name: "personal-workspace skill personal-panel/SKILL.md",
      text: readFileSync(panelSkill, "utf8"),
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  const intent = { goal: "Fix the pin", userWords: "make the pin stop moving" };
  for (const delivery of ["direct-pr", "queue-pr", "local-only"] as const) {
    surfaces.push({
      name: `intent brief (${delivery})`,
      text: renderIntentBrief(intent, delivery),
    });
  }
  surfaces.push({
    name: "intent brief (personal workspace)",
    text: renderIntentBrief(intent, undefined, {
      workspaceDir: "/tmp/personal",
      surfaces: [],
      ongoing: true,
    }),
  });
  surfaces.push({
    name: "intent brief (folder)",
    text: renderIntentBrief(intent, undefined, undefined, {
      project: "shop",
      folder: "/tmp/shop",
    }),
  });
  surfaces.push({
    name: "review brief",
    text: renderReviewBrief(intent, "direct-pr", {
      builderTitle: "Fix the pin",
      branch: "inf/fix-pin",
      headSha: "0123456789abcdef0123456789abcdef01234567",
      changedFiles: ["src/pin.ts"],
      builderReport: "Intent: fix pin. What changed: one line. Verified: tests. Risk: low.",
    }),
  });
  surfaces.push({
    name: "review brief (careful, earlier records left out)",
    text: renderReviewBrief(intent, "direct-pr", {
      builderTitle: "Fix the pin",
      branch: "inf/fix-pin",
      headSha: "0123456789abcdef0123456789abcdef01234567",
      changedFiles: ["src/pin.ts"],
      builderReport: "Intent: fix pin. What changed: one line. Verified: tests. Risk: low.",
      validation: {
        ...emptyValidation(),
        scenarioRevision: 2,
        plans: [{ revision: 1, reason: "First plan.", scenarios: [], at: 1 }],
      },
    }),
  });
  const basis = { key: "INF-5", title: "Plan the pin" };
  surfaces.push({
    name: "renderReviewedPlanSection",
    text: renderReviewedPlanSection("INF-6", basis),
  });
  surfaces.push({
    name: "renderAnswerBasisSection",
    text: renderAnswerBasisSection({
      ...basis,
      cardFile: "/tmp/card.html",
      pictures: ["/tmp/pin.png"],
    }),
  });
  for (const source of ["basis", "origin", "replacement"] as const) {
    surfaces.push({
      name: `renderBasisSection(${source}, nothing recorded)`,
      text: renderBasisSection(basis, source),
    });
  }
  for (const tier of ["quick", "standard", "reviewed"] as const) {
    surfaces.push({ name: `rigor section ${tier}`, text: renderRigorSection(tier) });
  }
  const followup = {
    goal: "Fix the pin",
    why: "The pin moves.",
    filedBy: "crewmate 1",
    originTitle: "Audit the pins",
    originKey: "INF-5",
  };
  surfaces.push({
    name: "renderFollowupBrief",
    text: renderFollowupBrief(followup, "queue-pr"),
  });

  for (const facts of CREWMATE_WAKES) {
    surfaces.push({ name: `wake ${facts.kind}`, text: renderWake({ facts }) });
  }
  for (const facts of BATCH_REPAIR_REFUSED) {
    surfaces.push({ name: `wake ${JSON.stringify(facts)}`, text: renderWake({ facts }) });
  }
  surfaces.push({ name: "threadSteerPreamble", text: THREAD_STEER_PREAMBLE });
  surfaces.push({ name: "idleThreadNudgeText", text: idleThreadNudgeText(undefined, true) });
  surfaces.push({
    name: "idleNoteNudgeText",
    text: idleNoteNudgeText({ id: "note-1", title: "Note" }, false, true),
  });
  surfaces.push({
    name: "idleNoteNudgeText(stop)",
    text: idleNoteNudgeText({ id: "note-1", title: "Note" }, false, false, {
      on: "checks",
      head: "a".repeat(40),
      red: ["build"],
    }),
  });
  surfaces.push({
    name: "renderAnswerShapeSection(retrieval)",
    text: renderAnswerShapeSection(false, "retrieval"),
  });
  surfaces.push({
    name: "renderAnswerShapeSection(plan)",
    text: renderAnswerShapeSection(false, "plan"),
  });
  surfaces.push({
    name: "renderProgramPartSection",
    text: renderProgramPartSection({ key: "INF-1", title: "Program" }),
  });
  surfaces.push({
    name: "renderSideEffectSection",
    text: renderSideEffectSection([], "merge"),
  });
  surfaces.push({
    name: "crewmateRestartText",
    text: crewmateRestartText({ restart: { from: "pi", changed: "context" }, taskKey: "INF-1" }),
  });
  surfaces.push({ name: "rigorSafety", text: RIGOR_SAFETY });
  surfaces.push({ name: "reviewCardRules", text: REVIEW_CARD_RULES });
  surfaces.push({ name: "guidanceMarkWords", text: GUIDANCE_MARK_WORDS });
  surfaces.push({
    name: "foldRecoveryText",
    text: foldRecoveryText({
      told: "folded",
      taskKey: "INF-1",
      plan: {
        saved: { items: [{ label: "Step", short: "Step", state: "current", since: 0 }], at: 0 },
        now: 1000,
      },
    }),
  });
  surfaces.push({ name: "programStartedAnswer", text: programStartedAnswer("INF-2", "Audit") });
  surfaces.push({ name: "notYourProgramRefusal", text: notYourProgramRefusal("INF-3") });
  surfaces.push({ name: "unknownWaitRefusal", text: unknownWaitRefusal("INF-404") });
  surfaces.push({
    name: "wholeAsksReceipt",
    text:
      wholeAsksReceipt(
        { needsFirstmate: "Merge it.", waitReason: "A sign-in.", waitingFor: "The checks." },
        "INF-1",
      ) ?? "",
  });
  const captainCards = captainWordsCards("INF-1", LISTED_PAST_CAP);
  expect(captainCards).toContain("for the rest");
  surfaces.push({ name: "captainWordsCards", text: captainCards });
  surfaces.push({ name: "unknownCloseCardRefusal (crewmate)", text: unknownCloseCardWords() });
  surfaces.push({ name: "emit_card waiting-reply refusal", text: waitingReplyEmitWords() });
  surfaces.push({ name: "waitingReplyNote", text: waitingReplyNote(THREAD_ANSWER_HOST, "t1") });
  surfaces.push({ name: "threadAppCardPreamble", text: THREAD_APP_CARD_PREAMBLE });
  for (const [at, text] of contributionRefusalWords().entries())
    surfaces.push({ name: `contribution refusal ${at}`, text });
  surfaces.push({ name: "renderPlanCritiqueBrief", text: planCritiqueBriefWords() });
  surfaces.push({ name: "deliveredAsk cut mark", text: CUT_ASK_MARK() });
  surfaces.push({ name: "BATCH_SENT_BACK_WORDS.reproof", text: BATCH_SENT_BACK_WORDS.reproof });
  surfaces.push({ name: "BATCH_SENT_BACK_WORDS.outside", text: BATCH_SENT_BACK_WORDS.outside });
  const rebuildRefusals: Record<keyof typeof REBUILD_WORDS, string> = {
    beside: REBUILD_WORDS.beside(["head"]),
    same: REBUILD_WORDS.same("inf/fix-pin"),
    notCheckedOut: REBUILD_WORDS.notCheckedOut("inf/fix-pin-2", "inf/fix-pin"),
    workGoesInto: REBUILD_WORDS.workGoesInto("main"),
    another: REBUILD_WORDS.another("inf/other-task"),
    selected: REBUILD_WORDS.selected("inf/fix-pin"),
    ownRequest: REBUILD_WORDS.ownRequest("PR #12", "inf/fix-pin"),
    changed: REBUILD_WORDS.changed(),
    bindings: REBUILD_WORDS.bindings("inf/fix-pin-2", "the folder is locked."),
    notRestored: REBUILD_WORDS.notRestored("inf/fix-pin", "inf/fix-pin-2", "the folder is locked."),
    approved: REBUILD_WORDS.approved("inf/fix-pin", undefined),
    moved: REBUILD_WORDS.moved("inf/fix-pin", "a".repeat(40), "inf/fix-pin-2"),
    movedLocal: REBUILD_WORDS.movedLocal("inf/fix-pin", "a".repeat(40), "inf/fix-pin-2"),
    folderGone: REBUILD_WORDS.folderGone,
    timeline: REBUILD_WORDS.timeline("inf/fix-pin", "a".repeat(40), "inf/fix-pin-2"),
    elsewhere: REBUILD_WORDS.elsewhere("inf/fix-pin-2", "inf/fix-pin"),
  };
  for (const [name, text] of Object.entries(rebuildRefusals)) {
    surfaces.push({ name: `REBUILD_WORDS.${name}`, text });
  }
  surfaces.push({
    name: "renderResultShapeSection",
    text: renderResultShapeSection({ type: "object", properties: { ok: { type: "boolean" } } }),
  });
  const briefKnowledge = renderBriefKnowledge({
    state: "held",
    counts: { personal: 2, findings: 3, sources: 1 },
  });
  if (briefKnowledge) surfaces.push({ name: "renderBriefKnowledge", text: briefKnowledge });
  surfaces.push({ name: "browserRules", text: Object.values(BROWSER_RULES).join("\n") });
  for (const [cmdName, cmd] of Object.entries(browserCommands())) {
    surfaces.push({ name: `browserCommands.${cmdName}`, text: cmd.description });
  }
  surfaces.push({ name: "mergeWriteRefusal", text: MERGE_WRITE_REFUSAL });
  surfaces.push({ name: "crewmateAnswerAsk", text: CREWMATE_ANSWER_ASK });
  surfaces.push({ name: "standingWithoutWrite", text: STANDING_WITHOUT_WRITE });
  surfaces.push(...allowedSurfaces());
  surfaces.push({ name: "coveredBatchStep", text: COVERED_BATCH_STEP });
  surfaces.push({ name: "coveredOutsideLeftOutStep", text: COVERED_OUTSIDE_LEFT_OUT_STEP });
  surfaces.push({
    name: "mergeCardAnswer",
    text: mergeCardAnswer({
      did: [],
      stop: { step: "checks", missing: "checks still running", by: "checks" },
    }),
  });
  for (const channel of Object.keys(CHANGE_RECOVERY) as WorkInvokeChannel[]) {
    surfaces.push({
      name: `changeRecoveryCheck(${channel})`,
      text: changeRecoveryCheck(channel),
    });
  }
  surfaces.push({
    name: "renderCaptureText",
    text: renderCaptureText({
      ok: true,
      id: "demo",
      photographed: "draft",
      images: [
        {
          theme: "dark",
          width: 300,
          height: 200,
          data: "",
          mimeType: "image/png",
          path: "/tmp/dark.png",
        },
      ],
    }),
  });
  surfaces.push({
    name: "renderPlaceText",
    text: renderPlaceText({
      ok: true,
      waitedMs: 1000,
      panels: [{ id: "demo", title: "Demo", placed: true, mount: null, last: null }],
    }),
  });

  return surfaces;
}

describe("served crewmate text names app tools through one helper (INF-9584 part 3)", () => {
  it("refuses any bare bridged tool name in crewmate served text", async () => {
    const surfaces = await collectCrewmateSurfaces();
    const leaks: string[] = [];
    for (const { name, text } of surfaces) {
      expect(typeof text, `${name} should produce a string`).toBe("string");
      const found = [...new Set([...text.matchAll(BARE_TOOL_RE)].map((match) => match[1]))];
      // personal-panel/SKILL.md documents the panel bridge's own `tasks` method, not the app tool.
      if (name !== "personal-workspace skill personal-panel/SKILL.md") {
        for (const match of text.matchAll(PLAIN_TOOL_MENTION_RE)) {
          const toolName = match[1] ?? match[2] ?? match[3] ?? match[4];
          if (toolName && !found.includes(toolName)) found.push(toolName);
        }
      }
      if (found.length > 0) leaks.push(`${name}: ${found.join(", ")}`);
    }
    expect(
      leaks,
      "crewmate served text contains bare bridged tool names instead of using appTool()",
    ).toEqual([]);
  });

  it("names the write as its command in the Already allowed list, standing override and kept write's hold", () => {
    const commands = allowedSurfaces()
      .map((surface) => surface.text)
      .join("\n");
    expect(commands).toContain(
      "for a write infinitary-forge-axi write would keep, name the entry's card as its allowance",
    );
    expect(commands).toContain(
      "a validation effect or a write infinitary-forge-axi write would keep that these words cover",
    );
    expect(commands).toContain("or infinitary-forge-axi write names as its allowance a yes");
    expect(commands).not.toContain("github_write");
  });

  it("names reply and tasks as the crewmate's commands in the thread-answer texts, the plan critique brief and the cut mark", () => {
    const commands = {
      emit: waitingReplyEmitWords(),
      note: waitingReplyNote(THREAD_ANSWER_HOST, "t1"),
      preamble: THREAD_APP_CARD_PREAMBLE,
      critique: planCritiqueBriefWords(),
      mark: CUT_ASK_MARK(),
    };
    expect(commands.emit).toContain(
      "or answer it with infinitary-card-axi reply on its card_id and emit this card without reply.",
    );
    expect(commands.note).toContain("answer it now with infinitary-card-axi reply, in one line");
    expect(commands.preamble).toContain(
      "with infinitary-card-axi reply(card_id, text) - prose only",
    );
    expect(commands.critique).toContain("read with infinitary-task-axi tasks by that key");
    expect(commands.mark).toContain(
      "the whole is on this report: infinitary-task-axi tasks key INF-1 field reports]",
    );
  });

  it("names the first mate's own commands in the texts it reads too: the close and contribution refusals and the cut mark", () => {
    const seat = [notYoursCloseWords(), ...contributionRefusalWords(), CUT_ASK_MARK()];
    const [close, , , mark] = seat;
    expect(close).toContain(
      "write on its thread with infinitary-card-axi emit under its full id carrying a reply alone",
    );
    expect(mark).toContain("infinitary-task-axi tasks key INF-1 field reports]");
    for (const text of seat) {
      expect([...text.matchAll(BARE_TOOL_RE)].map((match) => match[1])).toEqual([]);
      expect([...text.matchAll(PLAIN_TOOL_MENTION_RE)].map((match) => match[0])).toEqual([]);
    }
  });
});
