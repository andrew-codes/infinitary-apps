import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  reboot,
  tick,
} from "../../../tests/helpers/crewHarness";
import { APPROVED, approved, cleanFacts, REPAIRED } from "../../../tests/helpers/crewHarnessGit";
import { unconfirmedMerge } from "../forge";
import { TaskService } from "../tasks/taskService";
import { createChangeDelivery } from "./changeDelivery";

// Integration budget (docs/test-cohorts.md): 50 sequences, each on a fresh kept merge fixture,
// fastest of three Mac runs 7.3 s on a loaded host; five times is 40 s. The 98 sequences with
// GitHub's reference took 15.8 s at the fastest of three on a loaded Mac; five times is 80 s.

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

// Intent: outside issue #1941's follow-up for one change's merge, outside a batch. GitHub took
// the background merge (202) and every read of its result failed with its 502, so the merge it
// took may still land; the GitHub forge answers that as `unconfirmedMerge`. The rule, in
// one sentence: a merge of one change under the captain's kept approval that the host took and
// did not confirm is never sent again at that version, whatever happens before each later run
// of the approval, until its pull request reads merged or closed.
//
// Bounded check: every sequence of two events below, for the task's own pull request and for
// one named by its number, run on the real settle owners over the GitHub stand-in.
//
// With GitHub's own id for the merge it took kept (`MergeAnswer.unconfirmed.mergeTask`), its
// result, read later, may say that merge failed. The rule then reads: such a merge is
// never sent again at its version until GitHub says the merge it took failed, and once GitHub
// says so while the pull request reads open at that version, it is sent again once. A result
// GitHub no longer keeps (it keeps one 24 hours after its last update) says nothing more: the
// reference is dropped, so a later word is never read and the wait stands.
//
// A bounded check rather than a spec check, though the rule is about orders of events: with one
// approval, one host and seven events, every order up to two later runs is few enough to run on
// the real settle code itself, which a spec of the design would only reach through replay tests.

/** GitHub's words for a merge it took whose result could not be read, as its forge says them. */
const UNREAD =
  "GitHub took the merge and its result could not be read: GitHub answered 502 to GET /repos/o/r/pulls/7/merge-async/0b9f7d3a-52c1-4e8b-9a6d-1f4c2e7b8a90: Server Error";

/** GitHub's own reference to the merge it took, as its forge keeps it: the pull request and GitHub's id. */
const REFERENCE = "7/0b9f7d3a-52c1-4e8b-9a6d-1f4c2e7b8a90";
/** GitHub's words once its result says that merge failed, as its forge says them. */
const FAILED = "GitHub did not merge #7: Merge failed due to an internal error. Please try again.";

/** What happens before each later run of the approval. */
const EVENTS = [
  "nothing",
  "the app restarts",
  "GitHub cannot be read",
  "a push moves the pull request to another version",
  "its merge lands",
] as const;
/** With GitHub's reference kept, its result can also say the merge failed, or be gone. */
const REFERENCED_EVENTS = [
  ...EVENTS,
  "GitHub says the merge it took failed",
  "GitHub no longer keeps the merge's result",
] as const;
type Event = (typeof REFERENCED_EVENTS)[number];

/** Every sequence of `length` events. */
function sequences(length: number, events: readonly Event[] = EVENTS): Event[][] {
  if (length === 0) return [[]];
  return sequences(length - 1, events).flatMap((rest) => events.map((event) => [...rest, event]));
}

/**
 * How many times the rule allows and requires the merge at the approved version, the first send
 * included: once more only at the first run after GitHub said the merge failed whose read of the
 * pull request answers, finds it open and still at the approved version, unless a readable run
 * found GitHub no longer keeping the result first, which drops the reference.
 */
function allowedSends(events: readonly Event[]): number {
  let result: "running" | "failed" | "gone" = "running";
  let kept = true;
  let landed = false;
  let moved = false;
  for (const event of events) {
    if (event === "GitHub says the merge it took failed") result = "failed";
    if (event === "GitHub no longer keeps the merge's result") result = "gone";
    if (event === "its merge lands") landed = true;
    if (event === "a push moves the pull request to another version") moved = true;
    if (!kept || landed || event === "GitHub cannot be read") continue;
    if (result === "gone") kept = false;
    if (result === "failed") return moved ? 1 : 2;
  }
  return 1;
}

/** The versions the stand-in took a merge request at, after the merge card's click and each event. */
async function sentVersions(
  referenced: boolean,
  events: Event[],
  reference?: string,
  timeline?: (texts: string[]) => void,
): Promise<string[]> {
  const h = await approved({ referenced });
  const sent: string[] = [];
  const putIn = h.forge.putIn.bind(h.forge);
  h.forge.putIn = async (change, head, way, beforeSend) => {
    const before = h.forge.sends;
    try {
      return await putIn(change, head, way, beforeSend);
    } finally {
      if (h.forge.sends > before) sent.push(head);
    }
  };
  h.forge.refuse = unconfirmedMerge(UNREAD, reference);
  h.supervisor.cardActions.act(h.card.id, "merge");
  await vi.waitFor(() => expect(h.authorization()?.waiting?.on).toBe("outcome"));
  // A merge sent again from here on would go through.
  h.forge.refuse = undefined;
  h.crewmate.finishPrompt();
  await tick();
  let supervisor = h.supervisor;
  for (const event of events) {
    if (event === "the app restarts") {
      await supervisor.disposeAll();
      const tasks = new TaskService({ db: h.db, strict: true });
      // The same stand-ins as the fixture's own delivery: the checkout's origin is not a real
      // project, so a merge sent again after the restart must not try to refresh it.
      const delivery = createChangeDelivery({
        tasks,
        repos: h.repos,
        forgeFor: () => h.forge,
        validateRange: async () => {},
        lineageFacts: async () => cleanFacts,
      });
      const resumed = fakeCrewmate();
      supervisor = reboot(
        { paths: h.paths, db: h.db, workspace: h.workspace },
        vi.fn(async () => resumed),
        {
          repos: h.repos,
          tasks,
          mergePullRequest: (id, guard, beforeDispatch) =>
            delivery.merges.merge(id, guard, beforeDispatch),
          mergeReview: (id, reviewId, guard) => delivery.reviews.mergeReview(id, reviewId, guard),
          reviewGate: (id, reviewId) => delivery.reviews.reviewGate(id, reviewId),
          readPull: (id, number, mergeTask, place) =>
            delivery.merges.pullState(id, number, mergeTask, place),
        },
      );
      supervisor.setFirstmateHooks({ notifyOp: vi.fn(), retryConverse: vi.fn() });
    }
    if (event === "GitHub cannot be read") h.forge.unreadable.add(7);
    if (event === "a push moves the pull request to another version") h.forge.headSha = REPAIRED;
    if (event === "its merge lands") h.forge.merged = true;
    if (event === "GitHub says the merge it took failed")
      h.forge.failedTasks.set(REFERENCE, FAILED);
    if (event === "GitHub no longer keeps the merge's result")
      h.forge.failedTasks.set(REFERENCE, null);
    await supervisor.settling.kept.runMergeAuthorization(h.taskId);
    h.forge.unreadable.delete(7);
  }
  timeline?.(
    new TaskService({ db: h.db, strict: true }).timeline(h.taskId).map((event) => event.text),
  );
  await supervisor.disposeAll();
  return sent;
}

describe("a kept merge GitHub took and could not confirm (bounded check, #1941)", () => {
  it("is never sent again at its version, over every sequence of two later runs", async () => {
    const outcomes: string[] = [];
    let cases = 0;
    for (const referenced of [false, true])
      for (const events of sequences(2)) {
        cases++;
        const sent = await sentVersions(referenced, events);
        const again = sent.filter((head) => head === APPROVED).length;
        if (again !== 1)
          outcomes.push(
            `${referenced ? "a pull request named by its number" : "the task's own pull request"}, ${events.join(" / ")}: sent ${again} times at ${APPROVED}`,
          );
      }
    expect(cases).toBe(50);
    expect(outcomes).toEqual([]);
  }, 40_000);

  it("with GitHub's reference kept, is sent again only once GitHub says the merge it took failed, over every sequence of two later runs", async () => {
    const outcomes: string[] = [];
    let cases = 0;
    for (const referenced of [false, true])
      for (const events of sequences(2, REFERENCED_EVENTS)) {
        cases++;
        const sent = await sentVersions(referenced, events, REFERENCE);
        const allowed = allowedSends(events);
        const again = sent.filter((head) => head === APPROVED).length;
        if (again !== allowed || sent.length !== allowed)
          outcomes.push(
            `${referenced ? "a pull request named by its number" : "the task's own pull request"}, ${events.join(" / ")}: sent at ${sent.join(", ")}, where the rule allows ${allowed} at ${APPROVED}`,
          );
      }
    expect(cases).toBe(98);
    expect(outcomes).toEqual([]);
  }, 80_000);

  it("says GitHub's words once when GitHub says the merge it took failed, then sends it again", async () => {
    for (const referenced of [false, true]) {
      let texts: string[] = [];
      const sent = await sentVersions(
        referenced,
        ["GitHub says the merge it took failed", "nothing"],
        REFERENCE,
        (read) => {
          texts = read;
        },
      );
      expect(sent).toEqual([APPROVED, APPROVED]);
      expect(texts.filter((text) => text.includes(FAILED))).toEqual([
        `${FAILED} The merge it took did not go in, so the kept merge runs every check again and sends it again only where they pass.`,
      ]);
    }
  });

  it("notes once that the host would not say how the merge ended when GitHub no longer keeps its result, and reads no later word", async () => {
    for (const referenced of [false, true]) {
      let texts: string[] = [];
      const sent = await sentVersions(
        referenced,
        ["GitHub no longer keeps the merge's result", "GitHub says the merge it took failed"],
        REFERENCE,
        (read) => {
          texts = read;
        },
      );
      expect(sent).toEqual([APPROVED]);
      expect(texts.filter((text) => text.startsWith("The host would not say"))).toHaveLength(1);
      expect(texts.some((text) => text.includes(FAILED))).toBe(false);
    }
  });
});
