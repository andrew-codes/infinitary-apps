import { describe, expect, it, vi } from "vitest";
import {
  approveFork,
  type ForkCard,
  HEAD,
  onGitHub,
  onGitHubInBatches,
  openPull,
  publishForkStory,
} from "../../../tests/helpers/mergeReviewsHarness";
import type { MergeAuthorization, MergeRepairStep } from "../storage/taskRecordTypes";
import type { MergeGuard } from "./changeMerge";

/**
 * The rule (INF-17445, docs/forge.md, "A requested merge"): an outside pull request merges, or
 * joins its batch, only at the version the captain's kept approval covers now - the one they
 * approved, or the newest update of the crew's the host carried that approval to. At any other
 * version, such as its author's later push, nothing is sent. Its story is published at that same
 * version, or at a version nobody approved once a new review read it; another pull request's
 * approval moves neither.
 *
 * A bounded check: every version the pull request can show, by every way the approval can have
 * been carried, by the version the merge is asked for, by both merge cards, alone and in a
 * batch, through the real reading, merge and publication. The versions each approval covers are
 * typed.
 */

// A real `git init` per case, about nothing the utility-QoS clamp decides
// (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// docs/test-cohorts.md, "Budgets": five times the slowest test's fastest 8.5 s on Linux.
vi.setConfig({ testTimeout: 45_000 });

const APPROVED = HEAD;
const UPDATE = "b".repeat(40);
const NEWER_UPDATE = "c".repeat(40);
const AUTHORS_PUSH = "d".repeat(40);
const VERSIONS = { APPROVED, UPDATE, NEWER_UPDATE, AUTHORS_PUSH };

const step = (fromHead: string, toHead: string, impact: "none" | "unknown"): MergeRepairStep => ({
  fromHead,
  toHead,
  newBase: "e".repeat(40),
  impact,
  changedPaths: [],
  evidence: "a merge of main; the approved change and the update's are the same",
  validation: "the pull request's checks at the update",
  generation: 1,
  at: 2,
});

/**
 * What became of the approval since the click: the one version it covers now, and the ones it
 * was carried from.
 */
const CARRIED: Record<
  string,
  { covers: string; from: string[]; record: Pick<MergeAuthorization, "lineage" | "undecided"> }
> = {
  "no update": { covers: APPROVED, from: [], record: { lineage: [] } },
  "an accepted update": {
    covers: UPDATE,
    from: [APPROVED],
    record: { lineage: [step(APPROVED, UPDATE, "none")] },
  },
  "a second accepted update": {
    covers: NEWER_UPDATE,
    from: [APPROVED, UPDATE],
    record: {
      lineage: [step(APPROVED, UPDATE, "none"), step(UPDATE, NEWER_UPDATE, "none")],
    },
  },
  "an update whose impact is undecided": {
    covers: APPROVED,
    from: [],
    record: { lineage: [], undecided: step(APPROVED, UPDATE, "unknown") },
  },
};

const nameOf = (head: string) =>
  Object.entries(VERSIONS).find(([, version]) => version === head)?.[0] ?? head;

/** The reviewed pull request, approved on `card` and carried, then read at `shows`. */
async function approvedFork(
  card: ForkCard,
  batched: boolean,
  record: (typeof CARRIED)[string]["record"],
  shows: string,
  approvedPull = 23,
) {
  const { at, lined, approvedAt } = batched
    ? await onGitHubInBatches()
    : { at: await onGitHub(), lined: [], approvedAt: [] };
  at.host.pull = openPull({ title: "Fix typo", headRepo: "contributor/y", headRepoId: 912 });
  const review = await at.prepare();
  const story = card === "story" ? await publishForkStory(at, review) : undefined;
  approveFork(at, { ...review, number: approvedPull }, card, record);
  at.host.pull = { ...at.host.pull, headSha: shows };
  return { at, review, story, lined, approvedAt };
}

describe("the version an outside pull request's kept approval reaches", () => {
  it.each(["story", "review"] as const)(
    "merges at the covered version and at no other, approved on its %s card",
    async (card) => {
      const wrong: string[] = [];
      let went = 0;
      for (const [carry, { covers, record }] of Object.entries(CARRIED))
        for (const shows of Object.values(VERSIONS))
          for (const asked of new Set([covers, shows]))
            for (const batched of [false, true]) {
              const { at, review, story, lined, approvedAt } = await approvedFork(
                card,
                batched,
                record,
                shows,
              );
              const guard: MergeGuard = {
                head: asked,
                prNumber: 23,
                unattended: true,
                beforeDispatch: () => undefined,
              };
              const answer =
                card === "story"
                  ? await at.service.merges.merge(at.task.id, guard)
                  : await at.service.reviews.mergeReview(at.task.id, review.id, guard);

              const sent = {
                merged: at.forge.calls.filter((call) => call.startsWith("putIn")),
                lined: lined.map((change) => change.head),
                approvedAt,
                storyWrites: (story?.writes ?? []).slice(1),
              };
              const goes = shows === covers && asked === covers;
              const expected = {
                merged: goes && !batched ? [`putIn fm/task-ab12cd34 ${covers}`] : [],
                lined: goes && batched ? [covers] : [],
                approvedAt: goes && batched ? [covers] : [],
                storyWrites:
                  goes && card === "story" && covers !== APPROVED
                    ? ["PATCH /repos/x/y/issues/comments/41"]
                    : [],
              };
              if (goes) went += 1;
              if (JSON.stringify(sent) !== JSON.stringify(expected))
                wrong.push(
                  `${carry}, shows ${nameOf(shows)}, asked for ${nameOf(asked)}, ${batched ? "in a batch" : "alone"}: sent ${JSON.stringify(sent)}, expected ${JSON.stringify(expected)}. ${answer.text}`,
                );
            }
      expect(wrong).toEqual([]);
      // One version goes for each way it was carried, alone and in a batch.
      expect(went).toBe(8);
    },
  );

  it("publishes its story at the covered version, or at one a new review read that nobody approved", async () => {
    const wrong: string[] = [];
    for (const [carry, { covers, from, record }] of Object.entries(CARRIED))
      for (const shows of Object.values(VERSIONS))
        for (const again of [false, true])
          for (const approvedPull of [23, 24]) {
            const { at, story } = await approvedFork("story", false, record, shows, approvedPull);
            if (again) await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
            const answer = await story?.publishAt(shows, "fix: correct the typo on the page");

            const reviewed = again ? shows : APPROVED;
            const holds = approvedPull === 23 && from.includes(reviewed) ? covers : reviewed;
            const goes = shows === holds;
            const wrote = story?.writes.slice(1);
            const published = at.tasks.delivery.changePresentation(at.task.id)?.published?.head;
            if (
              JSON.stringify(wrote) !==
                JSON.stringify(goes ? ["PATCH /repos/x/y/issues/comments/41"] : []) ||
              published !== (goes ? shows : APPROVED)
            )
              wrong.push(
                `${carry} of pull request ${approvedPull}, shows ${nameOf(shows)}${again ? ", reviewed again" : ""}: wrote ${JSON.stringify(wrote)}, published at ${nameOf(published ?? "nothing")}. ${answer}`,
              );
          }
    expect(wrong).toEqual([]);
  });
});
