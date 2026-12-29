/**
 * show_merge_card's last three steps as `CrewmateCards` takes them
 * (INF-3717 piece 2, the captain's direction A: "One call that shows the
 * merge card or names the one thing missing"): the checks passed, no open
 * waits, then the card - today's saved-story merge card, under its id, or a
 * new id once the captain answered the last one. Each case drives a real
 * CrewSupervisor through the crew harness (tests/helpers/crewHarness.ts).
 */

import { createHash } from "node:crypto";
import { BATCH_STATUS_WORDS } from "@shared/batches";
import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import { type Card, MERGE_HELD_MARK, mergeEffectOf, splitSettleFacts } from "@shared/cards";
import type { ChangePresentation } from "@shared/changePresentation";
import type { DecisionAnswer } from "@shared/decisions";
import { DomUtils, parseDocument } from "htmlparser2";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  type SetupExtras,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  approvedThenPushed,
  changeAfter,
  FOR_MERGE,
  HEAD,
  NOTE_CHANGES,
  offerUnderDirection,
  PUSHED,
  ready,
  SWEEP_DIRECTION,
  TEST_DIRECTION,
} from "../../../tests/helpers/mergeCardHarness";
import { mergeAsks, readingsNone } from "../../../tests/helpers/mergeReadings";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { ComputerCopiesSide } from "../computers/copies";
import { nativeServing } from "../decisions/decisionModel";
import type { EventScreenModels } from "../decisions/eventScreen";
import type { MergeWords } from "../decisions/mergeWords";
import { BATCH_CHECK, presentationContentHash, presentationMarkdown } from "../forge";
import { DecisionStore } from "../storage/decisionStore";
import type { TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { CrewFacts } from "./crewFacts";
import { coveredNextStep, mergeHold } from "./mergeAuthorization";
import { heldLine } from "./settleCardFacts";
import { renderWake } from "./wakes";

fakeCrewTimersEachTest();

describe("show_merge_card's card steps (INF-3717 piece 2)", () => {
  it("names the step the walk stopped at and who supplies it, showing no card", async () => {
    const at = await ready();
    const before = at.cards().length;
    const answer = await at.call(
      { id: "merge-meter" },
      {
        did: ["Prepared story revision 1 at the committed version."],
        stop: { step: "proof", missing: "No independent review at this version.", by: "reviewer" },
      },
    );
    expect(answer).toContain("Did: Prepared story revision 1 at the committed version.");
    expect(answer).toContain("Missing (proof): No independent review at this version.");
    // INF-9867: the host returns the builder's report to its open review.
    expect(answer).toContain(
      "Supplied by: the independent reviewer: report the gap; the host returns your report to your open review",
    );
    expect(at.cards()).toHaveLength(before);
  });

  it("shows today's saved-story merge card with the one merge action it builds itself", async () => {
    const at = await ready();
    const answer = await at.call({ id: "merge-meter" });
    await tick();
    expect(answer).toContain("Did: Published the story on #7 and read it back.");
    expect(answer).toContain("Showed the merge card from story revision 1");
    expect(at.completionPresentation).toHaveBeenCalledWith(at.taskId, 1);
    const card = at.cards().find((entry) => entry.title === "The meter reads true") as Card;
    expect(card.id).toContain("merge-meter");
    expect(card.actions.filter((action) => action.effect?.kind === "merge")).toHaveLength(1);
    expect(at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1)).toMatchObject({
      presentationRevision: 1,
    });
  });

  it("stops at the checks while they run, recording no refused card", async () => {
    const at = await ready("pending");
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain("Missing (checks):");
    expect(answer).toContain("Supplied by: the checks: end your turn");
    expect(at.cards().some((entry) => entry.title === "The meter reads true")).toBe(false);
    expect(at.tasks.get(at.taskId)?.delivery?.cardRefusal).toBeUndefined();
  });

  // INF-3824's review: only registered checks still running wake the
  // crewmate; failed checks and an empty reading are the crewmate's, with
  // the card refusal's whole guidance, recorded as emit_card records it.
  it("names you, with the refusal's diagnosis and Merge anyway guidance, when the checks failed", async () => {
    const at = await ready("red");
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain("Missing (checks): Card refused: the checks read");
    expect(answer).toContain("infinitary-change-axi check diagnosis");
    expect(answer).toContain("Merge anyway");
    expect(answer).toContain("Supplied by: you.");
    expect(answer).not.toContain("the app wakes you when they finish");
    expect(at.tasks.get(at.taskId)?.delivery?.cardRefusal).toMatchObject({ reason: "checks" });
  });

  it("names you and the absent-checks declaration when no check registered at this version", async () => {
    const at = await ready("pending");
    seedDelivery(at.tasks, at.taskId, {
      checks: { headSha: HEAD, prNumber: 7, items: [], absenceDeclared: false },
    });
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain("infinitary-change-axi check absentChecks");
    expect(answer).toContain("Supplied by: you.");
    expect(answer).not.toContain("the app wakes you when they finish");
  });

  // INF-8759 piece 2: "projects whose checks skip drafts still get the card,
  // and the merge waits for checks after the draft is ready".
  it("puts the card up for the crew's review draft whose checks skip drafts", async () => {
    const at = await ready("pending");
    seedDelivery(at.tasks, at.taskId, {
      prNumber: 7,
      reviewDraft: { number: 7, draft: true },
      checks: { headSha: HEAD, prNumber: 7, items: [], absenceDeclared: false },
    });
    expect(await at.call({ id: "merge-meter" })).toContain("Showed the merge card");
    await tick();
    expect(at.cards().some((entry) => entry.title === "The meter reads true")).toBe(true);
  });

  it("holds the card on the same empty reading once the draft is ready", async () => {
    const at = await ready("pending");
    seedDelivery(at.tasks, at.taskId, {
      prNumber: 7,
      reviewDraft: { number: 7, draft: false },
      checks: { headSha: HEAD, prNumber: 7, items: [], absenceDeclared: false },
    });
    expect(await at.call({ id: "merge-meter" })).toContain(
      "infinitary-change-axi check absentChecks",
    );
  });

  // INF-4552: a job waiting for a person to start it (a GitLab manual job)
  // holds with nothing running, so no wake comes; the refusal says so and
  // names the job, and the crewmate owns the next step.
  it("names you and the job, with no wake promised, when a check waits to be started", async () => {
    const at = await ready("pending");
    seedDelivery(at.tasks, at.taskId, {
      checks: {
        headSha: HEAD,
        prNumber: 7,
        items: [
          { name: "test", state: "success" },
          { name: "approve", state: "neutral", manual: true },
        ],
        absenceDeclared: false,
        complete: true,
      },
    });
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain(
      "Missing (checks): Card refused: the checks read waiting to be started",
    );
    expect(answer).toContain("approve waits for a person to start it");
    expect(answer).toContain("Supplied by: you.");
    expect(answer).not.toContain("the app wakes you when they finish");
    expect(at.tasks.get(at.taskId)?.delivery?.cardRefusal).toMatchObject({ reason: "checks" });
  });

  // INF-3824's review (INF-2884): a reply answering the captain's waiting
  // message under the open merge card names it, and the call passes it on.
  it("answers the captain's message under the open merge card when the reply names it", async () => {
    const at = await ready();
    await at.call({ id: "merge-meter" });
    await tick();
    const card = at.cards().find((entry) => entry.title === "The meter reads true") as Card;
    at.supervisor.cardActions.replyToCard(card.id, "does the meter still read high at night?");
    await tick();
    const answer = await at.call({
      id: "merge-meter",
      reply: "It reads true at night too; the story says so.",
      answersMessage: askedOn(at.supervisor, card.id),
    });
    expect(answer).toContain("Showed the merge card from story revision 1");
  });

  it("stops at an open wait, naming the first mate, once the checks passed", async () => {
    const at = await ready();
    vi.spyOn(at.tasks.graph, "blockerRefusal").mockReturnValue({
      text: "This task waits on INF-12, which is still open.",
    } as ReturnType<typeof at.tasks.graph.blockerRefusal>);
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain("Missing (waits): This task waits on INF-12, which is still open.");
    expect(answer).toContain("Supplied by: the first mate");
    expect(at.cards().some((entry) => entry.title === "The meter reads true")).toBe(false);
  });

  it("names the checks, not the wait, while the checks run and a wait holds", async () => {
    const at = await ready("pending");
    vi.spyOn(at.tasks.graph, "blockerRefusal").mockReturnValue({
      text: "This task waits on INF-12, which is still open.",
    } as ReturnType<typeof at.tasks.graph.blockerRefusal>);
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain("Missing (checks):");
  });

  it("revises the open card under its id when called again", async () => {
    const at = await ready();
    await at.call({ id: "merge-meter" });
    await tick();
    await at.call({ id: "merge-meter" });
    await tick();
    const shown = at.cards().filter((entry) => entry.title === "The meter reads true");
    expect(shown).toHaveLength(1);
    expect(shown[0]?.id).toMatch(/merge-meter$/);
    expect(at.mergeCardSteps).toHaveBeenCalledTimes(2);
  });

  it("uses a new id once the captain answered the card under the one given", async () => {
    const at = await ready();
    await at.specs[0]?.onCard?.({
      requiredActions: [],
      title: "Which meter goes first?",
      body: "<p>Two meters read high.</p>",
      actions: [
        { id: "kitchen", label: "The kitchen meter", default: true },
        { id: "garage", label: "The garage meter" },
      ],
      id: "merge-meter",
    });
    at.crewmate.finishPrompt();
    await tick();
    const asked = at.cards().find((entry) => entry.title === "Which meter goes first?") as Card;
    at.supervisor.cardActions.act(asked.id, "kitchen");
    await tick();
    at.crewmate.finishPrompt();
    await tick();
    const answer = await at.call({ id: "merge-meter" });
    await tick();
    expect(answer).toContain(
      'You answered card merge-meter already (the captain chose "The kitchen meter"), so the merge card goes up as merge-meter-2.',
    );
    expect(answer).toContain("Showed the merge card from story revision 1");
    const card = at.cards().find((entry) => entry.title === "The meter reads true") as Card;
    expect(card.id).toMatch(/merge-meter-2$/);
  });

  // INF-9577: emit's routing reads an unused id starting card- as another
  // task's card, so the merge card under card-cursor-merge became a refused
  // contribution while the answer said it showed.
  it("puts the card up as the task's own under an id starting card-, and revises it there", async () => {
    const at = await ready();
    const id = `card-${at.taskId}-card-cursor-merge`;
    const answer = await at.call({ id: "card-cursor-merge" });
    await tick();
    expect(answer).toContain("Showed the merge card from story revision 1");
    expect(answer).not.toContain("Missing");
    const shown = () => at.cards().filter((entry) => entry.title === "The meter reads true");
    expect(shown().map((entry) => entry.id)).toEqual([id]);
    expect(shown()[0]).toMatchObject({ author: "crewmate", taskId: at.taskId });
    expect(shown()[0]?.actions.filter((action) => action.effect?.kind === "merge")).toHaveLength(1);
    expect(at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1)).toMatchObject({
      cardId: id,
      presentationRevision: 1,
    });
    expect(await at.call({ id: "card-cursor-merge" })).toContain("Showed the merge card");
    await tick();
    expect(shown().map((entry) => entry.id)).toEqual([id]);
    at.crewmate.finishPrompt();
    await tick();
    expect(() => at.supervisor.cardActions.act(id, "merge")).not.toThrow();
    expect(at.cardStore.chosenAction(id)).toBe("merge");
  });

  it("names you and the refusal, showing no card, when the card write comes back refused", async () => {
    const at = await ready();
    vi.spyOn(at.supervisor.crewmateCards, "crewmateCardWrite").mockReturnValue({
      effect: "refused",
      cardId: "card-cursor-merge",
      contributor: { actor: "crewmate", taskId: at.taskId, label: "the crewmate" },
      display: "available",
      refusal: 'choice "merge" needs its label.',
    });
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).not.toContain("Showed the merge card");
    expect(answer).toContain('Missing (card): Card refused: choice "merge" needs its label.');
    expect(answer).toContain("Supplied by: you.");
    expect(at.cards().some((entry) => entry.title === "The meter reads true")).toBe(false);
    expect(at.tasks.get(at.taskId)?.delivery?.cardRefusal?.why).toBe(
      'Card refused: choice "merge" needs its label.',
    );
  });
});

/**
 * INF-4018, the captain's "was this a bug? how can we prevent hiccups like
 * this?": after the captain clicked Merge, the crewmate's show_merge_card
 * at the same version raised a repeat card that ended the click. A version
 * the standing approval covers takes no new card.
 */
describe("a merge card for a version the captain already approved (INF-4018)", () => {
  /**
   * The task after the captain's Merge click on its merge card at HEAD: the
   * approval the click keeps on the record, in the shape INF-4003's record
   * held it (the click itself is driven in settleOwners.keptMerge.test.ts).
   */
  async function clicked() {
    const at = await ready();
    await at.call({ id: "merge-meter" });
    await tick();
    const card = at.cards().find((entry) => entry.title === "The meter reads true") as Card;
    at.crewmate.finishPrompt();
    await tick();
    seedDelivery(at.tasks, at.taskId, {
      mergeAuthorization: {
        version: 1,
        id: "90c79f39-4ec4-4587-80ec-1176e5ca282c",
        generation: 1,
        issuer: "captain",
        at: 1,
        card: { id: card.id, offerId: card.offerId ?? "", actionId: "merge" },
        target: {
          repoId: "meter",
          host: "github.com",
          owner: "octo",
          name: "meter",
          prNumber: 7,
          branch: at.tasks.get(at.taskId)?.branch ?? "",
          delivery: "direct-pr",
          method: "squash",
        },
        after: "close",
        approvedHead: HEAD,
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
        waiting: { on: "queue", head: HEAD, at: 1 },
      },
    });
    const approval = () => at.tasks.get(at.taskId)?.delivery?.mergeAuthorization;
    expect(approval()).toMatchObject({ status: "standing", approvedHead: HEAD });
    return { ...at, card, approval };
  }

  it("refuses show_merge_card at that version, keeping the approval and writing no card", async () => {
    const at = await clicked();
    const before = at.approval();
    const cards = at.cards().length;
    const answer = await at.call({ id: "merge-meter" });
    await tick();
    expect(answer).toContain(`The captain's merge approval is kept and covers ${HEAD}`);
    expect(answer).toContain("Put up no merge card and end your turn");
    expect(answer).not.toContain("merge-meter-2");
    expect(at.approval()).toMatchObject({
      status: "standing",
      id: before?.id,
      generation: before?.generation,
    });
    expect(at.approval()?.queueRemovals).toBeUndefined();
    expect(at.cards()).toHaveLength(cards);
    expect(at.tasks.get(at.taskId)?.delivery?.cardRefusal).toBeUndefined();
  });

  it("refuses emit_card with a merge action at that version the same way", async () => {
    const at = await clicked();
    const before = at.approval();
    await expect(
      Promise.resolve().then(() =>
        at.specs[0]?.onCard?.({
          presentationRevision: 1,
          requiredActions: [],
          title: "The meter reads true",
          body: "",
          actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "close" } }],
          id: "merge-meter-again",
        }),
      ),
    ).rejects.toThrow(`The captain's merge approval is kept and covers ${HEAD}`);
    expect(at.approval()).toMatchObject({ status: "standing", id: before?.id });
    expect(at.cards().some((entry) => entry.id.endsWith("merge-meter-again"))).toBe(false);
  });

  it("points to declaring the impact while the captain's newer words hold the approval", async () => {
    const at = await clicked();
    const approval = at.approval();
    if (!approval) throw new Error("No approval");
    seedDelivery(at.tasks, at.taskId, {
      mergeAuthorization: { ...approval, guidance: { latest: 1, declared: 0, at: 1 } },
    });
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain("Their guidance through mark 1 holds the merge");
    expect(answer).toContain("infinitary-change-axi check captainGuidance instead");
    expect(at.approval()?.status).toBe("standing");
  });

  // PR #1653's case: the approval carried over to a declared repair, so the
  // repaired version is the one it covers.
  it("refuses a card at the repaired version the approval carries over to", async () => {
    const at = await clicked();
    const repaired = "1ec2709f0c5b8f4e7a3d2b1c0e9f8a7b6c5d4e3f";
    const approval = at.approval();
    if (!approval) throw new Error("No approval");
    seedDelivery(at.tasks, at.taskId, {
      headSha: repaired,
      mergeAuthorization: {
        ...approval,
        lineage: [
          {
            fromHead: HEAD,
            toHead: repaired,
            newBase: "acd0b92e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c",
            impact: "none",
            changedPaths: [],
            evidence: "Brought up to date with main; no file the change touches moved.",
            validation: "The meter test passed at the repaired version.",
            generation: approval.generation,
            at: 2,
          },
        ],
      },
    });
    const answer = await at.call(
      { id: "merge-meter" },
      { did: [], ready: { revision: 1, title: "The meter reads true", head: repaired } },
    );
    expect(answer).toContain(`The captain's merge approval is kept and covers ${repaired}`);
    expect(at.approval()?.status).toBe("standing");
  });

  // The reviewer's finding on PR #1673: right after a push, the record still
  // names the earlier version until a check reading lands, and the card is
  // for the pushed one the walk verified.
  it("does not take a card at a version just pushed for the earlier version the record still names", async () => {
    const at = await clicked();
    const pushed = "4d3c2b1a0f9e8d7c6b5a49382716f5e4d3c2b1a0";
    // The walk republished the story at the pushed version, as it does.
    at.tasks.delivery.updateChangePresentation(at.taskId, (current) => {
      if (!current?.published) throw new Error("No published story");
      const published = { ...current.published, head: pushed };
      return { ...current, publication: published, published };
    });
    const answer = await at.call(
      { id: "merge-meter" },
      { did: [], ready: { revision: 1, title: "The meter reads true", head: pushed } },
    );
    expect(at.tasks.get(at.taskId)?.delivery?.headSha).toBe(HEAD);
    expect(answer).not.toContain("merge approval is kept");
    expect(answer).not.toContain("end your turn");
  });

  // The reviewer's finding on PR #1673: a covered version whose checks
  // failed says what clears them, never that the app merges it.
  it("says what clears failed checks at that version instead of claiming the app merges it", async () => {
    const at = await clicked();
    seedDelivery(at.tasks, at.taskId, { ci: "red" });
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain(`The captain's merge approval is kept and covers ${HEAD}`);
    expect(answer).toContain("infinitary-change-axi check conflictRepair");
    expect(answer).toContain("infinitary-change-axi check rerun");
    expect(answer).toContain("Merge anyway case");
    expect(answer).not.toContain("the app runs the merge");
    expect(at.approval()?.status).toBe("standing");
  });

  // INF-3208 (docs/forge.md, "A held batch"): the batch failed or left out
  // the approved version, which no checks override passes, so the refusal
  // gives the repair's route alone, never Merge anyway.
  it("gives the repair's route when the batch failed that version", async () => {
    const at = await clicked();
    const words = BATCH_STATUS_WORDS.failed(["typecheck-lint-build"]);
    seedDelivery(at.tasks, at.taskId, {
      ci: "red",
      checks: {
        headSha: HEAD,
        prNumber: 7,
        items: [
          { name: "typecheck-lint-build", state: "success" },
          { name: BATCH_CHECK, state: "failure" },
        ],
        absenceDeclared: false,
      },
      queueStatus: { head: HEAD, kind: "failed", words },
    });
    const answer = await at.call({ id: "merge-meter" });
    const approval = at.approval();
    if (!approval) throw new Error("No approval");
    expect(answer).toContain(`The captain's merge approval is kept and covers ${HEAD}`);
    expect(answer).toContain(coveredNextStep(approval, "batch"));
    expect(answer).not.toContain("Merge anyway case");
    expect(answer).not.toContain("infinitary-change-axi check rerun");
    expect(approval.status).toBe("standing");
  });

  // INF-2746: an approval waiting behind another one still covers its version.
  it("refuses a card at a version an approval waiting its turn covers", async () => {
    const at = await clicked();
    const own = at.approval();
    if (!own) throw new Error("No approval");
    const front = {
      ...own,
      id: "0b6c1f0e-3a5d-4e8b-9c2f-7d1a6e4b5c3d",
      approvedHead: "2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e",
      target: { ...own.target, prNumber: 8, branch: "fm/task-earlier" },
      waiting: undefined,
    };
    seedDelivery(at.tasks, at.taskId, { mergeAuthorization: { ...front, queued: [own] } });
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain(`The captain's merge approval is kept and covers ${HEAD}`);
    expect(at.tasks.get(at.taskId)?.delivery?.mergeAuthorization).toMatchObject({
      id: front.id,
      status: "standing",
      queued: [expect.objectContaining({ id: own.id, status: "standing" })],
    });
  });

  it("still puts up a card at a newer version the approval does not cover, ending it", async () => {
    const at = await clicked();
    // The approval covers an earlier version; the story and the pull request are at HEAD.
    const approval = at.approval();
    if (!approval) throw new Error("No approval");
    seedDelivery(at.tasks, at.taskId, {
      mergeAuthorization: { ...approval, approvedHead: "9f1e2d3c4b5a69788796a5b4c3d2e1f0a9b8c7d6" },
    });
    const answer = await at.call({ id: "merge-meter" });
    expect(answer).toContain("Showed the merge card from story revision 1");
    expect(at.approval()).toMatchObject({ status: "superseded" });
  });

  it("leaves the approval standing when another of the task's cards closes", async () => {
    const at = await clicked();
    await at.specs[0]?.onCard?.({
      title: "Keep the old readings?",
      body: "<p>Old readings are kept for a month.</p>",
      actions: [
        { id: "keep", label: "Keep them", default: true },
        { id: "drop", label: "Drop them" },
      ],
      id: "old-readings",
    });
    await tick();
    const other = at.cards().find((entry) => entry.title === "Keep the old readings?") as Card;
    await at.specs[0]?.onCloseCard?.({
      cardId: other.id,
      reason: "The readings question is settled.",
    });
    await tick();
    expect(at.approval()?.status).toBe("standing");
  });
});

/** The merges a card offers, and its Merge anyway. */
const merges = (card: Card | undefined) =>
  (card?.actions ?? []).filter((action) => mergeEffectOf(action) !== undefined);

const heard = (crewmate: ReturnType<typeof fakeCrewmate>) =>
  [...crewmate.promptCalls, ...crewmate.steer.mock.calls.map((call) => String(call[0]))].join("\n");

// INF-4031 (captain: "ideally, i should never be able to see an outdated card
// at all. if a newer version is up, the card should be showing the newer
// version"): the replay of INF-3930, whose card stayed at its first story
// for nine minutes after a push and refused every click.
describe("a merge card behind its change (INF-4031)", () => {
  async function pushedPast(id = "merge-meter") {
    const at = await ready();
    await at.call({ id });
    await tick();
    const shown = at.cards().find((entry) => entry.title === "The meter reads true") as Card;
    seedDelivery(at.tasks, at.taskId, { headSha: PUSHED, prNumber: 7, ci: "pending" });
    await tick();
    return { ...at, cardId: shown.id, choices: shown.actions.map((action) => action.id) };
  }

  it("removes the Merge button on a push, says why, and wakes the crewmate once", async () => {
    const at = await pushedPast();
    const held = at.cards().find((entry) => entry.id === at.cardId);
    expect(merges(held)).toEqual([]);
    expect(held?.body).toContain(MERGE_HELD_MARK);
    expect(held?.body).toContain("A newer version was pushed after this card went up.");
    // Every other choice stays, with the app's Decline now that no merge is
    // the card's own way out, and the strip still follows the record.
    expect(held?.actions.map((action) => action.id)).toEqual([
      ...at.choices.filter((id) => id !== "merge"),
      DECLINE_ACTION_ID,
    ]);
    expect(held?.body).toContain("data-facts");
    expect(heard(at.crewmate)).toContain(
      `Your merge card ${at.cardId} shows ${HEAD.slice(0, 7)}, and the pull request is at ${PUSHED.slice(0, 7)} now.`,
    );
    // Another task change at the same version wakes no one again.
    seedDelivery(at.tasks, at.taskId, { ci: "green" });
    await tick();
    expect(heard(at.crewmate).split("Your merge card").length - 1).toBe(1);
  });

  it("redraws the same card once a story is published at the new version, and keeps the click", async () => {
    const at = await pushedPast();
    at.publish(2, PUSHED);
    await tick();
    await tick();
    const redrawn = at.cards().filter((entry) => entry.title === "The meter reads true");
    expect(redrawn.map((entry) => entry.id)).toEqual([at.cardId]);
    expect(merges(redrawn[0])).toHaveLength(1);
    expect(redrawn[0]?.body).not.toContain(MERGE_HELD_MARK);
    expect(at.completionPresentation).toHaveBeenLastCalledWith(at.taskId, 2);
    expect(at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1)).toMatchObject({
      cardId: at.cardId,
      headSha: PUSHED,
      presentationRevision: 2,
    });
    at.crewmate.finishPrompt();
    await tick();
    expect(() => at.supervisor.cardActions.act(at.cardId, "merge")).not.toThrow();
    expect(at.cardStore.chosenAction(at.cardId)).toBe("merge");
  });

  it("redraws a card under an id starting card- as the task's own", async () => {
    const at = await pushedPast("card-cursor-merge");
    expect(at.cardId).toBe(`card-${at.taskId}-card-cursor-merge`);
    at.publish(2, PUSHED);
    await tick();
    await tick();
    const redrawn = at.cards().filter((entry) => entry.title === "The meter reads true");
    expect(redrawn.map((entry) => entry.id)).toEqual([at.cardId]);
    expect(merges(redrawn[0])).toHaveLength(1);
    expect(redrawn[0]?.body).not.toContain(MERGE_HELD_MARK);
    expect(at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1)).toMatchObject({
      cardId: at.cardId,
      headSha: PUSHED,
      presentationRevision: 2,
    });
  });

  it("redraws only once a story saved at the new version is confirmed published in a later write", async () => {
    const at = await pushedPast();
    at.crewmate.finishPrompt();
    await tick();
    const wakes = () => heard(at.crewmate).split("Your merge card").length - 1;
    const before = wakes();
    const confirm = at.publish(2, PUSHED, true);
    await tick();
    await tick();
    // The first write saves the revision while its publication is still
    // being sent: the card stays held, and no one is woken again.
    expect(merges(at.cards().find((entry) => entry.id === at.cardId))).toEqual([]);
    expect(at.completionPresentation).not.toHaveBeenCalledWith(at.taskId, 2);
    expect(wakes()).toBe(before);
    confirm?.();
    await tick();
    await tick();
    const redrawn = at.cards().find((entry) => entry.id === at.cardId);
    expect(merges(redrawn)).toHaveLength(1);
    expect(redrawn?.body).not.toContain(MERGE_HELD_MARK);
    expect(at.completionPresentation).toHaveBeenLastCalledWith(at.taskId, 2);
  });

  it("revises the held card in place while the checks at the new version still run", async () => {
    // The crewmate works in the turn the held card woke it for.
    const at = await pushedPast();
    at.setChecks("pending");
    // The app's own redraw is not what brings the card current here.
    const redraw = vi.spyOn(at.supervisor.crewmateCards, "redrawBehind").mockReturnValue(true);
    at.publish(2, PUSHED);
    await tick();
    redraw.mockRestore();
    expect(merges(at.cards().find((entry) => entry.id === at.cardId))).toEqual([]);
    // The crewmate's emit_card at the new version: while the checks run,
    // only a revision of the open merge card goes up, and the held card is
    // that card.
    await at.specs[0]?.onCard?.({
      id: "merge-meter",
      title: "The meter reads true",
      body: "",
      presentationRevision: 2,
      actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "close" } }],
      requiredActions: [],
    });
    await tick();
    at.crewmate.finishPrompt();
    await tick();
    const shown = at.cards().filter((entry) => entry.title === "The meter reads true");
    expect(shown.map((entry) => entry.id)).toEqual([at.cardId]);
    expect(merges(shown[0])).toHaveLength(1);
    expect(shown[0]?.body).not.toContain(MERGE_HELD_MARK);
    expect(at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1)).toMatchObject({
      cardId: at.cardId,
      headSha: PUSHED,
      presentationRevision: 2,
    });
  });

  it("refuses a merge click on a card with no offer while the change has a story", async () => {
    const at = await ready();
    await at.call({ id: "merge-meter" });
    await tick();
    at.crewmate.finishPrompt();
    await tick();
    const shown = at.cards().find((entry) => entry.title === "The meter reads true") as Card;
    seedDelivery(at.tasks, at.taskId, { completionOffers: [] });
    expect(() => at.supervisor.cardActions.act(shown.id, "merge")).toThrow(
      "This action changed or still waits for other work.",
    );
    expect(at.cardStore.chosenAction(shown.id)).toBeUndefined();
  });

  it("strips the held line and mark from words an author wrote, restoring no action", async () => {
    const at = await ready();
    const merge = {
      id: "merge",
      label: "Merge",
      default: true,
      effect: { kind: "merge" as const, after: "close" as const },
    };
    await at.specs[0]?.onCard?.({
      title: "A note",
      body: `${heldLine("pushed", [merge])}<p ${MERGE_HELD_MARK}="x">The meter reads true.</p>`,
      actions: [],
      requiredActions: [],
    });
    await tick();
    const note = at.cards().find((entry) => entry.title === "A note");
    expect(note?.body).not.toContain(MERGE_HELD_MARK);
    expect(note?.body).not.toContain("A newer version was pushed after this card went up.");
    expect(note?.body).toContain("The meter reads true.");
    seedDelivery(at.tasks, at.taskId, { ci: "pending" });
    await tick();
    expect(merges(at.cards().find((entry) => entry.title === "A note"))).toEqual([]);
  });

  // `at.cards()` is what the captain sees: the stage's broadcast.
  it("brings the redraw to the captain at once while its crewmate is idle", async () => {
    const at = await pushedPast();
    at.crewmate.finishPrompt();
    await tick();
    at.publish(2, PUSHED);
    await tick();
    await tick();
    const shown = at.cards().find((entry) => entry.id === at.cardId);
    expect(merges(shown)).toHaveLength(1);
    expect(shown?.body).not.toContain(MERGE_HELD_MARK);
  });

  // INF-17075 (captain: a held merge card's task "should not be treated as
  // "waiting on you" because when i open the card it shows "merge will come
  // back later" and there's nothing i can do"): only the newer card the crew
  // brings asks them, so until then the work is not paused on them.
  it("reads the work as paused on no decision while its Merge is held, and on the captain's once it is back", async () => {
    const at = await pushedPast();
    at.crewmate.finishPrompt();
    await tick();
    const posture = () => at.supervisor.postures.workPosture(at.tasks.get(at.taskId) as TaskRecord);
    expect(merges(at.cards().find((entry) => entry.id === at.cardId))).toEqual([]);
    expect(posture()).toEqual({ state: "idle", reason: "inactive" });
    at.publish(2, PUSHED);
    await tick();
    await tick();
    expect(merges(at.cards().find((entry) => entry.id === at.cardId))).toHaveLength(1);
    expect(posture()).toEqual({ state: "idle", reason: "captain" });
  });

  it("wakes the crewmate when the story's publication at the new version is uncertain", async () => {
    const at = await pushedPast();
    at.crewmate.finishPrompt();
    await tick();
    const wakes = () => heard(at.crewmate).split("Your merge card").length - 1;
    const before = wakes();
    at.publish(2, PUSHED, true);
    await tick();
    expect(wakes()).toBe(before);
    at.tasks.delivery.updateChangePresentation(at.taskId, (current) => {
      const saved = current as NonNullable<typeof current>;
      const sent = saved.publication as NonNullable<typeof saved.publication>;
      return { ...saved, publication: { ...sent, state: "uncertain" } };
    });
    await tick();
    await tick();
    expect(wakes()).toBe(before + 1);
    expect(merges(at.cards().find((entry) => entry.id === at.cardId))).toEqual([]);
  });

  it("leaves the card to the crewmate's own show_merge_card while it runs", async () => {
    const at = await pushedPast();
    at.mergeCardSteps.mockImplementationOnce(async () => {
      at.publish(2, PUSHED);
      await tick();
      await tick();
      return {
        did: ["Published the story on #7 and read it back."],
        ready: { revision: 2, title: "The meter reads true", head: PUSHED },
      };
    });
    const write = vi.spyOn(at.supervisor.crewmateCards, "crewmateCardWrite");
    const answer = await at.call({
      id: "merge-meter",
      reply: "This shows the pushed version now.",
    });
    await tick();
    expect(answer).toContain("Showed the merge card from story revision 2");
    // One write, the call's own with its reply: the app's redraw kept out of it.
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[1]).toMatchObject({ reply: "This shows the pushed version now." });
    at.crewmate.finishPrompt();
    await tick();
    const shown = at.cards().find((entry) => entry.id === at.cardId);
    expect(merges(shown)).toHaveLength(1);
  });

  it("lets its crewmate's story calls wait for the app's redraw instead of refusing them", async () => {
    const at = await pushedPast();
    // The redraw holds the task's story operation, which refuses a second
    // one as ChangePresentations does, until the test lets it finish.
    const busy = "A story operation is already in progress for this task.";
    let holding = false;
    let release = () => {};
    const presented = at.completionPresentation.getMockImplementation();
    at.completionPresentation.mockImplementationOnce(async (taskId, revision) => {
      holding = true;
      await new Promise<void>((done) => {
        release = done;
      });
      holding = false;
      return (presented as NonNullable<typeof presented>)(taskId, revision);
    });
    const refusing = async () => {
      if (holding) throw new Error(busy);
      return "Opened #7.";
    };
    at.openChange.mockImplementation(refusing);
    at.prepareChange.mockImplementation(async () => {
      if (holding) throw new Error(busy);
      return "Prepared presentation 2.";
    });
    at.mergeCardSteps.mockImplementationOnce(async () => {
      if (holding) throw new Error(busy);
      return {
        did: ["Published the story on #7 and read it back."],
        ready: { revision: 2, title: "The meter reads true", head: PUSHED },
      };
    });
    at.publish(2, PUSHED);
    await tick();
    await tick();
    expect(holding).toBe(true);
    const presentedSoFar = at.completionPresentation.mock.calls.length;
    const prepared = at.specs[0]?.onPrepareChange?.(
      {} as Parameters<NonNullable<(typeof at.specs)[0]["onPrepareChange"]>>[0],
    );
    const opened = at.specs[0]?.onOpenChange?.({ title: "The meter reads true", presentation: 2 });
    const emitted = at.specs[0]?.onCard?.({
      id: "merge-meter",
      title: "The meter reads true",
      body: "",
      presentationRevision: 2,
      actions: [{ id: "merge", default: true, effect: { kind: "merge", after: "close" } }],
    });
    const shown = at.call({ id: "merge-meter" });
    await tick();
    expect(at.prepareChange).not.toHaveBeenCalled();
    expect(at.openChange).not.toHaveBeenCalled();
    expect(at.completionPresentation).toHaveBeenCalledTimes(presentedSoFar);
    expect(at.mergeCardSteps).toHaveBeenCalledTimes(1);
    release();
    await expect(prepared).resolves.toBe("Prepared presentation 2.");
    await expect(opened).resolves.toBe("Opened #7.");
    expect(JSON.stringify(await emitted)).not.toContain(busy);
    const answer = await shown;
    expect(at.completionPresentation).toHaveBeenCalledTimes(presentedSoFar + 2);
    expect(answer).not.toContain(busy);
    expect(answer).toContain("story revision 2");
    at.crewmate.finishPrompt();
    await tick();
    const current = at.cards().filter((entry) => entry.title === "The meter reads true");
    expect(current.map((entry) => entry.id)).toEqual([at.cardId]);
    expect(merges(current[0])).toHaveLength(1);
  });

  it("revises the open card when show_merge_card names a new id", async () => {
    const at = await pushedPast();
    at.publish(2, PUSHED);
    const answer = await at.call({ id: "merge-meter-4" });
    await tick();
    expect(answer).toContain(
      "Your open merge card is merge-meter, so this revises it instead of putting up merge-meter-4.",
    );
    const shown = at.cards().filter((entry) => entry.title === "The meter reads true");
    expect(shown.map((entry) => entry.id)).toEqual([at.cardId]);
  });

  it("names the new version when a click comes before the card is held", async () => {
    const at = await ready();
    await at.call({ id: "merge-meter" });
    await tick();
    at.crewmate.finishPrompt();
    await tick();
    const shown = at.cards().find((entry) => entry.title === "The meter reads true") as Card;
    // The click lands between the push and the pass that holds the card.
    const pass = vi.spyOn(at.supervisor.cards, "refreshSettleFacts").mockImplementation(() => {});
    seedDelivery(at.tasks, at.taskId, { headSha: PUSHED, prNumber: 7, ci: "pending" });
    pass.mockRestore();
    expect(() => at.supervisor.cardActions.act(shown.id, "merge")).toThrow(
      `A newer version, ${PUSHED.slice(0, 7)}, was pushed after this card went up, so I did not merge. The card now shows it.`,
    );
    expect(merges(at.cards().find((entry) => entry.id === shown.id))).toEqual([]);
  });

  // INF-5442 behavior 4: a merge card an earlier version put up saved its
  // offer with no destination. After the update, with its crewmate's
  // conversation let go, the app woke the crewmate saying another pull
  // request had become the task's current change, though the pull request,
  // its version and its branch had not moved.
  it("says an earlier version showed a card whose offer names no destination, never that another pull request became current", async () => {
    const at = await ready("green", true);
    await at.call({ id: "merge-meter" });
    await tick();
    at.crewmate.finishPrompt();
    await tick();
    const cardId = at.cards().find((entry) => entry.title === "The meter reads true")?.id ?? "";
    const offer = at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1);
    expect(offer?.destination).toBeDefined();
    expect(await at.supervisor.sessions.releaseConversation(at.taskId)).toBe(true);
    const wakes: unknown[] = [];
    vi.spyOn(at.supervisor.steer, "steerInternal").mockImplementation(async (_id, wake) => {
      wakes.push(wake);
      return "steered" as never;
    });
    // The same offer as the earlier version saved it, with no destination.
    const { destination: _none, ...asSavedEarlier } = offer as NonNullable<typeof offer>;
    seedDelivery(at.tasks, at.taskId, { completionOffers: [asSavedEarlier] });
    await tick();
    await tick();
    const held = at.cards().find((entry) => entry.id === cardId);
    expect(merges(held)).toEqual([]);
    expect(held?.body).toContain("An earlier version of Infinitary showed this card.");
    expect(held?.body).not.toContain("Another pull request");
    const said = wakes.map((wake) => renderWake(wake as never));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(
      `Your merge card ${cardId} was put up by an earlier version of Infinitary`,
    );
    expect(said[0]).not.toContain("another pull request");
  });

  it("drops a follow-up row from the open card once that task closes", async () => {
    const at = await ready();
    at.specs[0]?.onFollowup?.({ title: "Flaky meter test", goal: "g", why: "w" });
    await at.call({ id: "merge-meter" });
    await tick();
    const shown = () => at.cards().find((entry) => entry.title === "The meter reads true");
    expect(shown()?.body).toContain("Flaky meter test");
    const filed = at.tasks.graph.discoveredFrom(at.taskId)[0];
    at.tasks.close(filed?.id ?? "", { status: "done", reason: "finished", actor: "host" });
    await tick();
    expect(shown()?.body).not.toContain("Filed while working on this");
    expect(merges(shown())).toHaveLength(1);
  });
});

describe("the merge question's answer on a merge card the captain clicks", () => {
  // The captain's ask: "when the decision model can't figure out, we should
  // simply not say anything" instead of a line that is almost useless to them.
  const direction = {
    id: "d-meter-tests",
    text: "In meter, a pull request that changes only tests merges on its own once all checks pass.",
    revision: 1,
    origin: "captain-turn" as const,
    heard: { from: "turn" as const },
    scope: "meter",
  };
  const asked = (
    directions: (typeof direction)[],
    {
      words,
      merge = { value: "unsure", outcome: "abstained" },
    }: { words?: MergeWords; merge?: Pick<DecisionAnswer, "value" | "outcome"> } = {},
  ) => {
    const decide = vi.fn<EventScreenModels["decide"]>(async (_caller, _state, questions) => {
      const readings = readingsNone(questions, words);
      if (readings) return readings;
      const serving = nativeServing(questions, "meter-decision-model");
      return { merge: { ...merge, version: serving.versions.merge ?? "" } };
    });
    const extras: Pick<SetupExtras, "mergeDecision" | "copiesOf"> = {
      mergeDecision: (db) => ({
        models: { allowsUse: () => true, switchMark: () => 0, decide },
        ledger: new DecisionStore(db),
        words: () => "Share the meter fix",
        directions: () => directions,
      }),
      copiesOf: () =>
        ({
          fileStats: async () => [
            { path: "src/meter/reading.ts", status: "M", added: 4, deleted: 2 },
            { path: "src/meter/reading.test.ts", status: "M", added: 18, deleted: 0 },
          ],
        }) as unknown as ComputerCopiesSide,
    };
    return { decide, extras };
  };
  const shown = async (
    directions: (typeof direction)[],
    says: Parameters<typeof asked>[1] = {},
    projectMerges = false,
  ) => {
    const { decide, extras } = asked(directions, says);
    const at = await ready("green", true, extras);
    if (projectMerges) {
      at.repos.configure("meter", { autonomy: true });
      vi.spyOn(at.supervisor.facts, "taskAutonomy").mockReturnValue(true);
    }
    await at.call({ id: "merge-meter" });
    await tick();
    const now = () => at.cards().find((entry) => entry.title === "The meter reads true");
    const card = now();
    const activity = at.tasks
      .timeline(at.taskId)
      .filter((event) => event.data?.mergeDecision !== undefined)
      .map((event) => event.text);
    return { at, now, body: card?.body ?? "", activity, decide };
  };

  /** The card's own blocks in reading order, without the app's facts that follow them. */
  const blocks = (body = "") =>
    parseDocument(splitSettleFacts(body)?.body ?? "")
      .children.map((node) => DomUtils.textContent(node).trim())
      .filter(Boolean);

  it("adds no line when the decision model cannot tell, while Activity keeps its answer", async () => {
    const { body, activity, decide } = await shown([direction]);
    expect(mergeAsks(decide)).toBe(1);
    expect(activity).toEqual([
      "Version 5ca2d466ee21: The decision model could not tell whether a direction covers this merge.",
    ]);
    expect(body).toContain("The meter reads the true value.");
    expect(body).not.toContain("could not tell");
  });

  it("still says so when no standing direction covers the merge", async () => {
    const { body, decide } = await shown([]);
    expect(decide).not.toHaveBeenCalled();
    expect(body).toContain("No standing direction covers this merge.");
    expect(blocks(body).at(-1)).toBe("No standing direction covers this merge.");
  });

  // The card is itself the asking, so it opens with the change, never with why it asks.
  it.each([
    [
      "a direction leaves it to them",
      { merge: { value: `ask:d:${direction.id}`, outcome: "answered" } },
      false,
      "Your direction d:d-meter-tests leaves this merge to you.",
    ],
    [
      "a direction may forbid it in a project that merges by itself",
      { words: "bans-some", merge: { value: "unsure", outcome: "answered" } },
      true,
      "The decision model could not tell whether your direction d:d-meter-tests forbids this merge, so this merge asks you.",
    ],
  ] as const)("ends with why the merge asks when %s", async (_why, says, projectMerges, line) => {
    const { body } = await shown([direction], says, projectMerges);
    const read = blocks(body);
    expect(read.length).toBeGreaterThan(1);
    expect(read.at(-1)).toBe(line);
    expect(read.filter((block) => block.includes(line))).toHaveLength(1);
  });

  it("keeps the line that says why Merge is gone at the top", async () => {
    const { at, now } = await shown([]);
    seedDelivery(at.tasks, at.taskId, { headSha: PUSHED, prNumber: 7, ci: "pending" });
    await tick();
    const read = blocks(now()?.body);
    expect(read[0]).toContain("A newer version was pushed after this card went up.");
    expect(read.at(-1)).toBe("No standing direction covers this merge.");
  });
});

describe("a merge the app took under a direction when the directions change", () => {
  // INF-14302: recording one unrelated direction ended every waiting merge a
  // direction had approved, with words that said the direction no longer
  // approved it. The captain's ask: ask the merge question again at the same
  // version, and when an approval does end, say what changed.
  it("offers the pushed version to the captain without asking a covering merge direction", async () => {
    const { at, decide, activity, approval, answer } = await offerUnderDirection([], true);
    expect(answer).toContain("Showed the merge card");
    expect(decide).not.toHaveBeenCalled();
    expect(activity()).toEqual([]);
    expect(approval()).toBeUndefined();
    const card = at.cards().find((entry) => entry.title === "The meter reads true");
    expect(card?.actions.some((action) => action.effect?.kind === "merge")).toBe(true);
    expect(at.tasks.get(at.taskId)?.delivery?.completionOffers?.at(-1)).toMatchObject({
      prNumber: 7,
      headSha: HEAD,
      afterDraft: "review-only",
    });
  });

  it("asks again at the same version once a direction is added, and the approval stands on the new answer", async () => {
    const { at, directions, decide, approval, activity } = await offerUnderDirection([
      "merge:d:d-meter-tests",
    ]);
    const first = approval();
    expect(first).toMatchObject({ status: "standing", issuer: "direction" });
    await endTurn(at.crewmate, at.taskId);
    directions.push(SWEEP_DIRECTION);
    at.supervisor.settling.kept.directionsChanged();
    await tick();
    expect(mergeAsks(decide)).toBe(2);
    expect(activity()).toEqual([
      `Version 5ca2d466ee21: Under your direction d:d-meter-tests: “${TEST_DIRECTION.text}”`,
      `Version 5ca2d466ee21: Under your direction d:d-meter-tests: “${TEST_DIRECTION.text}”`,
    ]);
    expect(approval()?.status).not.toBe("invalidated");
    expect(approval()?.id).toBe(first?.id);
    expect(approval()?.direction?.id).toBe("d-meter-tests");
    expect(approval()?.direction?.row).toBeGreaterThan(first?.direction?.row ?? Infinity);
  });

  it("ends the approval naming the added direction and the new answer when asking again cannot tell", async () => {
    const { at, directions, decide, approval } = await offerUnderDirection(["unsure"]);
    await endTurn(at.crewmate, at.taskId);
    directions.push(SWEEP_DIRECTION);
    await at.supervisor.settling.kept.runMergeAuthorization(at.taskId);
    await tick();
    expect(mergeAsks(decide)).toBe(2);
    expect(approval()).toMatchObject({
      status: "invalidated",
      reason:
        "direction d:d-meter-sweep was added, and read again at this version, the decision model could not tell whether a direction covers this merge",
    });
  });

  // INF-17450: a new version ended the kept approval, and the crewmate's next
  // report put the note on the stack minutes before the direction approved that
  // version, so the captain closed a note whose merge was still to come.
  describe("its story note while a newer version waits for the direction's approval (INF-17450)", () => {
    it("stays off the stack through the crewmate's turns until the merge, and shows once", async () => {
      const h = await approvedThenPushed(["merge:d:d-meter-tests"]);
      h.push();
      await h.run();
      expect(h.approval()).toMatchObject({
        status: "invalidated",
        reason: "the direction no longer approves this version",
      });
      await h.turn();
      expect(h.place()).toEqual(FOR_MERGE);

      await h.turn(h.offerPushed);
      expect(h.approval()).toMatchObject({ status: "standing", approvedHead: PUSHED });
      expect(h.place()).toEqual(FOR_MERGE);
      expect(h.raised()).toEqual([]);

      await h.mergeNow();
      expect(h.at.tasks.get(h.at.taskId)).toMatchObject({ status: "done", closedReason: "merged" });
      expect(h.place()).toEqual({ place: "on_stack" });
      expect(h.raised()).toEqual([h.noteId]);
    });

    it("is revised in place when the crewmate offers the newer version under another id", async () => {
      const h = await approvedThenPushed(["merge:d:d-meter-tests"]);
      h.push();
      await h.run();
      expect(await h.turn(() => h.offerPushed("merge-meter-2"))).toContain(
        "Your open merge card is merge-meter, so this revises it instead of putting up merge-meter-2.",
      );
      expect(h.place()).toEqual(FOR_MERGE);
      await h.mergeNow();
      expect(h.raised()).toEqual([h.noteId]);
    });

    it("stays off the stack when the app starts again before the newer version is offered", async () => {
      const h = await approvedThenPushed([]);
      h.push();
      await h.run();
      const { db, paths, workspace, supervisor } = h.at;
      supervisor.disposeAll();
      // The project asks before merging here too, as `ready` sets the first launch.
      const autonomy = vi.spyOn(CrewFacts.prototype, "taskAutonomy").mockReturnValue(false);
      const restarted = reboot(
        { db, paths, workspace },
        vi.fn(async () => fakeCrewmate()),
        { mergeDecision: h.mergeDecision(db) },
      );
      try {
        await tick();
        expect(restarted.cards.place(h.noteId)).toEqual(FOR_MERGE);
      } finally {
        restarted.disposeAll();
        autonomy.mockRestore();
      }
    });

    /**
     * Formal verification, bounded: the rule in docs/card-authoring.md, "Work that closed
     * without the captain's click". While its task is open, the note of a change a standing
     * direction approved stays off the stack exactly while that approval stands, or, once a
     * newer version ended it, while that direction is still in force and no merge card for
     * that version is up; in every other case the note, or the merge card that takes its
     * place, reaches the captain at the crewmate's next turn end. Each case is one way the
     * approval ended with one thing that changed before or after that end, or one answer to
     * the newer version's merge card. The expected place is typed from the rule.
     */
    const ends = ["a newer version", "another answer at its version", "a withdrawal"] as const;
    const unanswered = ends.flatMap((end) =>
      NOTE_CHANGES.flatMap((change) =>
        (change === "nothing" ? (["after"] as const) : (["before", "after"] as const)).map(
          (when) => ({
            end,
            change,
            when,
            held:
              end === "a newer version" &&
              (change === "nothing" || change === "the direction revised in the captain's words"),
          }),
        ),
      ),
    );

    it.each(unanswered)("ended by $end, $change $when it - held $held", async (given) => {
      let use = true;
      const h = await approvedThenPushed(["unsure"], () => use);
      const { supervisor, taskId } = h.at;
      const change = () =>
        changeAfter(h, given.change, () => {
          use = false;
        });
      if (given.when === "before") change();
      if (given.end === "a newer version") h.push();
      if (given.end === "another answer at its version") h.directions.push(SWEEP_DIRECTION);
      if (given.end === "a withdrawal")
        supervisor.settling.approvals.revokeMergeAuthorization(taskId, "the captain withdrew it");
      await h.run();
      expect(["invalidated", "revoked"]).toContain(h.approval()?.status);
      if (given.when === "after") change();
      await h.turn();
      expect(h.place()).toEqual(given.held ? FOR_MERGE : { place: "on_stack" });
    });

    it.each([
      { answer: "merge:d:d-meter-tests", held: true },
      { answer: "ask:d:d-meter-tests", held: false },
      { answer: "none", held: false },
      { answer: "unsure", held: false },
    ])("$answer on the newer version's merge card - held $held", async ({ answer, held }) => {
      const h = await approvedThenPushed([answer]);
      h.push();
      await h.run();
      await h.turn(h.offerPushed);
      expect(mergeAsks(h.decide)).toBe(2);
      expect(h.place()).toEqual(held ? FOR_MERGE : { place: "on_stack" });
      expect(merges(h.at.supervisor.cards.get(h.noteId))).toHaveLength(held ? 0 : 1);
    });
  });
});

describe("a new merge card after a repair changed the work the captain approved (INF-15301)", () => {
  // The captain's ask: "why do batch repairs ask for my merge now? don't i have
  // standing direction to auto merge all batch repairs like this?" On a project
  // that asks before merging, with the merge question on, a repair that changed
  // the approved work ends the kept approval with no hold, so its new merge card
  // is asked of the standing directions (docs/delivery-rigor.md, "Ends").
  const tests = {
    id: "d-meter-tests",
    text: "In meter, a pull request that changes only tests (adds or repairs tests, never weakening, skipping or deleting one) merges on its own once all checks pass.",
    revision: 5,
    origin: "captain-turn" as const,
    heard: { from: "turn" as const },
    scope: "meter",
  };
  const APPROVED = "0b8e2f4a6c1d3e5f7a9b0c2d4e6f8a1b3c5d7e9f";
  const repairedThenOffered = async (answer: string) => {
    const decide = vi.fn<EventScreenModels["decide"]>(async (_caller, _state, questions) => {
      const readings = readingsNone(questions);
      if (readings) return readings;
      const serving = nativeServing(questions, "meter-decision-model");
      return {
        merge: {
          value: answer,
          outcome: answer === "unsure" ? "abstained" : "answered",
          version: serving.versions.merge ?? "",
        },
      };
    });
    const at = await ready("green", true, {
      mergeDecision: (db) => ({
        models: { allowsUse: () => true, switchMark: () => 0, decide },
        ledger: new DecisionStore(db),
        words: () => "Share the meter fix",
        directions: () => [tests],
      }),
      copiesOf: () =>
        ({
          fileStats: async () => [
            { path: "src/meter/reading.test.ts", status: "M", added: 18, deleted: 0 },
          ],
        }) as unknown as ComputerCopiesSide,
    });
    // The captain clicked Merge at APPROVED; the repair to HEAD waits on an
    // independent assessment, which finds that it changed the approved work.
    const assessor = seedTask(at.tasks, {
      id: "assess-meter-repair",
      title: "Assess the meter repair",
      status: "running",
      parentId: at.taskId,
    });
    seedDelivery(at.tasks, at.taskId, {
      mergeAuthorization: standingApproval({
        approvedHead: APPROVED,
        undecided: {
          fromHead: APPROVED,
          toHead: HEAD,
          newBase: "acd0b92e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c",
          impact: "unknown",
          changedPaths: [],
          evidence: "Rebuilt the batch fix on the newer main.",
          validation: "The meter test passed at the repaired version.",
          generation: 1,
          at: 1,
          assessment: { taskId: assessor.id, at: 2 },
        },
      }),
    });
    await at.supervisor["reviews"].settleRepairAssessment(
      { id: assessor.id },
      "impact: changed-work\nThe repair also dropped one of the two test edits.",
    );
    const ended = at.tasks.get(at.taskId)?.delivery?.mergeAuthorization;
    expect(ended).toMatchObject({ status: "invalidated", holds: false });
    expect(mergeHold(at.tasks.get(at.taskId)?.delivery)).toBeUndefined();
    await vi.waitFor(() =>
      expect(heard(at.crewmate)).toContain(
        "The captain's standing directions are read on your new merge card, so the app approves it once its checks pass only when the merge question names a direction of theirs that covers it; otherwise the card asks the captain.",
      ),
    );
    const reply = await at.call({ id: "merge-meter" });
    await tick();
    const card = at.cards().find((entry) => entry.title === "The meter reads true");
    return {
      reply,
      decide,
      card,
      approval: at.tasks.get(at.taskId)?.delivery?.mergeAuthorization,
    };
  };

  it("asks the merge question on the new card, and the app approves it under the captain's direction", async () => {
    const { reply, decide, card, approval } = await repairedThenOffered("merge:d:d-meter-tests");
    expect(reply).toContain("Showed the merge card");
    expect(mergeAsks(decide)).toBe(1);
    expect(approval).toMatchObject({
      status: "standing",
      issuer: "direction",
      approvedHead: HEAD,
      direction: { id: "d-meter-tests" },
    });
    expect(card?.actions.some((action) => action.effect?.kind === "merge")).toBe(false);
  });

  it("leaves the new card asking the captain when the merge question cannot tell", async () => {
    const { decide, card, approval } = await repairedThenOffered("unsure");
    expect(mergeAsks(decide)).toBe(1);
    expect(approval).toMatchObject({ status: "invalidated", approvedHead: APPROVED });
    expect(card?.actions.some((action) => action.effect?.kind === "merge")).toBe(true);
  });
});

/**
 * Formal verification, a bounded check (INF-14726): a saved-story merge card goes up only
 * when the newest story revision is bound at the version the change is at - published and
 * confirmed on its pull request, or, with nothing published, confirmed on its pushed branch -
 * whatever older binding the story record keeps beside it. A batched change opened later as
 * a pull request of its own kept its confirmation on the pushed branch beside its
 * publication, and every merge card call was refused. Each case is one combination of the
 * record's confirmation on the pushed branch, its publication and the change's version.
 */
describe("which story binding lets a saved-story merge card up (INF-14726)", () => {
  /** The version an older story revision was bound at. */
  const EARLIER = "ab0b7e9c3f5d2e8a1b4c6d9e0f2a3b5c7d8e9f01";
  const bound = (story: ChangePresentation, state: "confirmed" | "sending" = "confirmed") => {
    const region = presentationMarkdown(story, new Map(), "passed");
    return {
      revision: story.revision,
      head: story.head,
      state,
      region,
      regionHash: createHash("sha256").update(region).digest("hex"),
      contentHash: presentationContentHash(story),
      number: 7,
    };
  };
  const completions = ["none", "newest", "older"] as const;
  const publications = ["none", "newest", "older", "newest still sending"] as const;
  const versions = ["the story's", "moved past it"] as const;
  const cases = completions.flatMap((completion) =>
    publications.flatMap((publication) =>
      versions.map((version) => ({
        completion,
        publication,
        version,
        shows:
          version === "the story's" &&
          (publication === "newest" || (publication === "none" && completion === "newest")),
      })),
    ),
  );

  it.each(cases)(
    "confirmed on the branch: $completion, published: $publication, change at $version - shows $shows",
    async ({ completion, publication, version, shows }) => {
      const at = await ready();
      at.publish(2, HEAD);
      const newest = at.tasks.delivery.changePresentation(at.taskId)?.revisions.at(-1);
      if (!newest) throw new Error("No story revision 2");
      const older = { ...newest, revision: 1, head: EARLIER };
      at.tasks.delivery.updateChangePresentation(at.taskId, () => ({
        revisions: [older, newest],
        receipts: [],
        ...(completion === "none"
          ? {}
          : {
              completion: {
                revision: completion === "newest" ? 2 : 1,
                head: completion === "newest" ? HEAD : EARLIER,
                contentHash: presentationContentHash(completion === "newest" ? newest : older),
              },
            }),
        ...(publication === "newest"
          ? { publication: bound(newest), published: bound(newest) }
          : {}),
        ...(publication === "older" ? { publication: bound(older), published: bound(older) } : {}),
        ...(publication === "newest still sending"
          ? { publication: bound(newest, "sending"), published: bound(older) }
          : {}),
      }));
      seedDelivery(at.tasks, at.taskId, { headSha: version === "the story's" ? HEAD : PUSHED });
      const answer = await at.call(
        { id: "merge-meter" },
        { did: [], ready: { revision: 2, title: "The meter reads true", head: HEAD } },
      );
      await tick();
      const card = at.cards().find((entry) => entry.title === "The meter reads true");
      if (shows) {
        expect(answer).toContain("Showed the merge card from story revision 2");
        expect(merges(card)).toHaveLength(1);
      } else {
        expect(answer).not.toContain("Showed the merge card");
        expect(answer).toContain("Missing (card):");
        expect(card).toBeUndefined();
      }
    },
  );
});
