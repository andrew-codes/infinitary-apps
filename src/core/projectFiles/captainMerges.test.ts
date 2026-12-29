/**
 * Which merges count as the captain's for a file rule's text (INF-8221's
 * approved plan, the captain's file_changes answer: "At once when you merged
 * it; one Apply click otherwise"), and every merge the app makes counts,
 * whoever sent it (INF-14974, the captain's words: "Autonomy merges should
 * count the same as merges I clicked myself"), only when the host put in the
 * version its approval covers (INF-15113). The receipts come from the real
 * task record: merges the captain's click, the project's autonomy and a
 * standing direction approved, one found merged on the host with no
 * approval, and a change discarded unmerged; in a project that lives only on
 * the computer, a local land the captain's click sent and one the app sent
 * (INF-14971); on a plain Git host, the push the click or autonomy sent; a
 * kept approval's merge at every version the host may put in; and a GitLab
 * fast-forward merge read back merged (INF-15659).
 */
import { expect, it } from "vitest";
import { insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";
import {
  HEAD as SETTLE_HEAD,
  settleWorld,
  standingApproval,
  TASK,
} from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { ForgePull } from "../forge";
import type { PrOutcome } from "../orchestrator/changeMerge";
import { mergedReceipt } from "../orchestrator/mergeHostState";
import { ChangeStore } from "../storage/changeStore";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeReceipt } from "../storage/decisionStore";
import type { MergeAuthorization, MergeRepairStep, TaskDelivery } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { captainMergeCommits } from "./captainMerges";

const CAPTAIN_SHA = "1".repeat(40);
const AUTONOMY_SHA = "2".repeat(40);
const LOCAL_SHA = "3".repeat(40);
const LOCAL_FROM = "4".repeat(40);
const APP_LANDED_SHA = "5".repeat(40);
const DIRECTION_SHA = "6".repeat(40);
const OUTSIDE_SHA = "7".repeat(40);
const HEAD = "a".repeat(40);
/** Where main stood before a merge read back, as a GitLab fast-forward's merged diff version starts. */
const BEFORE_MERGE = "286939ec6c4f91e58e412df21f233f079142d02e";

function approval(issuer: MergeAuthorization["issuer"], number: number, sha: string) {
  return {
    version: 1,
    id: `approval-${number}`,
    generation: 1,
    issuer,
    at: 4_000,
    card: { id: `card-${number}`, offerId: "offer-1", actionId: "merge", interactionId: "click" },
    target: {
      repoId: "harbour",
      host: "github.com",
      owner: "octo",
      name: "harbour",
      prNumber: number,
      branch: `inf/task-${number}`,
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead: HEAD,
    lineage: [],
    proceedWithOpen: false,
    status: "standing",
    receipt: { head: HEAD, sha, at: 5_000 },
  } satisfies MergeAuthorization;
}

function delivery(number: number): Partial<TaskDelivery> {
  return {
    mode: "direct-pr",
    prNumber: number,
    prUrl: `https://github.com/octo/harbour/pull/${number}`,
    changeLabel: `#${number}`,
    headSha: HEAD,
    ci: "green",
    ciAt: 4_500,
  };
}

it("counts every merge the app made, by the captain's click, autonomy or a direction, never one made outside it or an unmerged change", () => {
  const db = openInMemoryDatabase();
  db.prepare(
    "INSERT INTO repos (id, path, name, added_at, setup_kind, origin, forge_kind, forge_host, delivery, autonomy, kind) VALUES ('harbour', '/fleet/harbour', 'harbour', 1, 'clone', 'https://github.com/octo/harbour.git', 'github', 'github.com', 'direct-pr', 0, 'project')",
  ).run();
  let now = 10_000;
  const tasks = new TaskService({ db, strict: true, now: () => (now += 1_000) });
  const seeded = [
    { id: "clicked", number: 11, merge: approval("captain", 11, CAPTAIN_SHA) },
    { id: "autonomous", number: 12, merge: approval("autonomy", 12, AUTONOMY_SHA) },
    { id: "directed", number: 14, merge: approval("direction", 14, DIRECTION_SHA) },
    // A teammate merged it on the host: the reading names its commit, and no approval of the app's sent it.
    { id: "outside", number: 15, merged: OUTSIDE_SHA },
    { id: "discarded", number: 13 },
  ];
  for (const one of seeded) {
    seedTask(tasks, {
      id: one.id,
      title: `Change ${one.number}`,
      status: "idle",
      repoId: "harbour",
      branch: `inf/task-${one.number}`,
    });
    seedDelivery(tasks, one.id, {
      ...delivery(one.number),
      ...(one.merge ? { mergeAuthorization: one.merge } : {}),
      ...(one.merged ? { ci: "merged", mergedSha: one.merged } : {}),
    });
  }
  tasks.close("discarded", { status: "dropped", reason: "discarded", actor: "captain" });
  const changes = new ChangeStore(db).list();
  expect(changes.map((change) => change.receipt?.outcome ?? null).sort()).toEqual([
    "discarded",
    "merged",
    "merged",
    "merged",
    "merged",
  ]);
  expect(changes.find((change) => change.receipt?.sha === OUTSIDE_SHA)?.receipt?.outcome).toBe(
    "merged",
  );
  expect(
    captainMergeCommits(changes, "harbour")
      .map((merge) => merge.sha)
      .sort(),
  ).toEqual([CAPTAIN_SHA, AUTONOMY_SHA, DIRECTION_SHA]);
  expect(captainMergeCommits(changes, "lighthouse")).toEqual([]);
});

it("counts a local land the captain's click sent and one the app sent, each with the commits it brought", () => {
  const db = openInMemoryDatabase();
  seedProject(db, { id: "tideway", name: "tideway", path: "/fleet/tideway", setupKind: "adopt" });
  const tasks = new TaskService({ db, strict: true, now: () => 10_000 });
  const lands = [
    { id: "clicked", sha: LOCAL_SHA, landedBy: "captain" as const },
    { id: "autonomous", sha: APP_LANDED_SHA },
    // A branch already merged by hand: the land brought nothing in and names no commit.
    { id: "by-hand" },
  ];
  for (const land of lands) {
    seedTask(tasks, {
      id: land.id,
      title: `Land ${land.id}`,
      status: "idle",
      repoId: "tideway",
      branch: `inf/${land.id}`,
    });
    seedDelivery(tasks, land.id, { mode: "local-only", headSha: land.sha ?? HEAD });
    tasks.close(land.id, {
      status: "done",
      reason: "landed",
      actor: "firstmate",
      delivery: {
        landedMode: "fast-forward",
        landedHead: land.sha ?? HEAD,
        ...(land.sha ? { mergedSha: land.sha, landedFrom: LOCAL_FROM } : {}),
        ...(land.landedBy ? { landedBy: land.landedBy } : {}),
      },
    });
  }
  const changes = new ChangeStore(db).list();
  expect(changes.map((change) => change.receipt?.outcome)).toEqual(["merged", "merged", "merged"]);
  expect(
    captainMergeCommits(changes, "tideway").sort((a, b) => a.sha.localeCompare(b.sha)),
  ).toEqual([
    { sha: LOCAL_SHA, from: LOCAL_FROM },
    { sha: APP_LANDED_SHA, from: LOCAL_FROM },
  ]);
});

// Intent: INF-14974, on a plain Git host the push the captain's merge card
// click sends counts as his, every commit from where the default branch
// stood to the head it left it at, and so does the app's merge under
// autonomy ("Autonomy merges should count the same as merges I clicked
// myself"). Through the real settle, consumed approval and change record,
// from the receipt the merge answers.
it.each([
  { who: "the captain's click", issuer: "captain", actor: "captain" },
  { who: "the app under autonomy", issuer: "autonomy", actor: "app" },
] as const)(
  "a plain Git push $who sent counts as the captain's, with its whole range",
  async ({ issuer, actor }) => {
    const world = settleWorld();
    world.live.autonomy = issuer === "autonomy";
    seedDelivery(world.tasks, TASK, { mergeAuthorization: standingApproval({ issuer }) });
    world.merge = async (guard) => {
      const refusal = guard?.beforeDispatch(SETTLE_HEAD);
      return refusal
        ? { ok: false, text: `Cannot merge: ${refusal}` }
        : {
            ok: true,
            text: "Merged on git.example.com.",
            receipt: { head: SETTLE_HEAD, sha: SETTLE_HEAD, from: LOCAL_FROM },
          };
    };

    if (actor === "captain") await world.settle.reportCardSettle(TASK, "merge-pr");
    else await world.kept.runMergeAuthorization(TASK);

    expect(world.tasks.get(TASK)).toMatchObject({ status: "done", closedReason: "merged" });
    const changes = new ChangeStore(world.db).list();
    expect(changes.find((change) => change.taskId === TASK)?.receipt).toMatchObject({
      outcome: "merged",
      sha: SETTLE_HEAD,
      from: LOCAL_FROM,
    });
    expect(captainMergeCommits(changes, "project")).toEqual([
      { sha: SETTLE_HEAD, from: LOCAL_FROM },
    ]);
  },
);

// Intent: INF-14974, "Autonomy merges should count the same as merges I
// clicked myself": the first mate's own merge of a pull request, with no
// standing approval, under the project's autonomy, counts as the
// captain's, and on a plain Git host so does every commit its push brought
// in, as for the click; the same pull request found already merged on the
// host, which the app did not send, does not. Through the real settle and
// change record.
it.each([
  { who: "the first mate's own merge under autonomy", already: false, from: undefined },
  { who: "the first mate's own plain Git push", already: false, from: LOCAL_FROM },
  { who: "a merge found already made on the host", already: true, from: undefined },
] as const)("a pull request $who: counted only when the app sent it", async ({ already, from }) => {
  const world = settleWorld();
  world.live.autonomy = true;
  world.merge = async (guard) => {
    expect(guard).toBeUndefined();
    return {
      ok: true,
      text: "Merged on GitHub.",
      receipt: {
        head: SETTLE_HEAD,
        sha: AUTONOMY_SHA,
        ...(from ? { from } : {}),
        ...(already ? { already } : {}),
      },
    };
  };

  await expect(world.settle.settleTaskDetailed(TASK, "merge-pr")).resolves.toMatchObject({
    ok: true,
  });

  expect(world.tasks.get(TASK)).toMatchObject({ status: "done", closedReason: "merged" });
  const changes = new ChangeStore(world.db).list();
  expect(changes.find((change) => change.taskId === TASK)?.receipt).toMatchObject({
    outcome: "merged",
    sha: AUTONOMY_SHA,
  });
  expect(captainMergeCommits(changes, "project")).toEqual(
    already ? [] : [{ sha: AUTONOMY_SHA, ...(from ? { from, source: SETTLE_HEAD } : {}) }],
  );
});

// Intent: INF-15659, a GitLab merge request merged by fast-forward with
// squash off and read back merged (`alreadyMerged`, after GitLab answered
// the merge as still merging, its answer was lost, or it was found merged)
// names the head it left main at and the merged diff version's start on its
// receipt, so a read-back that counts as the app's merge counts every commit
// it landed; found merged, as this one is, it still waits. The pull carries
// what GitLabForge.pull reads for such a merge (its own test owns that
// reading), through the real settle, consumed approval and change record.
it("a GitLab fast-forward merge read back merged keeps where main stood on its receipt, and waits when found", async () => {
  const world = settleWorld();
  seedDelivery(world.tasks, TASK, { mergeAuthorization: standingApproval({ issuer: "captain" }) });
  const pull: ForgePull = {
    ...(world.live.pull as ForgePull),
    state: "closed",
    merged: true,
    headSha: SETTLE_HEAD,
    mergedSha: SETTLE_HEAD,
    mergedFrom: BEFORE_MERGE,
  };
  world.merge = async () => ({
    ok: true,
    text: "!23 is already merged on gitlab.com.",
    receipt: mergedReceipt(pull),
  });

  await world.settle.reportCardSettle(TASK, "merge-pr");

  expect(world.tasks.get(TASK)).toMatchObject({ status: "done", closedReason: "merged" });
  const changes = new ChangeStore(world.db).list();
  expect(changes.find((change) => change.taskId === TASK)?.receipt).toMatchObject({
    outcome: "merged",
    sha: SETTLE_HEAD,
    from: BEFORE_MERGE,
    approved: false,
  });
  expect(captainMergeCommits(changes, "project")).toEqual([]);
});

// Intent: INF-14974, the same words: the first mate's own merge that keeps
// its task open, because a question of the crewmate's is still up, counts
// as the captain's at once, not only at the task's later close.
it("the first mate's own merge that keeps its task open counts as the captain's", async () => {
  const world = settleWorld();
  world.live.autonomy = true;
  world.cards.emitCrewmateCard(
    TASK,
    {
      title: "Which unit should the meter show?",
      body: "<p>Amps or volts?</p>",
      actions: [
        { id: "amps", label: "Amps", default: true },
        { id: "volts", label: "Volts" },
      ],
    },
    "Meter",
  );
  world.merge = async () => ({
    ok: true,
    text: "Merged on GitHub.",
    receipt: { head: SETTLE_HEAD, sha: AUTONOMY_SHA },
  });

  await world.settle.settleTaskDetailed(TASK, "merge-pr");

  expect(world.tasks.get(TASK)).toMatchObject({ status: "active", delivery: { ci: "merged" } });
  expect(captainMergeCommits(new ChangeStore(world.db).list(), "project")).toEqual([
    { sha: AUTONOMY_SHA },
  ]);
});

// Intent: INF-14974 keeps the task's next change as it was: after the first
// mate's own merge keeps its task open, the task's next pull request reads
// open, not merged at the earlier commit, and so names no merge for project
// files. The delivery is seeded as the kept-open merge above leaves it; the
// next pull request is noted through the real check reading.
it("a task's next pull request after a merge that kept it open reads open", async () => {
  const world = setup();
  await insertDirectPrTask(world.tasks, world.repos);
  const repoId = world.tasks.get("ab12cd34")?.repoId ?? "";
  world.repos.configure(repoId, { origin: "https://github.com/x/y.git" });
  const noted = (number: number, headSha: string) =>
    world.service.checks.noteChange("ab12cd34", {
      change: {
        number,
        url: `https://github.com/x/y/pull/${number}`,
        branch: "fm/task-ab12cd34",
        headSha,
        title: "fix: ship it",
      },
      forge: world.forge,
    });
  noted(71, HEAD);
  seedDelivery(world.tasks, "ab12cd34", {
    ci: "merged",
    headSha: HEAD,
    mergedSha: AUTONOMY_SHA,
    mergedByApp: true,
  });

  noted(72, "b".repeat(40));

  const changes = new ChangeStore(world.db).list();
  const next = changes.find((change) => change.handle?.number === 72);
  expect(next).toBeDefined();
  expect(next?.receipt?.outcome).not.toBe("merged");
  expect(captainMergeCommits(next ? [next] : [], repoId)).toEqual([]);
});

const REPAIRED = "b".repeat(40);
const LATER = "c".repeat(40);
const MERGE_SHA = "8".repeat(40);
const DIRECTION = {
  id: "d-meter",
  revision: 1,
  words: "Merge meter-only changes",
  head: SETTLE_HEAD,
  row: 2,
  cardId: "card-done",
};

// Intent: INF-15113, filed from INF-15106's review of INF-14974: "a later
// push to an approved pull request merged on the host can change a rule
// prompt that runs without Apply". A kept merge approval's merge, whoever
// issued it, counts as the captain's for project files only when the app
// sent it and the host put in a version the approval covers: its approved
// head, or one an accepted repair carried it to. A merge the app found
// already made on the host, even of a covered version, and one where the
// host put in a later push, wait for Apply; a found merge waits even when
// the host names where the branch stood before it (INF-15659: GitLab's
// fast-forward, `ForgePull.mergedFrom`). Bounded check: every issuer,
// every version the approval stands at, every answer the merge can give,
// and the task closing or staying open, through the real settle, kept
// approval, change record and captainMergeCommits. A direction's approval
// never merges at a repair (it asks again there), so it stands only at its
// approved head.
it("counts a kept approval's merge only when the app sent it and the host put in a version the approval covers", async () => {
  const issuers = ["captain", "autonomy", "direction"] as const;
  const stands = ["approved", "repaired"] as const;
  const answers = [
    "sent",
    "host put in a later push",
    "found merged",
    "found merged later",
  ] as const;
  const ends = ["closes", "stays open"] as const;
  const step: MergeRepairStep = {
    fromHead: SETTLE_HEAD,
    toHead: REPAIRED,
    newBase: "9".repeat(40),
    impact: "none",
    changedPaths: [],
    evidence: "The repair only took in newer work from main.",
    validation: "pnpm check:changed passed",
    generation: 1,
    at: 2,
  };
  const expected: string[] = [];
  const actual: string[] = [];
  for (const issuer of issuers)
    for (const at of stands)
      for (const answer of answers)
        for (const end of ends) {
          if (issuer === "direction" && at === "repaired") continue;
          const name = `${issuer}, at the ${at} version, ${answer}, task ${end}`;
          expected.push(`${name}: ${answer === "sent" ? "counts" : "waits"}`);
          const head = at === "repaired" ? REPAIRED : SETTLE_HEAD;
          const decision = {
            head: SETTLE_HEAD,
            row: DIRECTION.row,
            version: "reading1",
            stateSha: "state",
            contextSha: "context",
            choice: `merge:d:${DIRECTION.id}`,
            direction: { id: DIRECTION.id, revision: DIRECTION.revision, words: DIRECTION.words },
          } satisfies MergeReceipt;
          const world = settleWorld(
            issuer === "direction" ? { mergeDecision: () => decision } : {},
          );
          world.live.autonomy = issuer === "autonomy";
          if (world.live.pull) world.live.pull = { ...world.live.pull, headSha: head };
          if (end === "stays open")
            world.cards.emitCrewmateCard(
              TASK,
              {
                title: "Which unit should the meter show?",
                body: "<p>Amps or volts?</p>",
                actions: [
                  { id: "amps", label: "Amps", default: true },
                  { id: "volts", label: "Volts" },
                ],
              },
              "Meter",
            );
          seedDelivery(world.tasks, TASK, {
            headSha: head,
            mergeAuthorization: standingApproval({
              issuer,
              lineage: at === "repaired" ? [step] : [],
              proceedWithOpen: end === "stays open",
              ...(issuer === "direction" ? { direction: DIRECTION } : {}),
            }),
          });
          // The receipts the real merge answers: changeMerge's put-in at the
          // version it sent, or at the later push a host whose merge names
          // no version put in instead, and alreadyMerged's for a pull
          // request the host reads merged.
          const found = (headSha: string) =>
            mergedReceipt({
              ...(world.live.pull as ForgePull),
              state: "closed",
              merged: true,
              headSha,
              mergedSha: MERGE_SHA,
              mergedFrom: BEFORE_MERGE,
            });
          const receipts: Record<(typeof answers)[number], NonNullable<PrOutcome["receipt"]>> = {
            sent: { head, sha: MERGE_SHA },
            "host put in a later push": { head: LATER, sha: MERGE_SHA, newer: true },
            "found merged": found(head),
            "found merged later": found(LATER),
          };
          let sent = 0;
          world.merge = async (guard) => {
            sent += 1;
            if (guard?.head !== head) return { ok: false, text: `guard at ${guard?.head}` };
            const refusal = answer.startsWith("found") ? undefined : guard.beforeDispatch(head);
            return refusal
              ? { ok: false, text: `Cannot merge: ${refusal}` }
              : { ok: true, text: "Merged on GitHub.", receipt: receipts[answer] };
          };

          if (issuer === "captain") await world.settle.reportCardSettle(TASK, "merge-pr");
          else await world.kept.runMergeAuthorization(TASK);

          const change = new ChangeStore(world.db).list().find((one) => one.taskId === TASK);
          const counted = captainMergeCommits(change ? [change] : [], "project");
          const record = world.tasks.get(TASK);
          const ended = `${issuer}, at the ${at} version, ${answer}, task ${
            record?.status === "done" ? "closes" : "stays open"
          }`;
          actual.push(
            sent !== 1 || change?.receipt?.outcome !== "merged"
              ? `${ended}: not merged (${record?.delivery?.mergeAuthorization?.status})`
              : `${ended}: ${
                  JSON.stringify(counted) === JSON.stringify([{ sha: MERGE_SHA }])
                    ? "counts"
                    : counted.length
                      ? JSON.stringify(counted)
                      : "waits"
                }`,
          );
        }
  expect(actual).toEqual(expected);
  expect(actual).toHaveLength(40);
});
