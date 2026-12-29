/**
 * The rule the approved plan sets for Advise on a Review finding card: the
 * press "closes, approves and files nothing", and the card it sends away is
 * back once nothing holds it. A bounded check on the real path: every
 * sequence of three steps - an Advise press, the advisor's advised or blocked
 * verdict, the advisor stopped, the reviewer revising its card, a reviewer
 * turn ending, the review closing as passed, the captain bringing the card
 * forward, the background-job bound passing - runs through the real
 * `CardActions.act`, card emit, advice start, settle, close-out, task close
 * and stage, and every shorter sequence is checked as a prefix. After each
 * step the card is open under its id and unanswered, the builder is open,
 * and nothing but advice hangs under the review. Whether Advise is offered,
 * how many ran and whether the card waits off the stack is worked out here
 * from the steps alone.
 */

import { isReviewAdvice } from "@shared/reviewAdvice";
import { describe, expect, it, vi } from "vitest";
import { endTurn, fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import {
  ADVICE_BLOCKED,
  ADVISED,
  FINDING_CARD,
  reviewedFinding,
} from "../../../tests/helpers/findingBench";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initOverflowDir } from "../overflow";
import { JOB_BOUND_MS } from "./idleLadder";

fakeCrewTimersEachTest();
initOverflowDir(scratchDir("review-advice-bounded-overflow-"));

const STEPS = [
  "press",
  "advised",
  "blocked",
  "stopped",
  "revise",
  "close-out",
  "review-closed",
  "forward",
  "bound",
] as const;
type Step = (typeof STEPS)[number];
const BOUND = 3;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

const bodyAt = (revision: number) => `${FINDING_CARD.body}<p>Revision ${revision}.</p>`;

type Expected = {
  running: boolean;
  startedAt: number | undefined;
  doneAt: number | undefined;
  started: number;
  revision: number;
  away: boolean;
  reviewOpen: boolean;
};

/** Advise is offered while no advice runs and none finished on the revision shown. */
const offered = (state: Expected) => !state.running && state.doneAt !== state.revision;

function expectedAfter(state: Expected, step: Step): Expected {
  switch (step) {
    case "press":
      return offered(state)
        ? {
            ...state,
            running: true,
            startedAt: state.revision,
            doneAt: undefined,
            started: state.started + 1,
            away: true,
          }
        : state;
    case "advised":
      // With no reviewer left to answer it, the advice is on the card at once.
      return state.running
        ? {
            ...state,
            running: false,
            doneAt: state.startedAt,
            away: state.away && state.reviewOpen,
          }
        : state;
    case "blocked":
    case "stopped":
      return state.running ? { ...state, running: false, away: false } : state;
    case "revise":
    case "close-out":
      // A closed review has no turns; an open one's end returns a card whose advice is in.
      if (!state.reviewOpen) return state;
      return {
        ...state,
        revision: step === "revise" ? state.revision + 1 : state.revision,
        away: state.away && state.running,
      };
    case "review-closed":
      return { ...state, reviewOpen: false, away: state.away && state.running };
    case "forward":
    case "bound":
      return { ...state, away: false };
  }
}

async function run(steps: readonly Step[]): Promise<void> {
  const h = await reviewedFinding({ card: { body: bodyAt(0) } });
  let state: Expected = {
    running: false,
    startedAt: undefined,
    doneAt: undefined,
    started: 0,
    revision: 0,
    away: false,
    reviewOpen: true,
  };
  for (const [index, step] of steps.entries()) {
    const at = `${steps.join(" > ")} (step ${index + 1})`;
    if (step === "press") {
      const starts = offered(state);
      // A press where Advise is not offered is the stale button a slow window could send.
      const answer = await (async () => h.press())().catch((caught: unknown) => ({
        refused: String(caught),
      }));
      expect(answer, at).toEqual(
        starts ? {} : { refused: expect.stringMatching(/not offered|not ready/) },
      );
      await tick();
      if (starts) await h.briefed();
    } else if (step === "advised" || step === "blocked") {
      if (state.running) await h.verdict(step === "advised" ? ADVISED : ADVICE_BLOCKED);
    } else if (step === "stopped") {
      const advice = h.advices().find((child) => child.status === "active");
      if (advice)
        await h.supervisor.settling.closing.closeTask(advice.id, {
          status: "dropped",
          reason: "cancelled",
          actor: "firstmate",
        });
      await tick();
    } else if (step === "review-closed") {
      if (state.reviewOpen) await h.closeReview();
    } else if (step === "forward") {
      h.supervisor.cards.showOpenCard(h.cardId);
      await tick();
    } else if (step === "bound") {
      await vi.advanceTimersByTimeAsync(JOB_BOUND_MS);
      // The shared tick's pass ends a hold whose end writes nothing.
      await h.supervisor.watch.pollCheckWatches(Date.now());
      await tick();
    } else if (state.reviewOpen) {
      // The reviewer works in a turn of its own: the one the advice started, or one started here.
      await h.supervisor.steer.steerCrewmate(h.reviewId, "Read the card again.", "firstmate");
      await tick();
      if (step === "revise") await h.emit({ ...FINDING_CARD, body: bodyAt(state.revision + 1) });
      await endTurn(h.reviewer, h.reviewId, "Read it.");
      await tick();
    }
    state = expectedAfter(state, step);

    const card = h.shown();
    expect(card?.id, at).toBe(h.cardId);
    expect(card?.body ?? "", at).toContain(`Revision ${state.revision}.`);
    for (const id of [h.reviewId, h.builderId])
      expect(
        h.tasks.timeline(id).filter((event) => event.kind === "card_resolved"),
        at,
      ).toEqual([]);
    expect(h.tasks.get(h.builderId)?.status, at).toBe("active");
    expect(
      h.tasks.graph.children(h.reviewId).filter((child) => !isReviewAdvice(child.shape)),
      at,
    ).toEqual([]);
    expect(h.advices(), at).toHaveLength(state.started);
    expect(
      card?.actions.some((action) => action.advise),
      `${at}: offered`,
    ).toBe(offered(state));
    expect(card?.actions.find((action) => action.default)?.id, at).toBe("send");
    expect(h.stacked(), `${at}: on the stack`).toBe(!state.away);
  }
}

describe("no order of Advise presses answers the finding card, and it comes back", () => {
  // Each step is checked as it lands, so the three-step sequences check every shorter one as their prefix.
  const all = [...sequences(BOUND)];

  it(`holds for every sequence of ${BOUND} steps and its prefixes (${all.length} sequences)`, async () => {
    for (const steps of all) await run(steps);
  }, 300_000);
});
