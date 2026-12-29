/**
 * A task that merges on its own with its story note held for the merge, on a
 * real CrewSupervisor (crewHarness.ts): what the story note's tests and the
 * check of a project's merge notes switch start from.
 */

import { createHash } from "node:crypto";
import { presentationCardBody, presentationMarkdown } from "@core/forge";
import type { MergeBoundary, MergeGuard } from "@core/orchestrator/changeMerge";
import type { CrewmateSpec } from "@core/orchestrator/crewSession";
import { MERGES_NEXT_WORDS } from "@core/orchestrator/settleWords";
import { EMIT_CARD_TOOL } from "@core/pi/cardTool";
import { bindTool } from "@core/session/tools";
import { seedTask } from "@core/tasks/seedTask";
import { type Card, isStoryNote, onStage } from "@shared/cards";
import type { ChangePresentation } from "@shared/changePresentation";
import { expect, vi } from "vitest";
import {
  fakeCrewmate,
  intentOf,
  METER_RISK,
  SETTLE_MERGE,
  type SetupExtras,
  setup,
  tick,
} from "./crewHarness";
import { scratchDir } from "./scratchDirs";
import { seedDelivery } from "./taskDelivery";

/** The one merge action a crewmate declares on its merge card (INF-2744). */
export const MERGE_ACTION = { id: "merge", effect: SETTLE_MERGE };

/**
 * A task that merges on its own, its story note held for the merge. With
 * `ask`, the captain's message was first answered on the first mate's own
 * decision card, and the first mate started the work under that message:
 * INF-2677's case, where the note kept "Merges on its own" (INF-2678).
 */
export async function heldStoryNote(
  ask?: { pick: boolean },
  extras: Pick<SetupExtras, "readPull"> = {},
  /** The project's Show a note when work merges on its own; absent, never set. */
  mergeNotes?: boolean,
) {
  const crewmate = fakeCrewmate();
  const head = "5ca2d466ee21f9733827383f23df81f3874e0d10";
  let story: ChangePresentation;
  const completionPresentation = vi.fn(async () => ({
    title: story.title,
    body: presentationCardBody(story),
    riskDeclaration: story.risk,
    requiredActions: story.requiredActions,
    pictures: story.pictures,
  }));
  // INF-2744: a check still runs when the turn ends, so the app's approval
  // from the merge card waits for it; each case decides how it merges.
  let checks: "green" | "pending" = "green";
  // The merge takes the settle's last look right before it sends, as the
  // forge's merge does (`ChangeMerges.merge`), and waits on a running
  // check as its guard does.
  const mergePullRequest = vi.fn(
    async (_taskId: string, _guard?: MergeGuard, boundary?: MergeBoundary) => {
      if (checks === "pending")
        return {
          ok: false,
          text: "Cannot merge yet - a check is still running.",
          notGreen: true,
          stop: "checks" as const,
        };
      const withdrawn = boundary?.beforeDispatch(head);
      return withdrawn
        ? { ok: false, text: `Cannot merge: ${withdrawn}` }
        : // A real merge answers with the version it merged, which the
          // change's receipt keeps (INF-2744: the app's own merge reads
          // "on its own" from that receipt).
          { ok: true, text: "Merged #1 on GitHub.", receipt: { head } };
    },
  );
  const harness = setup(crewmate, {
    checkCi: async () => checks,
    completionPresentation,
    mergePullRequest,
    ...extras,
  });
  const { supervisor, tasks, specs } = harness;
  let answerCard: string | undefined;
  let askId: string | undefined;
  if (ask) {
    const message = tasks.capture.openAsk({
      id: "ask-release-watch",
      text: "did the release workflow watch catch the last main failure?",
    });
    askId = message.id;
    seedTask(tasks, {
      id: "answer-decision",
      title: "No: it watches only releases",
      kind: "decision",
      status: "running",
    });
    tasks.capture.attachAsk(message.id, "answer-decision", "tool:emit_card");
    answerCard = supervisor.addFirstmateCard({
      title: "No: it watches only releases",
      body: "<p>No. Pick what to do.</p>",
      actions: [{ id: "picked", label: "Do what I picked", default: true }],
      taskId: "answer-decision",
    });
    tasks.capture.closeAsk(message.id, "closed");
    await tick();
    if (ask.pick) {
      supervisor.cardActions.act(answerCard, "picked");
      await tick();
    }
  }
  // INF-2744: the app keeps its own merge approval from the merge card,
  // which needs a project where the pull request lives.
  harness.db
    .prepare(
      "INSERT INTO repos (id, path, name, added_at, origin, delivery, autonomy, merge_notes) VALUES (?, ?, ?, ?, ?, 'direct-pr', 1, ?)",
    )
    .run(
      "meter",
      scratchDir("held-note-project"),
      "Meter",
      1,
      "https://github.com/octo/meter.git",
      mergeNotes === undefined ? null : Number(mergeNotes),
    );
  const { taskId } = await supervisor.intake.commission({
    title: "Share the completed change",
    intent: intentOf("share the same story"),
    shape: { rigor_ask: "quick" },
    repoId: "meter",
  });
  // The first mate names the same message on the work it starts.
  if (askId) tasks.capture.attachAsk(askId, taskId, "tool:spawn_crewmate");
  await tick();
  vi.spyOn(supervisor.facts, "taskDelivery").mockReturnValue("direct-pr");
  vi.spyOn(supervisor.facts, "taskAutonomy").mockReturnValue(true);
  story = {
    version: 1,
    taskId,
    revision: 1,
    destination: {
      host: "github.com",
      projectId: 1,
      fullName: "octo/meter",
      visibility: "private",
    },
    title: "The upload survives restart",
    base: head,
    head,
    why: ["Confirmed uploads must not be sent twice."],
    whatChanged: ["The task keeps each confirmed receipt."],
    before: ["Restart lost the receipt."],
    after: ["Restart reuses the receipt."],
    views: [],
    noPicture: "This changes upload recovery, not a visible view.",
    verification: ["Restart recovery passed."],
    risk: METER_RISK,
    requiredActions: [],
    unfinished: [],
    projectText: "",
    assets: [],
    pictures: [],
  };
  const region = presentationMarkdown(story, new Map(), "passed");
  const publication = {
    revision: 1,
    head,
    state: "confirmed" as const,
    region,
    regionHash: createHash("sha256").update(region).digest("hex"),
    number: 1,
  };
  tasks.delivery.updateChangePresentation(taskId, () => ({
    revisions: [story],
    receipts: [],
    publication,
    published: publication,
  }));
  seedDelivery(tasks, taskId, { headSha: head, prNumber: 1, ci: "green" });
  const emitCard = bindTool(EMIT_CARD_TOOL, specs[0] as CrewmateSpec);
  // INF-2744: the crewmate shows its merge card as any task does; with
  // autonomy on the app authorizes the merge from it as it goes up, and
  // the card keeps no buttons, so it reads as the held story note.
  await emitCard.run({ title: "Ignored", presentation: 1, actions: [MERGE_ACTION] });
  checks = "pending";
  seedDelivery(tasks, taskId, { ci: "pending" });
  crewmate.finishPrompt();
  await tick();
  /** The checks pass again: the app's approval may merge, and so may the first mate. */
  // The merge attempts that waited on the running check are forgotten, so
  // each case counts only the merges sent once the checks pass.
  const checksPass = () => {
    mergePullRequest.mockClear();
    checks = "green";
    seedDelivery(tasks, taskId, { ci: "green" });
  };
  const note = () =>
    supervisor.cards.snapshot().find((card) => card.taskId === taskId && isStoryNote(card));
  expect(note()?.body).toContain(MERGES_NEXT_WORDS);
  expect(note()?.awaiting).toBe("close-out");
  expect(onStage(note() as Card)).toBe(false);
  return {
    ...harness,
    crewmate,
    emitCard,
    mergePullRequest,
    taskId,
    note,
    answerCard,
    checksPass,
  };
}

/** The line a story note opens with: how its change merges, or merged. */
export const mergeLineOf = (card: Card | undefined) =>
  card?.body.slice(0, card.body.indexOf("</p>") + 4) ?? "";
