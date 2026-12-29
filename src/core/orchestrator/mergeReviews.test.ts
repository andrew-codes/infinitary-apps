import type { MergeReview } from "@shared/mergeReview";
import { describe, expect, it, vi } from "vitest";
import { HEAD, MERGED, onGitHub, openPull } from "../../../tests/helpers/mergeReviewsHarness";
import {
  FakeForge,
  insertDirectPrTask,
  insertTask,
  setup,
} from "../../../tests/helpers/prCiHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import {
  ForgeBaseMoved,
  ForgeError,
  type ForgePull,
  type ForgeReadiness,
  ForgeWriteError,
} from "../forge";
import type { MergeGuard } from "./changeMerge";

// Intent: an uncertain permission-classified write cannot become a refusal
// when the requested numbered pull still reads open.
it("keeps an uncertain numbered merge write awaiting its outcome", async () => {
  const { service, forge, task, host, prepare } = await onGitHub();
  host.pull = openPull({ branch: "their/reading" });
  forge.atHead[HEAD] = [{ name: "build", state: "success" }];
  const review = await prepare();
  forge.fail.putIn = new ForgeWriteError(
    "uncertain",
    "permission",
    "The merge response named another request",
  );
  expect(
    await service.reviews.mergeReview(task.id, review.id, {
      head: HEAD,
      prNumber: 23,
      unattended: true,
      beforeDispatch: () => undefined,
    }),
  ).toMatchObject({ ok: false, stop: "outcome" });
  expect(forge.calls.filter((call) => call.startsWith("putIn"))).toHaveLength(1);
});

describe("preparing a review of a pull request named by its number", () => {
  it("refuses, storing nothing, a number, project, host or pull request it cannot review", async () => {
    const { service, task, host, reviews, forge } = await onGitHub();
    const ask = (pull: number) => service.checkTool.checkForCrew(task.id, { pull });
    expect(await ask(0)).toBe("Merge review refused: pull must be the pull request's number.");
    expect(await ask(2.5)).toBe("Merge review refused: pull must be the pull request's number.");
    host.readFails = new ForgeError("refused", "GitHub answered 404 to GET /repos/x/y/pulls/23");
    expect(await ask(23)).toBe(
      "Merge review refused: could not read pull request 23. GitHub answered 404 to GET /repos/x/y/pulls/23",
    );
    host.readFails = new ForgeError("sign-in", "GitHub answered 401");
    expect(await ask(23)).toBe(
      "Not signed in to GitHub (github.com). Report this as a blocker: the captain signs in to GitHub in the app's Settings. Do not sign in yourself, and do not look for another way in.",
    );
    host.readFails = undefined;
    host.pull = openPull({ state: "closed" });
    expect(await ask(23)).toBe("Merge review refused: pull request 23 is not open.");
    host.pull = openPull({ merged: true, state: "closed" });
    expect(await ask(23)).toBe("Merge review refused: pull request 23 is not open.");
    host.pull = openPull({ branch: undefined });
    expect(await ask(23)).toBe(
      "Merge review refused: pull request 23 did not name its branch, version and destination.",
    );
    host.pull = openPull({ headRepo: undefined });
    expect(await ask(23)).toBe(
      "Merge review refused: pull request 23 did not name its source repository.",
    );
    host.pull = openPull();
    const absent = (overrides: Partial<{ headSha: string; evidence: string; localGate: string }>) =>
      service.checkTool.checkForCrew(task.id, {
        pull: 23,
        absentChecks: {
          headSha: HEAD,
          evidence: "The project has no workflows.",
          localGate: "pnpm check passed",
          ...overrides,
        },
      });
    const absenceRefusal =
      "Merge review refused: an absence declaration must name this pull request's current version, the workflow and changed-file evidence, and the local gate run at that version.";
    expect(await absent({ headSha: MERGED })).toBe(absenceRefusal);
    expect(await absent({ evidence: "  " })).toBe(absenceRefusal);
    expect(await absent({ localGate: "" })).toBe(absenceRefusal);
    expect(reviews()).toEqual([]);
    Object.assign(forge, { pull: undefined });
    expect(await ask(23)).toBe(
      "Merge review refused: where this project lives has no pull requests to read.",
    );
    const plain = setup();
    await insertDirectPrTask(plain.tasks, plain.repos);
    expect(await plain.service.checkTool.checkForCrew("ab12cd34", { pull: 23 })).toBe(
      "Merge review refused: this project has no pull requests where it lives.",
    );
    expect(reviews()).toEqual([]);
  });

  it("refuses skipRules without a pull request number, and a change id the task does not have", async () => {
    const { service, task } = await onGitHub();
    expect(
      await service.checkTool.checkForCrew(task.id, {
        skipRules: { headSha: HEAD, method: "squash" },
      }),
    ).toBe("Merge review refused: skipRules goes with pull, the pull request's number.");
    expect(await service.checkTool.checkForCrew(task.id, { change: "ch-unknown" })).toMatch(
      /^infinitary-change-axi check refused: "ch-unknown" is not one of this task's changes; its changes are [0-9a-f]{8}\.$/,
    );
    const fresh = setup();
    insertTask(fresh.tasks);
    expect(await fresh.service.checkTool.checkForCrew("ab12cd34", { change: "ch-unknown" })).toBe(
      "infinitary-change-axi check refused: this task has no change record yet; leave change out.",
    );
  });

  it("stores the review, names it and selects it, granting nothing", async () => {
    const { service, task, prepare, reviews } = await onGitHub();
    const review = await prepare();
    expect(review).toMatchObject({
      kind: "github",
      host: "github.com",
      owner: "x",
      name: "y",
      number: 23,
      headSha: HEAD,
      base: "main",
      branch: "fm/task-ab12cd34",
      method: "squash",
      title: "fix(crew): keep a renewed conversation's reason across a restart",
    });
    expect(review.id).toMatch(/^mr[0-9a-f]{12}$/);
    expect(reviews()).toHaveLength(1);
    expect(await service.reviews.reviewGate(task.id, review.id)).toBeUndefined();
  });
});

describe("check_change's own-pull absence declaration and its declarations (INF-1955, FI3-304)", () => {
  it("refuses an own-pull absence declaration it cannot read, or on a host with no checks", async () => {
    const { service, task, forge } = await onGitHub();
    const declare = () =>
      service.checkTool.checkForCrew(task.id, {
        absentChecks: {
          headSha: HEAD,
          evidence: "The project has no workflows.",
          localGate: "pnpm check passed",
        },
      });
    forge.failChangeForTimes = 1;
    forge.fail.changeFor = new ForgeError("transient", "could not reach GitHub: socket hang up");
    expect(await declare()).toBe(
      "Absence declaration refused: could not read this task's pull request. could not reach GitHub: socket hang up",
    );
    forge.failChangeForTimes = 1;
    forge.fail.changeFor = new ForgeError("sign-in", "GitHub answered 401");
    expect(await declare()).toBe(
      "Not signed in to GitHub (github.com). Report this as a blocker: the captain signs in to GitHub in the app's Settings. Do not sign in yourself, and do not look for another way in.",
    );
    const plain = new FakeForge({ kind: "git", place: "git.example.com" });
    const harness = setup({ forge: plain });
    await insertDirectPrTask(harness.tasks, harness.repos);
    expect(
      await harness.service.checkTool.checkForCrew("ab12cd34", {
        absentChecks: { headSha: HEAD, evidence: "none", localGate: "passed" },
      }),
    ).toBe(
      "Absence declaration refused: git.example.com runs no checks, so there is nothing to declare; the reading already says so.",
    );
  });

  it("refuses a conflict repair sent beside a diagnosis, repair or rerun, recording nothing", async () => {
    const { service, task, tasks } = await onGitHub();
    const before = tasks.get(task.id)?.delivery;
    expect(
      await service.checkTool.checkForCrew(task.id, {
        conflictRepair: {
          fromHead: HEAD,
          toHead: MERGED,
          newBase: "9d3c0f1e2b4a5968778695a4b3c2d1e0f9a8b7c6",
          impact: "none",
          changedPaths: [],
          evidence: "Brought up to date; only the conflicted file changed.",
          validation: "pnpm test passed",
        },
        rerun: { headSha: HEAD, check: "critical-path", evidence: "A runner lost its connection." },
      }),
    ).toBe(
      "Check declaration refused: send a conflictRepair on its own, not beside a diagnosis, repair or rerun.",
    );
    expect(tasks.get(task.id)?.delivery).toEqual(before);
  });
});

describe("the captain's click on an ordinary review", () => {
  it("refuses a review, or a merge, that is not on the task", async () => {
    const { service, task } = await onGitHub();
    expect(await service.reviews.reviewGate(task.id, "mrmissing0000")).toBe(
      "Card refused: merge review mrmissing0000 is not on this task.",
    );
    expect(await service.reviews.mergeReview(task.id, "mrmissing0000")).toEqual({
      ok: false,
      text: "Cannot merge: merge review mrmissing0000 is not on this task.",
    });
  });

  it("refuses at the gate and at the click what changed since the review, sending nothing", async () => {
    const { service, task, host, prepare, forge, repos } = await onGitHub();
    const review = await prepare();
    const click = () => service.reviews.mergeReview(task.id, review.id);
    host.pull = openPull({ state: "closed", merged: true, mergedSha: MERGED });
    expect(await service.reviews.reviewGate(task.id, review.id)).toBe(
      "Card refused: that pull request is already merged.",
    );
    host.pull = openPull({ branch: "fm/task-other" });
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the pull request is not the one that was reviewed.",
      stop: "identity",
    });
    host.pull = openPull({ state: "closed" });
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the pull request was closed without merging.",
      stop: "closed",
    });
    host.pull = openPull();
    forge.fail.checks = new ForgeError("refused", "GitHub answered 404 to GET checks");
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the checks could not be read. GitHub answered 404 to GET checks",
      stop: "checks",
      notGreen: true,
    });
    forge.fail.checks = undefined;
    forge.states = ["failure"];
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: the checks failed",
      stop: "checks",
      notGreen: true,
    });
    forge.states = [];
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: No checks have registered and no positive absence declaration covers this version.",
      stop: "checks",
      notGreen: true,
    });
    forge.states = ["success"];
    repos.configure(task.repoId ?? "", { origin: "https://github.com/x/moved.git" });
    expect(await click()).toEqual({
      ok: false,
      text: "Cannot merge: where the reviewed pull request lives changed.",
      stop: "identity",
    });
    expect(forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  it("stores the merge made outside it at the reviewed version, and refuses a host it cannot read", async () => {
    const { service, task, host, prepare, forge, reviews } = await onGitHub();
    const review = await prepare();
    host.readFails = new ForgeError("sign-in", "GitHub answered 401");
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: false,
      text: "Cannot merge: the pull request could not be read. GitHub answered 401",
      stop: "sign-in",
    });
    host.readFails = undefined;
    host.pull = openPull({ state: "closed", merged: true, mergedSha: MERGED });
    expect(await service.reviews.mergeReview(task.id, review.id)).toEqual({
      ok: true,
      text: "#23 is already merged on GitHub.",
      receipt: { head: HEAD, sha: MERGED, already: true },
    });
    expect(reviews()[0]?.receipt).toMatchObject({ head: HEAD, sha: MERGED });
    const second = await onGitHub();
    const other = await second.prepare();
    Object.assign(second.forge, { pull: undefined });
    expect(await second.service.reviews.mergeReview(second.task.id, other.id)).toEqual({
      ok: false,
      text: "Cannot merge: this host cannot read a pull request by its number.",
    });
    expect(forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
    expect(second.forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  it("keeps a merge GitHub made though its answer was lost, and reads a 409 as moved", async () => {
    const lost = await onGitHub();
    const review = await lost.prepare();
    lost.forge.fail.putIn = new ForgeError("transient", "could not reach GitHub: socket hang up");
    // GitHub merged it; only its answer was lost on the way back.
    const putIn = lost.forge.putIn.bind(lost.forge);
    lost.forge.putIn = async (change, head) => {
      try {
        return await putIn(change, head);
      } finally {
        lost.host.pull = openPull({ state: "closed", merged: true, mergedSha: MERGED });
      }
    };
    expect(await lost.service.reviews.mergeReview(lost.task.id, review.id)).toEqual({
      ok: true,
      text: "Merged #23 on GitHub.",
      receipt: { head: HEAD, sha: MERGED },
    });
    expect(lost.reviews()[0]?.receipt).toMatchObject({ head: HEAD, sha: MERGED });
    expect(lost.forge.calls.filter((call) => call.startsWith("putIn"))).toHaveLength(1);

    const moved = await onGitHub();
    const second = await moved.prepare();
    moved.forge.fail.putIn = new ForgeError(
      "refused",
      "GitHub answered 409 to PUT /repos/x/y/pulls/23/merge: Head branch was modified. Review and try the merge again.",
    );
    expect(await moved.service.reviews.mergeReview(moved.task.id, second.id)).toEqual({
      ok: false,
      text: "Cannot merge: GitHub answered 409 to PUT /repos/x/y/pulls/23/merge: Head branch was modified. Review and try the merge again.",
      problem:
        "GitHub answered 409 to PUT /repos/x/y/pulls/23/merge: Head branch was modified. Review and try the merge again.",
      stop: "moved",
    });
  });

  it("holds a kept approval's click on the captain's newer words and on an approval that ended", async () => {
    const { service, task, prepare, forge } = await onGitHub();
    const review = await prepare();
    const guard = (overrides: Partial<MergeGuard> = {}): MergeGuard => ({
      head: HEAD,
      prNumber: 23,
      unattended: true,
      beforeDispatch: () => undefined,
      ...overrides,
    });
    expect(
      await service.reviews.mergeReview(
        task.id,
        review.id,
        guard({ held: () => "the captain's newer words wait for the crewmate's declaration" }),
      ),
    ).toEqual({
      ok: false,
      stop: "guidance",
      text: "the captain's newer words wait for the crewmate's declaration",
    });
    expect(
      await service.reviews.mergeReview(
        task.id,
        review.id,
        guard({ beforeDispatch: () => "the captain's merge approval ended" }),
      ),
    ).toEqual({ ok: false, stop: "withdrawn", text: "the captain's merge approval ended" });
    expect(
      await service.reviews.mergeReview(
        task.id,
        review.id,
        guard({ head: MERGED, issuer: "captain" }),
      ),
    ).toEqual({
      ok: false,
      text: "Cannot merge: the pull request moved past the approved version. Declare its repair with infinitary-change-axi check conflictRepair; the captain's approval is kept.",
      stop: "moved",
    });
    expect(
      await service.reviews.mergeReview(
        task.id,
        review.id,
        guard({ head: MERGED, issuer: "autonomy" }),
      ),
    ).toMatchObject({
      text: "Cannot merge: the pull request moved past the approved version. Declare its repair with infinitary-change-axi check conflictRepair; the app's approval is kept.",
      stop: "moved",
    });
    expect(forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  it("answers a review already merged from its receipt, asking the host nothing", async () => {
    const harness = setup();
    insertTask(harness.tasks);
    const review: MergeReview = {
      id: "mrreceipt0001",
      kind: "github",
      host: "github.com",
      owner: "x",
      name: "y",
      number: 23,
      headSha: HEAD,
      base: "main",
      branch: "fm/task-ab12cd34",
      method: "squash",
      title: openPull().title ?? "",
      at: 1,
      receipt: { head: HEAD, sha: MERGED, at: 2 },
    };
    seedDelivery(harness.tasks, "ab12cd34", { mergeReviews: [review] });
    expect(await harness.service.reviews.mergeReview("ab12cd34", review.id)).toEqual({
      ok: true,
      text: `Pull request #23 was already merged at ${HEAD}.`,
      receipt: { head: HEAD, sha: MERGED, already: true },
    });
    expect(harness.forge.calls).toEqual([]);
  });
});

describe("the captain's click on a pull request the task did not open, while GitHub works it out (INF-457)", () => {
  // PR #94 as GitHub served it on 2026-10-18 (INF-456): it answered
  // mergeable null, which reads computing, to both of the captain's clicks
  // just after main moved, and clean to reads seconds later.
  const PR94 = {
    number: 94,
    headSha: "44b8b3aaf25091de13081dc62eae268df3d9a148",
    branch: "fm/task-3a9271dd",
    title: "fix(crew): keep a renewed conversation's reason across a restart",
  };

  class UndecidedForge extends FakeForge {
    answers: { readiness: ForgeReadiness; headSha?: string }[] = [{ readiness: "computing" }];
    reads = 0;
    async pull(number: number): Promise<ForgePull> {
      const answer = this.answers[Math.min(this.reads, this.answers.length - 1)];
      this.reads += 1;
      return {
        number,
        state: "open",
        merged: false,
        headSha: answer?.headSha ?? PR94.headSha,
        base: "main",
        branch: PR94.branch,
        title: PR94.title,
        headRepo: "infinitary-labs/infinitary",
        readiness: answer?.readiness ?? "computing",
      };
    }
  }

  async function adopted(answers: UndecidedForge["answers"]) {
    const forge = new UndecidedForge();
    forge.answers = answers;
    const harness = setup({ forge });
    await insertDirectPrTask(harness.tasks, harness.repos);
    harness.repos.configure(harness.tasks.get("ab12cd34")!.repoId!, {
      origin: "https://github.com/infinitary-labs/infinitary.git",
    });
    const review: MergeReview = {
      id: "mrpr94clicked",
      kind: "github",
      host: "github.com",
      owner: "infinitary-labs",
      name: "infinitary",
      number: PR94.number,
      headSha: PR94.headSha,
      base: "main",
      branch: PR94.branch,
      method: "squash",
      title: PR94.title,
      at: Date.now(),
    };
    seedDelivery(harness.tasks, "ab12cd34", { mergeReviews: [review] });
    // The click, or the host's merge under a kept approval (`guard`), with
    // the gaps between GitHub's reads on a fake clock: it settles only if the
    // wait ends.
    const click = async (guard?: MergeGuard) => {
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      try {
        const outcome = harness.service.reviews.mergeReview("ab12cd34", review.id, guard);
        await vi.runAllTimersAsync();
        return await outcome;
      } finally {
        vi.useRealTimers();
      }
    };
    return { ...harness, forge, click };
  }

  it("refuses, sending nothing, when GitHub is still undecided after the wait", async () => {
    const { forge, click } = await adopted([{ readiness: "computing" }]);
    const outcome = await click();
    expect(outcome).toMatchObject({ ok: false, stop: "computing" });
    expect(outcome.text).toContain("Nothing merged");
    expect(forge.reads).toBeGreaterThan(1);
    expect(forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  it("sends nothing when the pull request moves to a new version while GitHub works it out", async () => {
    const { forge, click } = await adopted([
      { readiness: "computing" },
      { readiness: "clean", headSha: "9d3c0f1e2b4a5968778695a4b3c2d1e0f9a8b7c6" },
    ]);
    const outcome = await click();
    expect(outcome).toMatchObject({ ok: false, stop: "moved" });
    expect(forge.reads).toBe(2);
    expect(forge.calls.some((call) => call.startsWith("putIn"))).toBe(false);
  });

  // The captain's ask: retry on its own right away when GitHub says main
  // moved, with no crewmate step. GitHub's refusal as it gave it to a batch's
  // merges, then the pull request read as computing until GitHub decides.
  it("sends the host's merge GitHub refused because main moved again, once GitHub reads it clean", async () => {
    const { forge, click } = await adopted([
      { readiness: "clean" }, // the read before the request
      { readiness: "computing" }, // read back after the refusal
      { readiness: "computing" }, // the refusal's cause
      { readiness: "computing" }, // the next try's first read
      { readiness: "clean" },
    ]);
    const putIn = forge.putIn.bind(forge);
    let refused = false;
    forge.putIn = async (change, head) => {
      if (refused) return putIn(change, head);
      refused = true;
      forge.calls.push(`putIn ${change.branch} ${head}`);
      throw new ForgeBaseMoved(
        "GitHub answered 405 to PUT /repos/infinitary-labs/infinitary/pulls/94/merge: Base branch was modified. Review and try the merge again.",
      );
    };
    const outcome = await click({
      head: PR94.headSha,
      prNumber: PR94.number,
      unattended: true,
      beforeDispatch: () => undefined,
    });
    expect(outcome).toMatchObject({ ok: true, receipt: { head: PR94.headSha } });
    expect(outcome).not.toHaveProperty("baseMoved");
    expect(forge.reads).toBe(5);
    expect(forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([
      `putIn ${PR94.branch} ${PR94.headSha}`,
      `putIn ${PR94.branch} ${PR94.headSha}`,
    ]);
  });
});

describe("a review's click on a project that gets batches of the person's own (docs/forge.md, \"Batches of your own\")", () => {
  // Intent: the captain's answer on the plan for batches of their own, for a pull request
  // someone else opened in such a project: it merges "As its own pull request through merge
  // review, so the host shows it merged".
  it("merges a pull request someone else opened at the click, as its own pull request", async () => {
    const { service, forge, tasks, task, host, prepare } = await onGitHub({
      delivery_ask: "queue-pr",
    });
    host.pull = openPull({ branch: "their/reading" });
    forge.atHead[HEAD] = [{ name: "linux-checks", state: "success" }];
    const review = await prepare();
    expect(tasks.get(task.id)?.delivery?.checkTarget).toMatchObject({ number: 23 });
    expect(await service.reviews.mergeReview(task.id, review.id)).toMatchObject({
      ok: true,
      receipt: { head: HEAD },
    });
    expect(forge.calls.filter((call) => call.startsWith("putIn"))).toHaveLength(1);
  });
});

describe('a review\'s click on a host whose merge names no version (docs/forge.md, "Bitbucket pull requests")', () => {
  // Intent: the captain's ask for Bitbucket "just like github and gitlab" (INF-5193): Bitbucket's
  // merge holds to no version, so a push in the moment it merges goes in too; the review's
  // receipt names the version that merged, never the approved one, and the crewmate hears it.
  it("records the version the host merged when a push landed after the approved one", async () => {
    const { service, forge, task, host, prepare, reviews } = await onGitHub();
    host.pull = openPull({ branch: "their/reading" });
    forge.atHead[HEAD] = [{ name: "build", state: "success" }];
    const review = await prepare();
    const newer = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
    forge.putIn = async () => ({
      sha: "c0ffee00d15ea5e0b16b00b5ca5cade0ddba11ed",
      mergedHead: newer,
    });
    const outcome = await service.reviews.mergeReview(task.id, review.id);
    expect(outcome).toMatchObject({ ok: true, receipt: { head: newer } });
    expect(outcome.text).toContain(newer);
    expect(reviews().find((item) => item.id === review.id)?.receipt?.head).toBe(newer);
    expect(outcome.line).toContain("#23");
  });

  it("records and tells a merge already made at a later push on a host whose merge names no version", async () => {
    const { service, forge, task, host, prepare, reviews } = await onGitHub();
    Object.assign(forge, { mergeNamesNoVersion: true });
    host.pull = openPull({ branch: "their/reading" });
    forge.atHead[HEAD] = [{ name: "build", state: "success" }];
    const review = await prepare();
    const newer = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
    host.pull = openPull({
      branch: "their/reading",
      state: "closed",
      merged: true,
      headSha: newer,
      mergedSha: "c0ffee00d15ea5e0b16b00b5ca5cade0ddba11ed",
    });
    const outcome = await service.reviews.mergeReview(task.id, review.id);
    expect(outcome).toMatchObject({ ok: true, receipt: { head: newer, already: true } });
    expect(outcome.text).toContain(newer);
    expect(outcome.line).toContain("#23");
    expect(reviews().find((item) => item.id === review.id)?.receipt?.head).toBe(newer);
  });
});
