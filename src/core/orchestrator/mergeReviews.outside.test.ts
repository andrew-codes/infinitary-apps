import {
  BATCH_CHECK,
  BATCH_STATUS_WORDS,
  type BatchRecord,
  EMPTY_BATCH_RECORD,
} from "@shared/batches";
import type { MergeReview } from "@shared/mergeReview";
import { describe, expect, it, vi } from "vitest";
import {
  HEAD,
  MERGED,
  onGitHub,
  openPull,
  publishedForkStory,
} from "../../../tests/helpers/mergeReviewsHarness";
import { Batches } from "../batches/batches";
import { LEFT_OUT_WORDS } from "../batches/combine";
import { type LinePlace, placeOf } from "../batches/line";
import { ForgeError } from "../forge";
import { pipelineAttestationSection } from "../forge/pipelineAttestation";
import { captainMergeCommits } from "../projectFiles/captainMerges";
import { seedTask } from "../tasks/seedTask";
import type { MergeGuard } from "./changeMerge";

// Integration budget (docs/test-cohorts/merge-reviews-harness.md): a real git init per
// case; the first case also loads the merge path cold, 1.7 s on the Linux check.
vi.setConfig({ testTimeout: 10_000 });

// Intent: the captain's question "is there a way to make outside prs join my batches, but we
// don't end up losing attribution and crediting the contributor", answered by the approved
// plan with the captain's choice "Your approval": in a batched GitHub project that allows a
// merge commit, the click puts a reviewed outside pull request in line for the next batch
// instead of merging it alone, and sends one approving review at the approved version.
describe("an outside pull request a batched project's click puts in line", () => {
  const CONTRIBUTOR = "contributor/y";

  async function batched(ways = { squash: true, rebase: true, merge: true }) {
    const place: {
      now: ReturnType<Batches["standing"]>;
      status?: ReturnType<Batches["status"]>;
    } = { now: undefined };
    const enqueue = vi.fn(
      async (_repoId: string, _change: Parameters<Batches["enqueue"]>[1]) => {},
    );
    const batches = {
      enqueue,
      standing: () => place.now,
      status: () => place.status,
      sentBack: () => [],
    } as unknown as Batches;
    const at = await onGitHub(undefined, undefined, () => batches);
    if (!at.task.repoId) throw new Error("the task has no project");
    at.repos.configure(at.task.repoId, { delivery: "queue-pr" });
    const approveChange = vi.fn(async (_number: number, _head: string) => {});
    Object.assign(at.forge, { mergeWays: async () => ways, approveChange });
    at.host.pull = openPull({
      title: "feat(report): add a total row",
      headRepo: CONTRIBUTOR,
      headRepoId: 912,
    });
    const guard: MergeGuard = {
      head: HEAD,
      prNumber: 23,
      unattended: false,
      beforeDispatch: () => undefined,
    };
    return { at, place, enqueue, approveChange, guard, batches };
  }

  it("puts the clicked version in line, approving it once, and merges nothing alone", async () => {
    const { at, enqueue, approveChange, guard } = await batched();
    const answer = await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    expect(answer).toContain(
      "The captain's click puts this pull request in line for the project's next batch",
    );
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    expect(review.batch).toBe(true);

    const first = await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(first, first.text).toMatchObject({ ok: false, stop: "queue" });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]?.[1]).toMatchObject({
      taskId: at.task.id,
      branch: "fm/task-ab12cd34",
      head: HEAD,
      number: 23,
      fork: CONTRIBUTOR,
    });
    expect(approveChange.mock.calls).toEqual([[23, HEAD]]);
    // A later run of the kept approval puts it in line again and never approves twice.
    await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(approveChange).toHaveBeenCalledTimes(1);
    expect(at.forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  // INF-18674: a review whose working copy started on another task's approved version keeps
  // that version as its recorded base, but the contributor's branch is not built on it. The
  // line takes the pull request with no task to go behind, so the combine never reads it
  // against that version: neither a wait for that task nor a left-out for not holding it.
  it("puts a review that started on another task's approved version in line with no task to go behind", async () => {
    const { at, enqueue, guard } = await batched();
    const other = seedTask(at.tasks, {
      id: "other-review",
      title: "Review another contributor's pull request",
      status: "completed",
      repoId: at.task.repoId as string,
    });
    at.tasks.placement.setBuiltOn(at.task.id, {
      task: other.key,
      branch: "contributor/x:feature",
      head: "c5a1d45c5a1d45c5a1d45c5a1d45c5a1d45c5a1d",
    });
    expect(at.tasks.graph.startedOn(at.tasks.get(at.task.id))?.task.id).toBe(other.id);
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;

    const lined = await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(lined, lined.text).toMatchObject({ ok: false, stop: "queue" });
    const change = enqueue.mock.calls[0]?.[1];
    expect(change).toMatchObject({ number: 23, fork: CONTRIBUTOR, head: HEAD });
    expect(change).not.toHaveProperty("after");
    expect(change).not.toHaveProperty("base");
  });

  it("puts it in line from its saved-story card's merge, under the crew's story title", async () => {
    const enqueue = vi.fn(
      async (_repoId: string, _change: Parameters<Batches["enqueue"]>[1]) => {},
    );
    const batches = {
      enqueue,
      standing: () => undefined,
      status: () => undefined,
      sentBack: () => [],
    } as unknown as Batches;
    const approveChange = vi.fn(async (_number: number, _head: string) => {});
    const { at, review } = await publishedForkStory(undefined, {
      batches: () => batches,
      before: (on) => {
        on.repos.configure(on.task.repoId as string, { delivery: "queue-pr" });
        Object.assign(on.forge, {
          mergeWays: async () => ({ squash: true, rebase: true, merge: true }),
          approveChange,
        });
      },
    });
    expect(review.batch).toBe(true);
    const guard: MergeGuard = {
      head: review.headSha,
      prNumber: review.number,
      unattended: false,
      beforeDispatch: () => undefined,
    };
    const merged = await at.service.merges.merge(at.task.id, guard);
    expect(merged, merged.text).toMatchObject({ ok: false, stop: "queue" });
    expect(enqueue.mock.calls[0]?.[1]).toMatchObject({
      number: 23,
      fork: "contributor/y",
      head: HEAD,
      title: "fix: correct the typo",
    });
    expect(enqueue.mock.calls[0]?.[1].body).toContain("The word is spelled correctly.");
    expect(approveChange.mock.calls).toEqual([[23, HEAD]]);
    expect(at.forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  // The plan: once the project stops allowing merge commits, the combine leaves the outside change
  // out and its kept approval merges it alone - from the saved-story card too, whose reading
  // carries the place the app's own batch status gives it.
  it("merges alone from its saved-story card once its batch left it out because the project stopped allowing merge commits", async () => {
    const place: { now: ReturnType<Batches["standing"]> } = { now: undefined };
    const ways = { squash: true, rebase: true, merge: true };
    const enqueue = vi.fn(
      async (_repoId: string, _change: Parameters<Batches["enqueue"]>[1]) => {},
    );
    const record = {
      standing: () => place.now,
      record: () => EMPTY_BATCH_RECORD,
      options: { repos: { get: () => undefined }, now: () => 0 },
    };
    const batches = {
      enqueue,
      standing: () => place.now,
      status: (repoId: string, taskId: string, head: string) =>
        Batches.prototype.status.call(record as unknown as Batches, repoId, taskId, head),
      sentBack: () => [],
    } as unknown as Batches;
    const approveChange = vi.fn(async (_number: number, _head: string) => {});
    const { at, review } = await publishedForkStory(undefined, {
      batches: () => batches,
      before: (on) => {
        on.repos.configure(on.task.repoId as string, { delivery: "queue-pr" });
        Object.assign(on.forge, { mergeWays: async () => ways, approveChange });
      },
    });
    const guard: MergeGuard = {
      head: review.headSha,
      prNumber: review.number,
      unattended: false,
      beforeDispatch: () => undefined,
    };
    expect(await at.service.merges.merge(at.task.id, guard)).toMatchObject({ stop: "queue" });
    ways.merge = false;
    place.now = { state: "left-out", reason: LEFT_OUT_WORDS.outsideNoMergeCommit, alone: true };
    const merged = await at.service.merges.merge(at.task.id, guard);
    expect(merged, merged.text).toMatchObject({ ok: true });
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toHaveLength(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  // The last looks before a public approving review: a hold or new captain words that arrive
  // while the project's rules are read, or the settle's own refusal, stop it as they stop a
  // change of the person's own before it goes in line.
  it("sends no approving review and puts nothing in line when a last look refuses it on the saved-story merge", async () => {
    const enqueue = vi.fn(
      async (_repoId: string, _change: Parameters<Batches["enqueue"]>[1]) => {},
    );
    const batches = {
      enqueue,
      standing: () => undefined,
      status: () => undefined,
      sentBack: () => [],
    } as unknown as Batches;
    const approveChange = vi.fn(async (_number: number, _head: string) => {});
    let rulesRead = false;
    const { at, review } = await publishedForkStory(undefined, {
      batches: () => batches,
      before: (on) => {
        on.repos.configure(on.task.repoId as string, { delivery: "queue-pr" });
        Object.assign(on.forge, {
          mergeWays: async () => {
            rulesRead = true;
            return { squash: true, rebase: true, merge: true };
          },
          approveChange,
        });
      },
    });
    const guard: MergeGuard = {
      head: review.headSha,
      prNumber: review.number,
      unattended: false,
      held: () => (rulesRead ? "the captain's newer words are unanswered" : undefined),
      beforeDispatch: () => undefined,
    };
    // The review read the rules once already; the hold arrives with the merge's own read.
    rulesRead = false;
    expect(await at.service.merges.merge(at.task.id, guard)).toMatchObject({
      ok: false,
      stop: "guidance",
    });
    rulesRead = false;
    const settled = await at.service.merges.merge(
      at.task.id,
      { ...guard, held: undefined },
      {
        unattended: false,
        beforeDispatch: (_head, mark) => (mark ? "the decisions hold is on" : undefined),
      },
    );
    expect(settled).toMatchObject({ ok: false, stop: "withdrawn" });
    expect(settled.text).toContain("the decisions hold is on");
    expect(approveChange).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  // The plan: a batch failing on the contributor's code reaches the review task, so its check
  // reading follows the batch as a change of the person's own does, a batch of one included.
  it("reads its batch's failed checks on the review task once it is in line", async () => {
    const { at, place, guard } = await batched();
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    place.status = { kind: "failed", words: BATCH_STATUS_WORDS.failed(["unit-tests"]) };
    const read = await at.service.checks.run(at.task.id, "crewmate");
    expect(read.text).toContain(BATCH_CHECK);
    expect(at.service.checks.reading(at.task.id)?.overall).toBe("red");
    expect(at.tasks.get(at.task.id)?.delivery?.queueStatus).toMatchObject({ kind: "failed" });
  });

  it("never sends the approving review again once its outcome was unknown", async () => {
    const { at, approveChange, guard } = await batched();
    approveChange.mockRejectedValueOnce(new ForgeError("transient", "the connection reset"));
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(approveChange).toHaveBeenCalledTimes(1);
    expect(at.reviews().find((item) => item.id === review.id)?.approval).toMatchObject({
      head: HEAD,
      outcome: "unknown",
    });
  });

  it("answers the batch's merge from its place, with the receipt on the review", async () => {
    const { at, place, guard } = await batched();
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    place.now = {
      state: "merged",
      receipt: { taskId: at.task.id, head: HEAD, number: 41, sha: MERGED, at: 5 },
    } as ReturnType<Batches["standing"]>;
    const merged = await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(merged).toMatchObject({ ok: true, receipt: { head: HEAD, sha: MERGED } });
    expect(at.reviews().find((item) => item.id === review.id)?.receipt).toMatchObject({
      head: HEAD,
      sha: MERGED,
    });
  });

  // The plan: a contributor push after the batch took the approved version leaves their pull
  // request open with only the newer commits, and the review task hears it needs a new review.
  it("says the pull request stays open at a newer version its author pushed after the batch took it", async () => {
    const { at, place, guard } = await batched();
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    place.now = {
      state: "merged",
      receipt: { taskId: at.task.id, head: HEAD, number: 41, sha: MERGED, at: 5 },
    } as ReturnType<Batches["standing"]>;
    const pushed = "9a8b7c6d5e4f30211a2b3c4d5e6f708192a3b4c5";
    at.host.pull = openPull({ headSha: pushed, headRepo: CONTRIBUTOR, headRepoId: 912 });
    const merged = await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(merged).toMatchObject({
      ok: true,
      receipt: { head: HEAD, sha: MERGED },
      line: "Merged the approved version of #23 on GitHub; it stays open with a later push that needs a new review",
    });
    expect(merged.text).toContain(
      `still reads open at ${pushed}: its author pushed after the batch took the approved version ${HEAD}, so that newer version needs a new review`,
    );
  });

  // Intent: INF-7706's approved plan, piece B: an approval that ends while its change waits takes
  // that change out of line, outside pull requests included, so its crewmate and the first mate
  // hear it. The contributor's branch is not the review task's, so the version is what finds it.
  it("takes a left-out outside pull request out of its batch's record when its approval ends", async () => {
    const { at, guard, batches } = await batched();
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    const repoId = at.task.repoId as string;
    const leftOut = {
      taskId: at.task.id,
      head: HEAD,
      reason: "it clashes",
      at: 1,
      ahead: "t9",
      number: 23,
      fork: CONTRIBUTOR,
    };
    const withdrawn = stubWithdraw(batches, { ...EMPTY_BATCH_RECORD, leftOut: [leftOut] });
    await at.service.merges.removeQueuedApproval(at.task.id, removal(at, review, MERGED, 23));
    expect(withdrawn).toEqual([]);
    await at.service.merges.removeQueuedApproval(at.task.id, removal(at, review, HEAD, 23));
    expect(withdrawn).toEqual([[repoId, at.task.id]]);
  });

  it("leaves the task's change in place when the ended approval named another pull request, source or project at the same version", async () => {
    const { at, guard, batches } = await batched();
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    const repoId = at.task.repoId as string;
    const change = {
      taskId: at.task.id,
      branch: review.branch,
      head: HEAD,
      title: "feat(report): add a total row",
      body: "",
      at: 1,
    };
    const outside = { ...change, number: 23, fork: CONTRIBUTOR };
    const left = { taskId: at.task.id, head: HEAD, reason: "it clashes", at: 1 };
    const records: [string, BatchRecord, boolean][] = [
      ["in line", { ...EMPTY_BATCH_RECORD, line: [outside] }, true],
      [
        "left out",
        { ...EMPTY_BATCH_RECORD, leftOut: [{ ...left, number: 23, fork: CONTRIBUTOR }] },
        true,
      ],
      ["a change with no pull request", { ...EMPTY_BATCH_RECORD, line: [change] }, false],
      // A left-out record an older build saved: neither pull request's approval names it.
      [
        "a left-out record saved without its pull request",
        { ...EMPTY_BATCH_RECORD, leftOut: [left] },
        false,
      ],
    ];
    for (const [name, record, ours] of records) {
      const withdrawn = stubWithdraw(batches, record);
      await at.service.merges.removeQueuedApproval(at.task.id, removal(at, review, HEAD, 24));
      const elsewhere = { ...review, headRepo: "someone/else" };
      await at.service.merges.removeQueuedApproval(at.task.id, removal(at, elsewhere, HEAD, 23));
      const other = removal(at, review, HEAD, 23, "another-project");
      await at.service.merges.removeQueuedApproval(at.task.id, other);
      expect(withdrawn, name).toEqual([]);
      await at.service.merges.removeQueuedApproval(at.task.id, removal(at, review, HEAD, 23));
      // An approval whose review names no source still needs the pull request's number.
      const unsourced = { ...review, headRepo: undefined } as unknown as MergeReview;
      await at.service.merges.removeQueuedApproval(at.task.id, removal(at, unsourced, HEAD, 23));
      const once = [repoId, at.task.id];
      expect(withdrawn, name).toEqual(ours ? [once, once] : []);
    }
  });

  type Harness = Awaited<ReturnType<typeof batched>>["at"];
  type Removal = Parameters<Harness["service"]["merges"]["removeQueuedApproval"]>[1];
  // The ended approval's target names its project, the contributor's branch and its pull request.
  function removal(
    at: Harness,
    review: MergeReview,
    head: string,
    number: number,
    repoId = at.task.repoId as string,
  ): Removal {
    const target = { repoId, branch: review.branch, prNumber: number };
    return { head, target, review: { ...review, number } } as Removal;
  }

  // Batches.withdraw's own test owns the write; this one answers its filter
  // from the real place the stand-in record gives the task.
  function stubWithdraw(batches: Batches, record: BatchRecord): string[][] {
    const withdrawn: string[][] = [];
    Object.assign(batches, {
      record: () => record,
      withdraw: async (repoId: string, taskId: string, only?: (place: LinePlace) => boolean) => {
        const place = placeOf(record, taskId);
        if (place && (!only || only(place))) withdrawn.push([repoId, taskId]);
      },
    });
    return withdrawn;
  }

  it("merges alone on its kept approval once its batch left it out because the project stopped allowing merge commits", async () => {
    const ways = { squash: true, rebase: true, merge: true };
    const { at, place, enqueue, approveChange, guard } = await batched(ways);
    await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    ways.merge = false;
    place.now = { state: "left-out", reason: LEFT_OUT_WORDS.outsideNoMergeCommit, alone: true };
    const merged = await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(merged, merged.text).toMatchObject({ ok: true });
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([
      `putIn ${review.branch} ${HEAD}`,
    ]);
    expect(enqueue).not.toHaveBeenCalled();
    expect(approveChange).not.toHaveBeenCalled();
  });

  it("merges alone, approving nothing, when it targets a branch other than the default one", async () => {
    const { at, enqueue, approveChange, guard } = await batched();
    at.host.pull = openPull({
      title: "feat(report): add a total row",
      headRepo: CONTRIBUTOR,
      headRepoId: 912,
      base: "release-2",
    });
    const answer = await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    expect(answer).toContain("The captain's click merges this pull request alone, not in a batch.");
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    expect(review.batch).toBeUndefined();
    await at.service.reviews.mergeReview(at.task.id, review.id, guard);
    expect(enqueue).not.toHaveBeenCalled();
    expect(approveChange).not.toHaveBeenCalled();
  });

  it("merges alone, approving nothing, where the project allows no merge commit", async () => {
    const { at, enqueue, approveChange, guard } = await batched({
      squash: true,
      rebase: true,
      merge: false,
    });
    const answer = await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    expect(answer).toContain("The captain's click merges this pull request alone, not in a batch.");
    const review = at.reviews().find((item) => !item.skips) as MergeReview;
    expect(review.batch).toBeUndefined();
    expect(await at.service.reviews.mergeReview(at.task.id, review.id, guard)).toMatchObject({
      ok: true,
    });
    expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([
      `putIn ${review.branch} ${HEAD}`,
    ]);
    expect(enqueue).not.toHaveBeenCalled();
    expect(approveChange).not.toHaveBeenCalled();
  });
});

// Intent: INF-15659, a GitLab merge request merged by fast-forward with
// squash off, read back after GitLab answered the merge as still merging,
// counts every commit it landed: the host's reading names the head the
// merge left main at and the merged diff version's start (`mergedFrom`),
// and the reviewed merge's receipt keeps both.
describe("an outside merge request read back merged after its merge answer", () => {
  it("keeps where main stood before a fast-forward merge read back after its answer said still merging", async () => {
    const start = "286939ec6c4f91e58e412df21f233f079142d02e";
    const at = await onGitHub({ delivery_ask: "queue-pr" });
    at.host.pull = openPull({ headRepo: "contributor/y" });
    let sent = 0;
    Object.assign(at.forge, {
      putIn: async () => {
        sent += 1;
        at.host.pull = openPull({
          headRepo: "contributor/y",
          state: "closed",
          merged: true,
          mergedSha: HEAD,
          mergedFrom: start,
        });
        throw new ForgeError("transient", "gitlab.example.com is still merging !23");
      },
    });
    const review = await at.prepare();
    const outcome = await at.service.reviews.mergeReview(at.task.id, review.id);
    expect(outcome, outcome.text).toMatchObject({ ok: true });
    expect(sent).toBe(1);
    expect(at.reviews().find((item) => item.id === review.id)?.receipt).toMatchObject({
      head: HEAD,
      sha: HEAD,
      from: start,
      by: "captain",
      approved: true,
    });
    const fork = at.tasks
      .changesFor(at.task.id)
      .find((change) => change.handle?.number === review.number);
    expect(fork?.receipt).toMatchObject({ outcome: "merged", sha: HEAD, from: start });
    expect(fork ? captainMergeCommits([fork], fork.repoId) : []).toEqual([
      { sha: HEAD, from: start },
    ]);
  });
});

describe("someone else's pull request read by check_change", () => {
  // Intent: INF-16705's approved plan, part 1: check_change pull on
  // github.com keeps who opened the pull request and the author's own
  // Careful record, and its answer says the record sets nothing.
  it("keeps a contributor's pull request's author and Careful record, and says the record sets nothing", async () => {
    const at = await onGitHub();
    const author = { id: "9919", handle: "octo-crew" };
    const story = `## Why\n\nThe footer drops its last button.\n\n${pipelineAttestationSection(
      HEAD,
      {
        label: "Passed live",
        reason: "Six scenarios passed live.",
        revision: 3,
        verdict: "go",
        live: 6,
        total: 7,
        rows: [],
      },
    )}`;
    at.host.pull = openPull({ headRepo: "contributor/y", author, description: story });
    const answer = await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 });
    expect(answer).toContain(
      "its author's Infinitary Careful record for this version, live validation go, 6 of 7 live.",
    );
    expect(answer).toContain(
      "A merge card shows it, as the author's word, only when someone else opened the pull request; it is no review of yours, sets no care and passes no hold.",
    );
    const kept = at.tasks.get(at.task.id)?.delivery?.mergeReviews?.find((r) => r.number === 23);
    expect(kept).toMatchObject({
      author,
      authorRecord: { head: HEAD, liveValidation: { verdict: "go", live: 6, total: 7 } },
    });
    const task = at.tasks.get(at.task.id);
    expect(task && at.tasks.policiesOf(task)?.rigor.value).not.toBe("reviewed");

    at.host.pull = openPull({ headRepo: "contributor/y", author, description: "## Why" });
    expect(await at.service.checkTool.checkForCrew(at.task.id, { pull: 23 })).toContain(
      "Its description carries no Infinitary Careful record.",
    );
  });
});
