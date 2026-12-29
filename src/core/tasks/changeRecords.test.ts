import type { MergeReview } from "@shared/mergeReview";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import {
  APPROVED,
  addProject,
  BASE,
  byTask,
  facts,
  KEPT,
  KEPT_REVIEW,
  olderProfile,
  PLAIN,
  REPAIRED,
  setup,
} from "../../../tests/helpers/changeRecordFixtures";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { taskPullRequestsOf } from "../storage/changeProjection";
import { openDatabase } from "../storage/db";
import { type MergeAuthorization, type TaskDelivery, TaskStore } from "../storage/taskRecords";
import { seedTask } from "./seedTask";

// INF-1868 piece 1, the captain's approved plan: the host's typed change
// record - repository, base, head, versions, and per-version check facts,
// review verdict, story and consent - with a read-through migration that
// makes one change per open task with a pull request or branch, while every
// reader keeps reading the delivery facts where they were.

describe("the change a task carries after the upgrade", () => {
  // INF-2546 R4, R6 and R7, under the captain's round-two answer: "the
  // task's Info tab lists every one with its checks and whether it closes
  // the task". The list reads the changes the record keeps, so a pull
  // request opened without a review, or whose review the capped list no
  // longer keeps, stays on it with its own checks; and each change's merge
  // is its own, never the task's close.
  it("lists every pull request the record keeps with its own checks and its own merge, whatever the capped review list and the task's close say (INF-2546)", () => {
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const own = "1".repeat(40);
    const theirs = "9".repeat(40);
    const pull = (number: number) => `https://github.com/octo/chart/pull/${number}`;
    const reading = (number: number, head: string, name: string, state: "success" | "failure") => ({
      headSha: head,
      prNumber: number,
      items: [{ name, state }],
      complete: true,
      absenceDeclared: false,
    });
    seedTask(tasks, {
      id: "work",
      title: "Ship the chart and its release",
      status: "idle",
      repoId: "chart",
      branch: "fm/task-work",
    });
    const ownSlot: Partial<TaskDelivery> = {
      mode: "direct-pr",
      prNumber: 12,
      prUrl: pull(12),
      changeLabel: "#12",
      headSha: own,
      ci: "green",
      ciAt: 7_000,
      checks: reading(12, own, "unit-tests", "success"),
    };
    seedDelivery(tasks, "work", ownSlot);
    // check_change(pull) selects the release pull request; its checks fail.
    const release: MergeReview = {
      ...KEPT_REVIEW,
      id: "review-release",
      number: 94,
      headSha: theirs,
      branch: "release-please--branches--main",
      title: "chore(main): release 0.2.0",
      at: 7_200,
    };
    const releaseSlot: Partial<TaskDelivery> = {
      checkTarget: release,
      prNumber: 94,
      prUrl: pull(94),
      changeLabel: "#94",
      headSha: theirs,
      ci: "red",
      ciAt: 7_300,
      checks: reading(94, theirs, "release", "failure"),
    };
    seedDelivery(tasks, "work", { ...releaseSlot, mergeReviews: [release] });
    const list = () => taskPullRequestsOf(tasks.changesFor("work"), undefined);
    const both = [
      { number: 12, url: pull(12), ci: "green" },
      { number: 94, url: pull(94), ci: "red" },
    ];
    expect(list()).toEqual(both);
    // The own change is current again and the capped list no longer keeps
    // the release's review: both stay listed, each with its own checks.
    seedDelivery(tasks, "work", { ...ownSlot, checkTarget: undefined, mergeReviews: [] });
    expect(tasks.get("work")?.delivery?.mergeReviews).toEqual([]);
    expect(list()).toEqual(both);
    // The release is read again under a new review, passes and merges on
    // its own (a continuing merge), then the own pull request finishes the task.
    const again: MergeReview = { ...release, id: "review-release-again", at: 7_500 };
    seedDelivery(tasks, "work", {
      ...releaseSlot,
      checkTarget: again,
      mergeReviews: [again],
      ci: "green",
      ciAt: 7_600,
      checks: reading(94, theirs, "release", "success"),
    });
    const merged = { ...again, receipt: { head: theirs, sha: BASE, at: 7_700 } };
    seedDelivery(tasks, "work", { mergeReviews: [merged], checkTarget: merged });
    seedDelivery(tasks, "work", { ...ownSlot, checkTarget: undefined });
    seedDelivery(tasks, "work", { ci: "merged", landedMode: "pr", mergedSha: PLAIN });
    tasks.close("work", { status: "done", reason: "merged", actor: "captain" });
    const releaseChange = store.changes
      .allForTask("work")
      .find((change) => change.handle?.number === 94);
    // Its own merge, not masked as closed by the task's close.
    expect(releaseChange?.receipt).toMatchObject({ outcome: "merged", head: theirs, sha: BASE });
    expect(store.changes.forTask("work")?.receipt).toMatchObject({
      outcome: "merged",
      reason: "merged",
      sha: PLAIN,
    });
    expect(list()).toEqual([
      // The own change's last reading is its merge.
      { number: 12, url: pull(12), ci: "merged", merged: true },
      { number: 94, url: pull(94), ci: "green", merged: true },
    ]);

    // Another task finishes on the release pull request while its own one
    // never merged: the task's merged close is the release's, not its own's.
    seedTask(tasks, {
      id: "other",
      title: "Ship the release from its own branch",
      status: "idle",
      repoId: "chart",
      branch: "fm/task-other",
    });
    seedDelivery(tasks, "other", {
      ...ownSlot,
      prNumber: 13,
      prUrl: pull(13),
      changeLabel: "#13",
      checks: reading(13, own, "unit-tests", "success"),
    });
    const finishing: MergeReview = { ...release, id: "review-finishing", number: 95, at: 7_800 };
    seedDelivery(tasks, "other", {
      ...releaseSlot,
      prNumber: 95,
      prUrl: pull(95),
      changeLabel: "#95",
      checkTarget: finishing,
      mergeReviews: [finishing],
      ci: "green",
      checks: reading(95, theirs, "release", "success"),
    });
    seedDelivery(tasks, "other", { ci: "merged", landedMode: "pr", mergedSha: BASE });
    tasks.close("other", { status: "done", reason: "merged", actor: "captain" });
    const others = store.changes.allForTask("other");
    expect(others.find((change) => change.handle?.number === 95)?.receipt).toMatchObject({
      outcome: "merged",
      reason: "merged",
      sha: BASE,
    });
    expect(store.changes.forTask("other")?.receipt?.outcome).not.toBe("merged");
    expect(taskPullRequestsOf(tasks.changesFor("other"), undefined)).toEqual([
      { number: 13, url: pull(13), ci: "green" },
      { number: 95, url: pull(95), ci: "merged", merged: true },
    ]);
  });

  it("follows the facts that move it: a pull request opened, each version pushed with what was read at it, the merge, and the task's end", () => {
    const { dir } = olderProfile();
    const db = openDatabase(dir);
    const { tasks } = setup(db);
    const store = new TaskStore(db);
    const first = "1".repeat(40);
    const second = "2".repeat(40);

    seedDelivery(tasks, "fresh", {
      prNumber: 12,
      prUrl: "https://github.com/octo/chart/pull/12",
      changeLabel: "#12",
      headSha: first,
      ci: "pending",
      ciAt: 7_000,
    });
    let change = store.changes.forTask("fresh");
    expect(change?.handle).toEqual({
      kind: "pr",
      number: 12,
      url: "https://github.com/octo/chart/pull/12",
      label: "#12",
    });
    expect(change?.versions.map((v) => [v.seq, v.head, v.checks?.state, v.at])).toEqual([
      [1, first, "pending", 7_000],
    ]);
    expect(change?.updatedAt).toBe(tasks.get("fresh")?.updatedAt);

    // A later reading at the same head: its facts follow, its date is still when the host first saw it.
    seedDelivery(tasks, "fresh", {
      ci: "green",
      ciAt: 7_500,
      checks: {
        headSha: first,
        items: [{ name: "unit-tests", state: "success" }],
        complete: true,
        absenceDeclared: false,
      },
    });
    expect(store.changes.forTask("fresh")?.versions[0]).toMatchObject({
      at: 7_000,
      checks: { state: "green", at: 7_500 },
    });

    const approval: MergeAuthorization = {
      ...KEPT,
      id: "approval-12",
      target: { ...KEPT.target, prNumber: 12, branch: "fm/task-fresh" },
      approvedHead: first,
      lineage: [],
      at: 7_900,
    };
    seedDelivery(tasks, "fresh", {
      reviewVerdict: "pass",
      reviewSha: first,
      reviewedAt: 7_600,
      presentation: {
        revisions: [{ revision: 1, head: first, base: "main", title: "feat: label the axis" }],
        receipts: [],
        published: {
          revision: 1,
          head: first,
          state: "confirmed",
          region: "",
          regionHash: "",
          number: 12,
        },
      } as unknown as TaskDelivery["presentation"],
      completionOffers: [
        { cardId: "card-12", offerId: "offer-1", headSha: first, prNumber: 12, at: 7_800 },
      ],
      mergeAuthorization: approval,
      override: {
        words: "Merge it; the late check is the docs build.",
        holds: ["checks"],
        until: "version",
        head: first,
        at: 7_950,
      } as unknown as TaskDelivery["override"],
    });
    const atFirst = store.changes.forTask("fresh")?.versions[0];
    expect(atFirst).toMatchObject({
      head: first,
      at: 7_000,
      review: { verdict: "pass", at: 7_600 },
      story: {
        revisions: [{ revision: 1, title: "feat: label the axis" }],
        published: { revision: 1, state: "confirmed", number: 12 },
      },
      consent: {
        click: { authorization: "approval-12", status: "standing", at: 7_900 },
        override: { holds: ["checks"], head: first },
      },
    });

    // A second version, checked and published: the slot now names only the
    // newest story and the checks at the new head, and the first version
    // keeps every fact read at it.
    seedDelivery(tasks, "fresh", {
      headSha: second,
      ci: "green",
      ciAt: 8_000,
      checks: {
        headSha: second,
        items: [{ name: "unit-tests", state: "success" }],
        complete: true,
        absenceDeclared: false,
      },
      presentation: {
        revisions: [{ revision: 2, head: second, base: "main", title: "feat: label the axis" }],
        receipts: [],
        published: {
          revision: 2,
          head: second,
          state: "confirmed",
          region: "",
          regionHash: "",
          number: 12,
        },
      } as unknown as TaskDelivery["presentation"],
      mergeAuthorization: { ...approval, status: "superseded", endedAt: 8_100 },
    });
    change = store.changes.forTask("fresh");
    expect(change?.versions.map((v) => [v.seq, v.head, v.checks?.state, v.at])).toEqual([
      [1, first, "green", 7_000],
      [2, second, "green", 8_000],
    ]);
    expect(change?.versions[0]).toEqual({
      ...atFirst,
      consent: {
        ...atFirst?.consent,
        click: { ...atFirst?.consent?.click, status: "superseded" },
      },
    });
    expect(change?.versions[1]).toMatchObject({
      checks: { snapshot: { items: [{ name: "unit-tests", state: "success" }] } },
      review: null,
      story: {
        revisions: [{ revision: 2, title: "feat: label the axis" }],
        published: { revision: 2, state: "confirmed", number: 12 },
      },
      consent: null,
    });

    seedDelivery(tasks, "fresh", { ci: "merged", landedMode: "pr", mergedSha: BASE });
    tasks.close("fresh", { status: "done", reason: "merged", actor: "captain" });
    const closed = tasks.get("fresh");
    expect(closed?.status).toBe("done");
    change = store.changes.forTask("fresh");
    // Read merged on the host with no merge the app sent: not approved
    // (INF-15113).
    expect(change?.receipt).toEqual({
      outcome: "merged",
      origin: "found",
      reason: "merged",
      head: second,
      sha: BASE,
      approved: false,
      at: closed?.closedAt,
    });
    expect(change?.versions).toHaveLength(2);
    expect(change?.updatedAt).toBe(closed?.updatedAt);

    tasks.close("plain", { status: "dropped", reason: "discarded", actor: "captain" });
    expect(store.changes.forTask("plain")?.receipt).toEqual({
      outcome: "discarded",
      reason: "discarded",
      at: tasks.get("plain")?.closedAt,
    });

    // A delivery cleared keeps the change's handle and versions: a fact is never erased.
    store.update("opened", { delivery: null });
    expect(store.changes.forTask("opened")?.handle).toMatchObject({ kind: "mr", number: 7 });
    db.close();

    const again = openDatabase(dir);
    const reread = new TaskStore(again).changes.forTask("fresh");
    expect(reread?.versions).toHaveLength(2);
    expect(reread?.versions[0]?.story?.published).toEqual({
      revision: 1,
      state: "confirmed",
      number: 12,
    });
    expect(reread?.receipt).toMatchObject({ outcome: "merged" });
    again.close();
  });

  it("makes a version only of a head the project's host saw, and attaches what was read at an unpushed head once it is pushed", () => {
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const unpushed = "e".repeat(40);
    seedTask(tasks, {
      id: "work",
      title: "Color the chart",
      status: "running",
      repoId: "chart",
      branch: "fm/task-work",
    });
    // The host's own lines reading of the working copy, an independent review of
    // the committed version and a story prepared at it: none is a push.
    seedDelivery(tasks, "work", {
      mode: "direct-pr",
      changeLines: { base: BASE, head: unpushed, added: 4, deleted: 1, at: 9_000 },
      reviewVerdict: "pass",
      reviewSha: unpushed,
      reviewedAt: 9_100,
      presentation: {
        revisions: [{ revision: 1, head: unpushed, base: "main", title: "feat(chart): color it" }],
        receipts: [],
      } as unknown as TaskDelivery["presentation"],
    });
    expect(store.changes.forTask("work")?.versions).toEqual([]);
    // Pushed and its checks read: the version, with those facts attached.
    seedDelivery(tasks, "work", {
      prNumber: 13,
      headSha: unpushed,
      ci: "pending",
      ciAt: 9_500,
    });
    expect(store.changes.forTask("work")?.versions).toEqual([
      {
        seq: 1,
        head: unpushed,
        at: 9_500,
        checks: {
          state: "pending",
          at: 9_500,
          lines: { base: BASE, added: 4, deleted: 1, at: 9_000 },
        },
        review: { verdict: "pass", at: 9_100 },
        story: { revisions: [{ revision: 1, title: "feat(chart): color it" }] },
        consent: null,
      },
    ]);
  });

  it("keeps the consent of an override given for a version nothing else names any more", () => {
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const first = "1".repeat(40);
    const second = "2".repeat(40);
    seedTask(tasks, {
      id: "work",
      title: "Color the chart",
      status: "running",
      repoId: "chart",
      branch: "fm/task-work",
    });
    // The profile as saved: the override at the first version, the checks already at the second.
    seedDelivery(tasks, "work", {
      mode: "direct-pr",
      prNumber: 14,
      headSha: second,
      ci: "green",
      ciAt: 9_900,
      override: {
        words: "Merge it; the late check is the docs build.",
        holds: ["checks"],
        until: "version",
        head: first,
        at: 9_700,
      } as unknown as TaskDelivery["override"],
    });
    expect(store.changes.forTask("work")?.versions.map((v) => [v.head, v.at, v.consent])).toEqual([
      [
        first,
        9_700,
        {
          override: {
            words: "Merge it; the late check is the docs build.",
            holds: ["checks"],
            until: "version",
            head: first,
            at: 9_700,
          },
        },
      ],
      [second, 9_900, null],
    ]);
    expect(store.changes.forTask("work")?.override).toBeNull();
  });

  it("places the version a declared repair carried the approval to after the one it repaired, whatever the host read in between", () => {
    // docs/task-record.md, "A task's change": versions in the order the host
    // saw them. INF-1884 R5's carried approval, run live, showed a declared
    // repair's head ordered before the approved head the slot still read.
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    seedTask(tasks, {
      id: "work",
      title: "Color the chart",
      status: "running",
      repoId: "chart",
      branch: "fm/task-kept",
    });
    // The profile as saved: the host read the approved head, the crewmate
    // declared the repair, and the read that follows a declaration did not
    // reach the repaired head.
    seedDelivery(tasks, "work", {
      mode: "direct-pr",
      prNumber: 88,
      headSha: APPROVED,
      ci: "green",
      ciAt: 3_800,
      mergeAuthorization: KEPT,
    });
    expect(
      store.changes.forTask("work")?.versions.map((v) => [v.seq, v.head, v.at, v.consent]),
    ).toEqual([
      [
        1,
        APPROVED,
        3_800,
        {
          click: {
            authorization: "approval-1",
            generation: 3,
            card: { id: "card-done", offerId: "offer-2", actionId: "merge" },
            status: "standing",
            at: 4_000,
          },
        },
      ],
      [
        2,
        REPAIRED,
        5_000,
        {
          carried: {
            authorization: "approval-1",
            from: APPROVED,
            impact: "none",
            generation: 2,
            at: 5_000,
          },
        },
      ],
    ]);
    // The next read reaches the repaired head: its version gains the checks
    // read there and keeps its place and date.
    seedDelivery(tasks, "work", { headSha: REPAIRED, ci: "green", ciAt: 5_300 });
    expect(
      store.changes.forTask("work")?.versions.map((v) => [v.seq, v.head, v.at, v.checks?.at]),
    ).toEqual([
      [1, APPROVED, 3_800, 3_800],
      [2, REPAIRED, 5_000, 5_300],
    ]);
  });

  it("reads only the task's own change while a referenced pull request is selected or approved, and after the selection is cleared, through the writers' own order", () => {
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const own = "1".repeat(40);
    const theirs = "9".repeat(40);
    seedTask(tasks, {
      id: "work",
      title: "Watch the release",
      status: "idle",
      repoId: "chart",
      branch: "fm/task-work",
    });
    seedDelivery(tasks, "work", {
      mode: "direct-pr",
      prNumber: 12,
      prUrl: "https://github.com/octo/chart/pull/12",
      changeLabel: "#12",
      headSha: own,
      ci: "green",
      ciAt: 7_000,
      mergeReviews: [
        {
          ...KEPT_REVIEW,
          id: "review-own",
          number: 12,
          headSha: own,
          branch: "fm/task-work",
          at: 7_100,
        },
      ],
    });
    const before = facts(store.changes.forTask("work"));
    expect(before?.versions.map((v) => v.head)).toEqual([own]);
    // check_change(pull) selects the release pull request: the slot's number, page, label
    // and every check read follow it, and the task's own branch stays its own.
    const referenced = {
      ...KEPT_REVIEW,
      id: "review-theirs",
      number: 94,
      headSha: theirs,
      branch: "release-please--branches--main",
      title: "chore(main): release 0.2.0",
      at: 7_200,
    };
    seedDelivery(tasks, "work", {
      mergeReviews: [referenced, ...(tasks.get("work")?.delivery?.mergeReviews ?? [])],
      checkTarget: referenced,
      prNumber: 94,
      prUrl: "https://github.com/octo/chart/pull/94",
      changeLabel: "#94",
      headSha: theirs,
      ci: "green",
      ciAt: 7_300,
      checks: {
        headSha: theirs,
        prNumber: 94,
        items: [{ name: "release", state: "success" }],
        complete: true,
        absenceDeclared: false,
      },
    });
    expect(facts(store.changes.forTask("work"))).toEqual(before);
    // The captain's click merges that pull request: consent to it, and its receipt, are not this change's.
    seedDelivery(tasks, "work", {
      mergeAuthorization: {
        ...KEPT,
        id: "approval-94",
        review: referenced,
        target: { ...KEPT.target, prNumber: 94, branch: referenced.branch },
        approvedHead: theirs,
        lineage: [],
        status: "consumed",
        receipt: { head: theirs, sha: BASE, at: 7_400 },
      },
      ci: "merged",
    });
    expect(facts(store.changes.forTask("work"))).toEqual(before);
    // An override saved by an older app, before it named its pull request, in a
    // slot that records a referenced one, is nobody's: the host cannot tell
    // whose version it was given for (INF-1873).
    seedDelivery(tasks, "work", {
      override: {
        words: "Merge the release; its only check is the upload.",
        holds: ["checks"],
        until: "version",
        head: theirs,
        at: 7_450,
      } as unknown as TaskDelivery["override"],
    });
    expect(facts(store.changes.forTask("work"))).toEqual(before);
    // INF-1884 R2: the check watch reads the release pull request at a newer
    // head after its review; the slot's head and checks follow it, stamped with its number.
    const theirsLater = "8".repeat(40);
    seedDelivery(tasks, "work", {
      headSha: theirsLater,
      ci: "green",
      ciAt: 7_460,
      checks: {
        headSha: theirsLater,
        prNumber: 94,
        items: [{ name: "release", state: "success" }],
        complete: true,
        absenceDeclared: false,
      },
    });
    expect(facts(store.changes.forTask("work"))).toEqual(before);
    // The first mate's override at that head, which no review recorded, names
    // the pull request it was given for (`HoldOverride.prNumber`).
    seedDelivery(tasks, "work", {
      override: {
        words: "Merge the release at its new version; the upload is the only check.",
        holds: ["checks"],
        until: "version",
        head: theirsLater,
        prNumber: 94,
        at: 7_470,
      } as unknown as TaskDelivery["override"],
    });
    expect(facts(store.changes.forTask("work"))).toEqual(before);
    // The writers' own order. open_change clears the selection first, while the
    // slot still names the referenced number and head; naming the own change
    // then writes its number with its head and no reading, and the own reading,
    // stamped with the own number, follows as a separate record.
    seedDelivery(tasks, "work", { checkTarget: undefined });
    expect(facts(store.changes.forTask("work"))).toEqual(before);
    seedDelivery(tasks, "work", {
      prNumber: 12,
      prUrl: "https://github.com/octo/chart/pull/12",
      changeLabel: "#12",
      headSha: own,
      checks: undefined,
      ci: undefined,
      ciAt: undefined,
      ciStartedAt: undefined,
      ciFinishedAt: undefined,
    });
    expect(facts(store.changes.forTask("work"))).toEqual(before);
    const ownChecks = {
      headSha: own,
      prNumber: 12,
      items: [{ name: "unit-tests", state: "success" as const }],
      complete: true,
      absenceDeclared: false,
    };
    seedDelivery(tasks, "work", {
      headSha: own,
      ci: "green",
      ciAt: 7_500,
      checks: ownChecks,
    });
    expect(facts(store.changes.forTask("work"))).toEqual({
      ...before,
      versions: [
        { ...before?.versions[0], checks: { state: "green", at: 7_500, snapshot: ownChecks } },
      ],
    });
  });

  it("binds a reading at a commit both pull requests share by the pull request it names: the own pull request's reading is this change's though a referenced review names the same commit, a reading of a referenced pull request makes no version, and an override saved without its pull request there is neither's", () => {
    // INF-1884 R9 and R10, re-keyed by INF-1873: a pull request another branch
    // opened at the same commit as the task's own is reviewed as referenced.
    // Every reading names the pull request it is of (`CheckSnapshot.prNumber`),
    // so two pull requests sharing a commit never share a reading: the own
    // pull request's is this change's, a referenced one's is theirs; and an
    // override saved there without its pull request is neither change's consent.
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const shared = "1".repeat(40);
    const next = "2".repeat(40);
    const foreign = "9".repeat(40);
    const ownChange = {
      prNumber: 12,
      prUrl: "https://github.com/octo/chart/pull/12",
      changeLabel: "#12",
    };
    const reading = (head: string, state: "pending" | "success", at: number, of = 12) => ({
      headSha: head,
      ci: state === "success" ? ("green" as const) : ("pending" as const),
      ciAt: at,
      checks: {
        headSha: head,
        prNumber: of,
        items: [{ name: "unit-tests", state }],
        complete: state === "success",
        absenceDeclared: false,
      },
    });
    seedTask(tasks, {
      id: "work",
      title: "Label the axis",
      status: "running",
      repoId: "chart",
      branch: "fm/task-work",
    });
    seedDelivery(tasks, "work", {
      mode: "direct-pr",
      ...ownChange,
      ...reading(shared, "pending", 7_000),
    });
    const pending = facts(store.changes.forTask("work"));
    expect(pending?.versions.map((v) => [v.head, v.checks?.state])).toEqual([[shared, "pending"]]);
    // check_change(pull) reviews a pull request another branch opened at the same
    // commit, and the reading under its number, stamped with it, follows it.
    const mirror: MergeReview = {
      ...KEPT_REVIEW,
      id: "review-mirror",
      number: 94,
      headSha: shared,
      branch: "fm/task-mirror",
      title: "feat(chart): label the axis",
      at: 7_100,
    };
    seedDelivery(tasks, "work", {
      mergeReviews: [mirror],
      checkTarget: mirror,
      prNumber: 94,
      prUrl: "https://github.com/octo/chart/pull/94",
      changeLabel: "#94",
      ...reading(shared, "success", 7_200, 94),
    });
    expect(facts(store.changes.forTask("work"))).toEqual(pending);
    // The selection clears, the own change is named again at its head with no
    // reading, and the own reading at the shared commit follows: it names the
    // own pull request, so it is this change's, though the referenced review
    // names the same commit.
    seedDelivery(tasks, "work", { checkTarget: undefined });
    seedDelivery(tasks, "work", {
      ...ownChange,
      headSha: shared,
      checks: undefined,
      ci: undefined,
      ciAt: undefined,
      ciStartedAt: undefined,
      ciFinishedAt: undefined,
    });
    expect(facts(store.changes.forTask("work"))).toEqual(pending);
    const fresh = reading(shared, "success", 7_300);
    seedDelivery(tasks, "work", fresh);
    expect(store.changes.forTask("work")?.versions.map((v) => [v.head, v.checks])).toEqual([
      [shared, { state: "green", at: 7_300, snapshot: fresh.checks }],
    ]);
    // Both branches move to a second commit the record does not hold yet; the
    // mirror is reviewed there and read under its number. open_change then
    // clears the selection, publishes the own story at the pushed head, names
    // the own change at it, and the own reading follows.
    const mirrorNext: MergeReview = { ...mirror, id: "review-mirror-2", headSha: next, at: 7_400 };
    seedDelivery(tasks, "work", {
      mergeReviews: [mirrorNext, mirror],
      checkTarget: mirrorNext,
      prNumber: 94,
      prUrl: "https://github.com/octo/chart/pull/94",
      changeLabel: "#94",
      ...reading(next, "success", 7_500, 94),
    });
    expect(store.changes.forTask("work")?.versions.map((v) => v.head)).toEqual([shared]);
    seedDelivery(tasks, "work", { checkTarget: undefined });
    seedDelivery(tasks, "work", {
      presentation: {
        revisions: [
          { revision: 1, head: next, base: "main", title: "feat(chart): label the axis" },
        ],
        receipts: [],
        publication: {
          revision: 1,
          head: next,
          state: "confirmed",
          region: "",
          regionHash: "",
          number: 12,
        },
      } as unknown as TaskDelivery["presentation"],
    });
    seedDelivery(tasks, "work", {
      ...ownChange,
      headSha: next,
      checks: undefined,
      ci: undefined,
      ciAt: undefined,
      ciStartedAt: undefined,
      ciFinishedAt: undefined,
    });
    const freshNext = reading(next, "success", 7_600);
    seedDelivery(tasks, "work", freshNext);
    expect(store.changes.forTask("work")?.versions).toEqual([
      {
        seq: 1,
        head: shared,
        at: 7_000,
        checks: { state: "green", at: 7_300, snapshot: fresh.checks },
        review: null,
        story: null,
        consent: null,
      },
      {
        seq: 2,
        head: next,
        at: 7_600,
        checks: { state: "green", at: 7_600, snapshot: freshNext.checks },
        review: null,
        story: {
          revisions: [{ revision: 1, title: "feat(chart): label the axis" }],
          published: { revision: 1, state: "confirmed", number: 12 },
        },
        consent: null,
      },
    ]);
    // An override saved by an older app without its pull request, in a slot
    // that records a referenced one, is consent the host cannot place: it was
    // given for one of two pull requests' versions, so it is neither's (R10).
    const legacyOverride = {
      words: "Merge it; the unit tests are its only check.",
      holds: ["checks"],
      until: "version",
      head: next,
      at: 7_650,
    };
    seedDelivery(tasks, "work", {
      override: legacyOverride as unknown as TaskDelivery["override"],
    });
    expect(store.changes.forTask("work")?.versions.map((v) => v.consent)).toEqual([null, null]);
    expect(store.changes.forTask("work")?.override).toBeNull();
    // The boundary: a reading stamped with a referenced pull request's number
    // makes no version, whatever number the slot names beside it.
    const other: MergeReview = {
      ...mirror,
      id: "review-other",
      number: 95,
      headSha: foreign,
      branch: "release-please--branches--main",
      title: "chore(main): release 0.2.0",
      at: 7_700,
    };
    seedDelivery(tasks, "work", {
      mergeReviews: [other, mirrorNext, mirror],
      ...reading(foreign, "success", 7_800, 95),
    });
    expect(store.changes.forTask("work")?.versions.map((v) => [v.head, v.checks?.at])).toEqual([
      [shared, 7_300],
      [next, 7_600],
    ]);
  });

  it("binds a reading to the pull request it names: the own pull request's reading at a commit only a referenced review names so far is this change's version", () => {
    // INF-1884 R9 (round 6), re-keyed by INF-1873: an ordinary check_change or
    // check-watch read writes the own number and the head with its checks
    // together, stamped with the pull request it is of, and needs no earlier
    // own fact at that head. The number it names is what binds it, so the
    // reading at a commit only a referenced review names so far is this
    // change's, with no record age or head set to consult.
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const first = "1".repeat(40);
    const shared = "2".repeat(40);
    const ownChange = {
      prNumber: 12,
      prUrl: "https://github.com/octo/chart/pull/12",
      changeLabel: "#12",
    };
    const reading = (head: string, at: number, of: number) => ({
      headSha: head,
      ci: "green" as const,
      ciAt: at,
      checks: {
        headSha: head,
        prNumber: of,
        items: [{ name: "unit-tests", state: "success" as const }],
        complete: true,
        absenceDeclared: false,
      },
    });
    const mirror = (id: string, head: string, at: number): MergeReview => ({
      ...KEPT_REVIEW,
      id,
      number: 94,
      headSha: head,
      branch: "fm/task-mirror",
      title: "feat(chart): label the axis",
      at,
    });
    const owned = (id: string, head: string, at: number): MergeReview => ({
      ...KEPT_REVIEW,
      id,
      number: 12,
      headSha: head,
      branch: "fm/task-work",
      at,
    });
    const selection = {
      prNumber: 94,
      prUrl: "https://github.com/octo/chart/pull/94",
      changeLabel: "#94",
    };
    const cleared = {
      checks: undefined,
      ci: undefined,
      ciAt: undefined,
      ciStartedAt: undefined,
      ciFinishedAt: undefined,
    };
    seedTask(tasks, {
      id: "since",
      title: "Label the axis",
      status: "running",
      repoId: "chart",
      branch: "fm/task-work",
    });
    expect(store.changes.forTask("since")?.versions).toEqual([]);
    // check_change(pull) reviews a pull request another branch opened at a commit the
    // own branch does not have yet, and reads it under its number.
    const review = mirror("review-mirror", shared, 7_100);
    seedDelivery(tasks, "since", {
      mode: "direct-pr",
      mergeReviews: [review],
      checkTarget: review,
      ...selection,
      ...reading(shared, 7_200, 94),
    });
    expect(store.changes.forTask("since")?.versions).toEqual([]);
    // check_change(pull) of the own pull request at its first head: the owned review
    // clears the selection, and the reading under the own number follows.
    const own = owned("review-own", first, 7_300);
    seedDelivery(tasks, "since", { mergeReviews: [own, review], checkTarget: undefined });
    seedDelivery(tasks, "since", { ...ownChange, headSha: first, ...cleared });
    const atFirst = reading(first, 7_400, 12);
    seedDelivery(tasks, "since", atFirst);
    expect(store.changes.forTask("since")?.versions.map((v) => [v.head, v.checks])).toEqual([
      [first, { state: "green", at: 7_400, snapshot: atFirst.checks }],
    ]);
    // The own branch moves to the shared commit and the own pull request is read
    // there: the first own fact at that commit, before any publication, offer or
    // review names it, while the referenced review still does. It names the own
    // pull request, so it is this change's version.
    const atShared = reading(shared, 7_500, 12);
    seedDelivery(tasks, "since", atShared);
    expect(store.changes.forTask("since")?.versions.map((v) => [v.head, v.checks])).toEqual([
      [first, { state: "green", at: 7_400, snapshot: atFirst.checks }],
      [shared, { state: "green", at: 7_500, snapshot: atShared.checks }],
    ]);
    expect(store.changes.forTask("since")?.handle?.number).toBe(12);
  });

  it("refreshes what the slot says at a head the change already holds, though no pushed-head fact names it any more", () => {
    // INF-1884 R7: a review, a lines reading or a story at an earlier version
    // attaches to it after a newer push moved the slot's head and checks on.
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const first = "1".repeat(40);
    const second = "2".repeat(40);
    seedTask(tasks, {
      id: "work",
      title: "Color the chart",
      status: "running",
      repoId: "chart",
      branch: "fm/task-work",
    });
    seedDelivery(tasks, "work", {
      mode: "direct-pr",
      prNumber: 12,
      headSha: first,
      ci: "green",
      ciAt: 8_000,
    });
    seedDelivery(tasks, "work", { headSha: second, ci: "pending", ciAt: 8_100 });
    expect(store.changes.forTask("work")?.versions.map((v) => [v.head, v.checks])).toEqual([
      [first, { state: "green", at: 8_000 }],
      [second, { state: "pending", at: 8_100 }],
    ]);
    seedDelivery(tasks, "work", {
      reviewVerdict: "pass",
      reviewSha: first,
      reviewRisk: "low",
      reviewedAt: 8_200,
      reviewChange: "reading-1",
      changeLines: { base: BASE, head: first, added: 4, deleted: 1, at: 8_150 },
      presentation: {
        revisions: [{ revision: 1, head: first, base: "main", title: "feat(chart): color it" }],
        receipts: [],
      } as unknown as TaskDelivery["presentation"],
    });
    expect(store.changes.forTask("work")?.versions).toEqual([
      {
        seq: 1,
        head: first,
        at: 8_000,
        checks: {
          state: "green",
          at: 8_000,
          lines: { base: BASE, added: 4, deleted: 1, at: 8_150 },
        },
        review: { verdict: "pass", risk: "low", at: 8_200, reading: "reading-1" },
        story: { revisions: [{ revision: 1, title: "feat(chart): color it" }] },
        consent: null,
      },
      {
        seq: 2,
        head: second,
        at: 8_100,
        checks: { state: "pending", at: 8_100 },
        review: null,
        story: null,
        consent: null,
      },
    ]);
  });

  it("replaces a version's check reading and its review whole, and keeps its lines and the earlier version's last reading", () => {
    // INF-1884 R8: a rerun's reading no longer names the finish time the last
    // one had, and a new review no longer names the reading the last one rested on.
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    const store = new TaskStore(db);
    const first = "1".repeat(40);
    const second = "2".repeat(40);
    const snapshot = (state: "pending" | "success") => ({
      headSha: first,
      items: [{ name: "unit-tests", state }],
      complete: state === "success",
      absenceDeclared: false,
    });
    seedTask(tasks, {
      id: "work",
      title: "Color the chart",
      status: "running",
      repoId: "chart",
      branch: "fm/task-work",
    });
    seedDelivery(tasks, "work", {
      mode: "direct-pr",
      prNumber: 12,
      headSha: first,
      ci: "pending",
      ciAt: 8_000,
      ciStartedAt: 7_900,
      checks: snapshot("pending"),
      changeLines: { base: BASE, head: first, added: 4, deleted: 1, at: 7_950 },
    });
    const lines = { base: BASE, added: 4, deleted: 1, at: 7_950 };
    const checksOf = () => store.changes.forTask("work")?.versions.map((v) => v.checks);
    expect(checksOf()).toEqual([
      { state: "pending", snapshot: snapshot("pending"), at: 8_000, startedAt: 7_900, lines },
    ]);
    seedDelivery(tasks, "work", {
      ci: "green",
      ciAt: 8_100,
      ciStartedAt: 7_900,
      ciFinishedAt: 8_090,
      checks: snapshot("success"),
    });
    expect(checksOf()).toEqual([
      {
        state: "green",
        snapshot: snapshot("success"),
        at: 8_100,
        startedAt: 7_900,
        finishedAt: 8_090,
        lines,
      },
    ]);
    // A rerun at the same head: the reading clears the finish, and the record follows it.
    seedDelivery(tasks, "work", {
      ci: "pending",
      ciAt: 8_200,
      ciStartedAt: 8_150,
      ciFinishedAt: undefined,
      checks: snapshot("pending"),
    });
    expect(checksOf()).toEqual([
      { state: "pending", snapshot: snapshot("pending"), at: 8_200, startedAt: 8_150, lines },
    ]);
    seedDelivery(tasks, "work", {
      reviewVerdict: "findings",
      reviewSha: first,
      reviewRisk: "medium",
      reviewRiskNote: "The legend overlaps.",
      reviewedAt: 8_300,
      reviewChange: "reading-1",
    });
    const reviewOf = () => store.changes.forTask("work")?.versions.map((v) => v.review);
    expect(reviewOf()).toEqual([
      {
        verdict: "findings",
        risk: "medium",
        riskNote: "The legend overlaps.",
        at: 8_300,
        reading: "reading-1",
      },
    ]);
    seedDelivery(tasks, "work", {
      reviewVerdict: "pass",
      reviewRisk: undefined,
      reviewRiskNote: undefined,
      reviewedAt: 8_400,
      reviewChange: undefined,
    });
    expect(reviewOf()).toEqual([{ verdict: "pass", at: 8_400 }]);
    // A newer push: the earlier version keeps its last reading and review.
    seedDelivery(tasks, "work", {
      headSha: second,
      ci: "pending",
      ciAt: 8_500,
      ciStartedAt: undefined,
      checks: undefined,
    });
    expect(
      store.changes.forTask("work")?.versions.map((v) => [v.head, v.checks, v.review]),
    ).toEqual([
      [
        first,
        { state: "pending", snapshot: snapshot("pending"), at: 8_200, startedAt: 8_150, lines },
        { verdict: "pass", at: 8_400 },
      ],
      [second, { state: "pending", at: 8_500 }, null],
    ]);
  });

  it("gives a change only to work on a project the app manages, on a branch, that the host did not raise on another change", () => {
    const { db, tasks } = setup();
    addProject(db, "chart", "github");
    addProject(db, "home", "github", "personal");
    const store = new TaskStore(db);
    seedTask(tasks, {
      id: "work",
      title: "Color the chart",
      status: "running",
      repoId: "chart",
      branch: "fm/task-work",
    });
    seedTask(tasks, { id: "queued", title: "Not started", status: "queued", repoId: "chart" });
    seedTask(tasks, {
      id: "answer",
      title: "Which chart?",
      status: "running",
      kind: "question",
      repoId: "chart",
      branch: "fm/task-answer",
    });
    seedTask(tasks, {
      id: "review",
      title: "Review the pull request",
      status: "running",
      repoId: "chart",
      branch: "fm/task-review",
      parentId: "work",
      shape: { kind: "review", kind_source: "host:review" } as unknown as WorkShape,
    });
    seedTask(tasks, {
      id: "home",
      title: "Note in the workspace",
      status: "running",
      repoId: "home",
      branch: "main",
    });
    seedDelivery(tasks, "home", { mode: "in-place" });
    seedTask(tasks, {
      id: "nowhere",
      title: "No project",
      status: "running",
      branch: "fm/task-nowhere",
    });
    seedTask(tasks, {
      id: "unknown",
      title: "A project the app no longer has",
      status: "running",
      repoId: "gone",
      branch: "fm/task-unknown",
    });
    expect(Object.keys(byTask(store))).toEqual(["work"]);
    // A task's hard delete takes its change with it.
    tasks.close("work", { status: "dropped", reason: "cancelled", actor: "host" });
    expect(store.changes.forTask("work")?.receipt).toMatchObject({
      outcome: "closed",
      reason: "cancelled",
    });
    store.delete("work");
    expect(store.changes.list()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM change_versions").get()).toEqual({ n: 0 });
  });
});
