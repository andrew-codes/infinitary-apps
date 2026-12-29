/**
 * Advise on a reviewer's Review finding card (docs/delivery-rigor.md,
 * "Advising on review findings"). The ask: "an 'advise' button on review
 * finding cards ... somewhat similar to 'critique' on plan cards. the idea
 * is to find another model to independently assess how best to handle the
 * review findings, including whether the finding is correct, whether there
 * are better options not listed, or whether the recommendation should be on a
 * different option", with the approved plan's answer that the reviewer
 * revises its card.
 */

import { readFileSync } from "node:fs";
import { DECLINE_ACTION_ID } from "@shared/cardLeave";
import { onStage } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { REVIEW_ADVICE_ACTION, REVIEW_ADVICE_SOURCE } from "@shared/reviewAdvice";
import { workPostureLabel } from "@shared/workPosture";
import { describe, expect, it, vi } from "vitest";
import {
  endTurn,
  fakeCrewTimersEachTest,
  reboot,
  SETTLE_DISCARD,
  SETTLE_MERGE,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  ADVICE_BLOCKED,
  ADVISED,
  BENCH_MODEL,
  FINDING_CARD,
  FINDING_HEAD,
  reviewedFinding,
} from "../../../tests/helpers/findingBench";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initOverflowDir } from "../overflow";
import { automaticChoice } from "./automaticChoice";
import { JOB_BOUND_MS } from "./idleLadder";
import { REVIEW_ADVICE_OPENING } from "./reviewAdviceWords";

fakeCrewTimersEachTest();
// The card an advisor reads is kept where pasted files are.
initOverflowDir(scratchDir("review-advice-overflow-"));

const offersAdvise = (card: { actions: { advise?: true }[] } | undefined) =>
  card?.actions.some((action) => action.advise) ?? false;

describe("Advise on a Review finding card", () => {
  it("is offered once, next to the default and after the card's other choices", async () => {
    const h = await reviewedFinding();
    const actions = h.shown()?.actions ?? [];
    expect(actions.map((action) => action.id)).toEqual([
      "later",
      REVIEW_ADVICE_ACTION,
      "send",
      DECLINE_ACTION_ID,
    ]);
    expect(actions.find((action) => action.advise)).toMatchObject({
      label: m.cardReviewAdvice(),
      advise: true,
    });
  });

  it("is on no first mate card, merge card or note", async () => {
    const h = await reviewedFinding();
    const blocked = h.supervisor.addFirstmateCard({
      id: "blocked-review",
      title: "The review could not read the change",
      body: "<p>Try the review again?</p>",
      actions: [
        { id: "again", label: "Try again", default: true },
        { id: "skip", label: "Leave it" },
      ],
    });
    expect(offersAdvise(h.supervisor.cards.get(blocked))).toBe(false);
    // A card on the stack keeps showing its last version until its author's turn ends.
    await h.supervisor.steer.steerCrewmate(h.reviewId, "Read the card again.", "firstmate");
    await tick();
    await h.emit({ ...FINDING_CARD, actions: [] });
    await endTurn(h.reviewer, h.reviewId, "It is a note now.");
    const note = h.supervisor.cards.snapshot().find((card) => card.id === h.cardId);
    expect(note?.actions).toEqual([]);
    h.supervisor.cards.emitCrewmateCard(
      h.builderId,
      {
        id: "tide-merge",
        title: "The board posts every tide",
        body: "<p>Ready.</p>",
        actions: [
          { id: "discard", label: "Discard", danger: true, effect: SETTLE_DISCARD },
          { id: "merge", label: "Merge", default: true, effect: SETTLE_MERGE },
        ],
      },
      "Post the tide board",
    );
    const cards = h.supervisor.cards.snapshot();
    expect(cards.filter(offersAdvise)).toEqual([]);
  });

  it("is never the choice Decide automatically takes", async () => {
    const h = await reviewedFinding();
    const card = h.shown();
    if (!card) throw new Error("no finding card");
    const choice = automaticChoice(card, {
      setting: { value: "choose", source: "task" },
      task: { status: "active", kind: "work", repoKind: "clone", unsafeDataReader: false },
      allowance: false,
      validationDecision: false,
    });
    expect(choice?.action.id).toBe("send");
  });

  it("answers nothing, sends the card away and says so in the thread, on the feed and the builder's row", async () => {
    const h = await reviewedFinding();
    expect(h.press("Is winter the only case?")).toEqual({});
    await h.briefed();
    expect(h.stacked()).toBe(false);
    expect(h.shown()?.id).toBe(h.cardId);
    expect(offersAdvise(h.shown())).toBe(false);
    expect(h.tasks.timeline(h.reviewId).filter((event) => event.kind === "card_resolved")).toEqual(
      [],
    );
    const line = m.cardReviewAdviceStartedWords({ words: "Is winter the only case?" });
    const thread = h.supervisor.cards.messages(h.cardId).filter((entry) => entry.who === "host");
    expect(thread.map((entry) => entry.text)).toEqual([line]);
    expect(
      h.tasks
        .timeline(h.builderId)
        .filter((event) => event.kind === "note" && event.data?.feedLine === true)
        .map((event) => event.text),
    ).toEqual([line]);
    const posture = h.supervisor.postures.workPosture(h.tasks.get(h.builderId) as never);
    expect(workPostureLabel(posture)).toBe(m.taskPostureAdvice({ model: BENCH_MODEL }));
  });

  it("starts one read-only child of the reviewer at the version the findings read, briefed whole", async () => {
    const h = await reviewedFinding();
    h.press("Is winter the only case?");
    const brief = await h.briefed();
    expect(h.advices()).toHaveLength(1);
    const advice = h.advices()[0];
    expect(advice?.parentId).toBe(h.reviewId);
    expect(advice?.shape).toMatchObject({
      kind: "review",
      kind_source: REVIEW_ADVICE_SOURCE,
      basis: h.builderId,
    });
    expect(advice?.intent?.constraints).toContainEqual({ kind: "read-only" });
    const copy = vi
      .mocked(h.workspace.createTaskWorktree)
      .mock.calls.find(([id]) => id === advice?.id);
    expect(copy?.[2]).toEqual({ headSha: FINDING_HEAD });
    expect(brief).toContain("post every tide on the harbor board each morning");
    expect(brief).toContain("Is winter the only case?");
    expect(brief).toContain("the board drops a day's third tide");
    expect(brief).toContain("The board posts the morning's tides.");
    expect(brief).toContain(FINDING_HEAD);
    const file =
      /Attached file review-finding-card\.html: (.+) \(the full copy/.exec(brief)?.[1] ?? "";
    expect(readFileSync(file, "utf8")).toContain("What should the board do?");
  });

  it("tells the reviewer once, and brings the card back unread at the turn that answers", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    const before = h.reviewer.promptCalls.length;
    await h.verdict();
    const told = h.reviewer.promptCalls.slice(before);
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(`${REVIEW_ADVICE_OPENING} ${h.cardId}`);
    expect(told[0]).toContain("winter-only: Post the third tide in winter (small)");
    expect(told[0]).toContain("src/board.ts:40 drops the third tide only in winter.");
    expect(h.stacked()).toBe(false);
    await endTurn(h.reviewer, h.reviewId, "Read the advice.");
    expect(h.stacked()).toBe(true);
    expect(h.shown()?.seen).toBe(false);
    expect(h.advices().map((advice) => advice.status)).toEqual(["done"]);
    expect(h.shown()?.body).toContain(
      m.cardReviewAdviceDone({
        model: BENCH_MODEL,
        findings: "1",
        correct: "0",
        picks: "1",
        options: "1",
      }),
    );
    // Advice that read this very version is not asked for again.
    expect(offersAdvise(h.shown())).toBe(false);
  });

  it("reads Advise again, and still counts what the advice said, once the reviewer revised", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    await h.verdict();
    await h.emit({ ...FINDING_CARD, body: FINDING_CARD.body.replace("first two.", "morning's.") });
    await endTurn(h.reviewer, h.reviewId, "Revised the card.");
    expect(h.shown()?.id).toBe(h.cardId);
    expect(h.shown()?.body).toContain(
      m.cardReviewAdviceDone({
        model: BENCH_MODEL,
        findings: "1",
        correct: "0",
        picks: "1",
        options: "1",
      }),
    );
    expect(h.shown()?.actions.find((action) => action.advise)?.label).toBe(
      m.cardReviewAdviceAgain(),
    );
  });

  it("comes back at once with the reason when the advisor could not read, and tells the reviewer nothing", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    const before = h.reviewer.promptCalls.length;
    await h.verdict(ADVICE_BLOCKED);
    expect(h.stacked()).toBe(true);
    expect(h.shown()?.body).toContain(
      m.cardReviewAdviceBlocked({ reason: ADVICE_BLOCKED.blocked_reason }),
    );
    expect(offersAdvise(h.shown())).toBe(true);
    expect(h.reviewer.promptCalls).toHaveLength(before);
  });

  it("shows the advice unchanged, at once, when the review closed before it was in", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    await h.closeReview();
    // The review's passing close keeps its running advice, and the card stays away for it.
    expect(h.advices().map((advice) => advice.status)).toEqual(["active"]);
    expect(h.stacked()).toBe(false);
    await h.verdict();
    expect(h.stacked()).toBe(true);
    const body = h.shown()?.body ?? "";
    expect(body).toContain(m.cardReviewAdviceBlock({ model: BENCH_MODEL }));
    expect(body).toContain(m.cardReviewAdviceFindingPartly());
    expect(body).toContain("It fixes the days the board is wrong and changes nothing else.");
    expect(body).toContain(
      m.cardReviewAdviceNewOption({ option: "Post the third tide in winter (small)" }),
    );
  });

  it("shows the advice of an earlier version too when the reviewer closed without hearing it", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    await h.emit({ ...FINDING_CARD, body: FINDING_CARD.body.replace("first two.", "morning's.") });
    await endTurn(h.reviewer, h.reviewId, "Revised the card.");
    await h.closeReview();
    await h.verdict();
    expect(h.stacked()).toBe(true);
    const body = h.shown()?.body ?? "";
    expect(body).toContain(m.cardReviewAdviceEarlier({ model: BENCH_MODEL }));
    expect(body).toContain(m.cardReviewAdviceBlock({ model: BENCH_MODEL }));
    expect(body).toContain("It fixes the days the board is wrong and changes nothing else.");
  });

  it("shows the advice that never reached its reviewer once the review closed", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    vi.spyOn(h.supervisor.steer, "steerInternal").mockRejectedValueOnce(
      new Error("no conversation"),
    );
    await h.verdict();
    expect(h.stacked()).toBe(true);
    // A card on the stack keeps showing its last version until its author's turn ends.
    await h.supervisor.steer.steerCrewmate(h.reviewId, "Read the card again.", "firstmate");
    await tick();
    await h.emit({ ...FINDING_CARD, body: FINDING_CARD.body.replace("first two.", "morning's.") });
    await endTurn(h.reviewer, h.reviewId, "Revised the card.");
    await h.closeReview();
    expect(h.shown()?.body).toContain("posts only the morning's.");
    expect(h.shown()?.body).toContain(m.cardReviewAdviceBlock({ model: BENCH_MODEL }));
  });

  it("comes back at launch with Advise when the app quit before its advice started", async () => {
    const h = await reviewedFinding();
    vi.spyOn(h.supervisor.intake, "commissionAdvice").mockReturnValue(new Promise(() => {}));
    h.press();
    await tick();
    expect(h.stacked()).toBe(false);
    h.supervisor.disposeAll();
    const again = reboot(
      h,
      vi.fn(async () => h.reviewer),
    );
    const card = again.cards.snapshot().find((entry) => entry.id === h.cardId);
    expect(card && onStage(card)).toBe(true);
    expect(card?.body).toContain(m.cardReviewAdviceStopped());
    expect(offersAdvise(card)).toBe(true);
    expect(again.postures.workPosture(h.tasks.get(h.builderId) as never).advice).toBeUndefined();
  });

  it("comes back at the two-hour bound when nothing else brings it", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    await vi.advanceTimersByTimeAsync(JOB_BOUND_MS);
    expect(h.stacked()).toBe(false);
    // The shared tick's pass ends a hold whose end writes nothing.
    await h.supervisor.watch.pollCheckWatches(Date.now());
    await tick();
    expect(h.run()?.state).toBe("running");
    expect(h.stacked()).toBe(true);
  });

  it("stops the advice when the card, opened early, is answered", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    h.supervisor.cards.showOpenCard(h.cardId);
    await tick();
    expect(h.stacked()).toBe(true);
    expect(h.shown()?.body).toContain(m.cardReviewAdviceRunning({ model: BENCH_MODEL }));
    h.supervisor.cardActions.act(h.cardId, "send", "chrome", {
      answers: [{ name: "tide", values: ["fix"], changed: true }],
    });
    await tick();
    expect(h.advices().map((advice) => advice.status)).toEqual(["dropped"]);
    expect(h.builder.promptCalls.at(-1)).toContain("Send my choice");
  });

  it("goes with the builder, whose close ends advice under a closed review too", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    await h.closeReview();
    await h.supervisor.settling.closing.closeTask(h.builderId, {
      status: "dropped",
      reason: "cancelled",
      actor: "firstmate",
    });
    await tick();
    expect(h.advices().map((advice) => advice.status)).toEqual(["dropped"]);
    expect(h.shown()).toBeUndefined();
  });

  it("starts nothing and says why when no model can take it", async () => {
    const h = await reviewedFinding();
    vi.spyOn(h.supervisor.placement, "startFindsModel").mockReturnValue(false);
    h.press();
    await tick();
    await tick();
    expect(h.advices()).toEqual([]);
    expect(h.stacked()).toBe(true);
    expect(h.shown()?.body).toContain(m.cardReviewAdviceNoModel());
  });

  it("runs on the model picked on its menu, which tags the reviewer's own", async () => {
    const placed = { provider: "fm-mock", id: BENCH_MODEL };
    const other = { provider: "fm-mock", id: "other-1" };
    const decided: (string | undefined)[] = [];
    const h = await reviewedFinding({
      extras: {
        movePick: () => placed,
        onRouteDecide: ({ shape }) => decided.push(shape.override_model_id),
        reviewerModels: [
          { ref: placed, slots: ["high"] },
          { ref: other, slots: ["high"] },
        ],
      },
    });
    const read = await h.supervisor.cardActions.reviewModels.read(h.cardId, REVIEW_ADVICE_ACTION);
    const high = read.ok ? read.levels.find((level) => level.level === "high") : undefined;
    expect(high?.models.map(({ key, tag }) => [key, tag])).toEqual([
      ["fm-mock/mock-1", "reviewed"],
      ["fm-mock/other-1", undefined],
    ]);
    decided.length = 0;
    h.press(undefined, { reviewModel: { model: "fm-mock/other-1" } });
    for (let round = 0; round < 20; round += 1) await tick();
    // The stand-in router serves one model, so the claim is that the pick is pinned by name.
    expect(decided).toContain("fm-mock/other-1");
  });

  it("records the advice against what the card recommended", async () => {
    const h = await reviewedFinding();
    h.press();
    await h.briefed();
    const [asked] = ADVISED.questions;
    await h.verdict({
      ...ADVISED,
      questions: [{ ...asked, correct: "yes", pick: "fix", new_options: [] }],
    });
    expect(h.run()?.counts).toEqual({ findings: 1, correct: 1, picks: 0, options: 0 });
  });
});
