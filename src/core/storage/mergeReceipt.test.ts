import { expect, it } from "vitest";
import { tmpUserData } from "../../../tests/helpers/migrations";
import { FakeForge } from "../../../tests/helpers/prCiHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { ForgeError, unconfirmedMerge } from "../forge";
import { sendMerge } from "../forge/sendMerge";
import { captainMergeCommits } from "../projectFiles/captainMerges";
import { seedTask } from "../tasks/seedTask";
import { exportTaskRecords, parseTaskExport } from "../tasks/taskExport";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { currentReceipt } from "./changeProjection";
import { openDatabase, openInMemoryDatabase } from "./db";
import { changeOutcome, type MergeResult, mergeResult } from "./mergeReceipt";
import { MERGE_RECEIPTS, MIGRATIONS } from "./migrations";
import { TaskStore } from "./taskRecords";

// Approved merge-outcome plan, docs/project-files.md, “Which text runs”. The
// versions come from the four repairs cited by the plan. Only a matching send
// or an unremoved handoff of this request may credit the landed range.
const head = "fceaa499b8eb284752baa16503389feaa8ced137";
const later = "406be23b8578938a78b70a629499d79699a78b47";
const end = "eb7a199d660d1073884a5f6bb6ed50e7225405be";
const base = "c2adab5ffb0d4e4a33550c68267aaf471574000f";
const methods = {
  github: ["merge", "squash", "rebase"],
  gitlab: ["merge", "squash", "fast-forward"],
  bitbucket: ["merge", "squash", "rebase"],
  git: ["push"],
  none: ["merge", "fast-forward"],
} as const;
const paths = [
  "sent",
  "lost answer",
  "later push",
  "found",
  "queued",
  "removed",
  "another request",
  "unknown",
  "refused",
] as const;

it("bounds receipt attribution across every host, method and outcome path", async () => {
  let cases = 0;
  for (const kind of Object.keys(methods) as (keyof typeof methods)[])
    for (const method of methods[kind])
      for (const path of paths) {
        const label = `${kind} ${method} ${path}`;
        const sha = method === "fast-forward" || method === "push" ? head : end;
        const range =
          method === "fast-forward" ||
          method === "push" ||
          (kind === "github" && method === "rebase") ||
          kind === "none";
        const reading = { head, sha, from: range ? base : undefined };
        const forge = new FakeForge({ kind });
        const change = { number: 23, url: null, branch: "inf/merge-outcomes", headSha: head };
        let result: MergeResult | undefined;
        if (path === "sent" || path === "unknown" || path === "refused" || path === "queued") {
          if (kind === "none") {
            // Local Git has neither a host queue nor an asynchronous result.
            if (path !== "sent") continue;
            result = mergeResult(reading, { sent: head }, true);
          } else {
            if (path === "refused")
              forge.fail.putIn = new ForgeError("refused", "Head branch was modified");
            forge.mergeAnswer =
              path === "unknown"
                ? unconfirmedMerge("The host took the merge", "23/still")
                : path === "queued"
                  ? { queued: true }
                  : { sha, from: reading.from };
            const sent = await sendMerge(
              forge,
              change,
              head,
              method === "push" ? undefined : method === "fast-forward" ? "merge" : method,
            );
            expect(forge.calls, label).toHaveLength(1);
            expect(sent.kind, label).toBe(
              path === "sent" ? "merged" : path === "unknown" ? "unconfirmed" : path,
            );
            if (sent.kind === "merged")
              result = mergeResult(
                { head, sha: sent.answer.sha, from: sent.answer.from },
                { sent: head },
                true,
              );
            if (sent.kind === "queued")
              result = mergeResult(reading, { queue: { head, removed: false } });
            if (sent.kind === "unconfirmed") expect(sent.mergeTask, label).toBe("23/still");
          }
        } else if (path === "another request")
          result = mergeResult(reading, {
            number: 24,
            delivery: { handedToQueue: { number: 23, head, at: 1 } },
          });
        else if (path === "removed")
          result = mergeResult(reading, { queue: { head, removed: true } });
        else
          result = mergeResult(
            { ...reading, head: path === "later push" ? later : head },
            { sent: path === "found" ? undefined : head },
          );
        const receipt = changeOutcome(
          null,
          null,
          result ? { own: true, result, at: 2 } : undefined,
        );
        const counts = path === "sent" || path === "lost answer" || path === "queued";
        expect(captainMergeCommits([{ repoId: "harbour", receipt }], "harbour"), label).toEqual(
          counts ? [{ sha, ...(range ? { from: base } : {}) }] : [],
        );
        if (path === "refused" || path === "unknown") expect(receipt, label).toBeNull();
        else
          expect(receipt, label).toMatchObject({
            outcome: "merged",
            head: path === "later push" ? later : head,
            origin: counts ? "app" : "found",
            approved: counts,
            sha,
          });
        cases++;
      }
  expect(cases).toBe(10 * paths.length + 2 * (paths.length - 3));
});

// The migration only fills in attribution for receipts that predate it.
// A later push merged under a captain click already says false and must stay false.
it("preserves old merge credits on upgrade and never grants a stripped export the missing credit", () => {
  const dir = tmpUserData();
  const older = openDatabase(dir, MIGRATIONS.indexOf(MERGE_RECEIPTS));
  seedProject(older, { id: "harbour", name: "harbour", path: dir, setupKind: "adopt" });
  const tasks = new TaskService({ db: older, strict: true, now: () => 5000 });
  for (const id of ["clicked", "found", "newer"]) {
    seedTask(tasks, {
      id,
      title: `Merge ${id}`,
      status: "idle",
      repoId: "harbour",
      branch: `inf/${id}`,
    });
    seedDelivery(tasks, id, { mode: "direct-pr", headSha: head, ci: "merged" });
    const old = {
      outcome: "merged",
      head,
      sha: end,
      at: 5000,
      ...(id !== "found" ? { by: "captain" } : {}),
      ...(id === "newer" ? { approved: false } : {}),
    };
    older.prepare("UPDATE changes SET receipt_json=? WHERE task_id=?").run(JSON.stringify(old), id);
  }
  older.close();
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(dir);
    const reader = new TaskService({ db, strict: true, now: () => 6000 });
    for (const id of ["clicked", "found", "newer"])
      expect(reader.changeFor(id)?.receipt).toMatchObject({
        head,
        sha: end,
        at: 5000,
        origin: id === "clicked" ? "app" : "unknown",
        approved: id === "clicked",
      });
    const exported = exportTaskRecords(reader, 6000);
    const imported = openInMemoryDatabase();
    seedProject(imported, { id: "harbour", name: "harbour", path: dir, setupKind: "adopt" });
    const target = new TaskService({ db: imported, strict: true, now: () => 6000 });
    target.archive.importRecords(parseTaskExport(exported));
    expect(target.changeFor("clicked")?.receipt).toMatchObject({
      outcome: "merged",
      approved: false,
    });
    imported.close();
    db.close();
  }
});

// An upgrade must preserve a merge even when there was never a change row to migrate.
it("keeps a rowless task’s legacy merge on upgrade and reopen", () => {
  const dir = tmpUserData();
  const older = openDatabase(dir, MIGRATIONS.indexOf(MERGE_RECEIPTS));
  const tasks = new TaskService({ db: older, strict: true, now: () => 5000 });
  const id = "tides";
  seedTask(tasks, {
    id,
    title: "Publish harbour tide tables",
    branch: "inf/tides",
    status: "idle",
  });
  tasks.close(id, { status: "done", reason: "released", actor: "captain" });
  new TaskStore(older).update(id, {
    delivery: {
      mode: "direct-pr",
      headSha: head,
      mergedSha: end,
      landedFrom: base,
      mergedByApp: true,
    },
  });
  older.close();
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(dir);
    const store = new TaskStore(db);
    expect(store.changes.forTask(id)).toBeUndefined();
    const task = store.get(id);
    if (!task) throw new Error("Missing released task");
    expect(currentReceipt(task)).toEqual({
      outcome: "merged",
      reason: "released",
      head,
      sha: end,
      from: base,
      at: 5000,
      approved: true,
      origin: "app",
    });
    db.close();
  }
});
