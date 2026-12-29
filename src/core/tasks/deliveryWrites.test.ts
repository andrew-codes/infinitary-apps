import { type ForgeWriteAsk, WRITE_ASK_CAP, type WriteAsk } from "@shared/writeAsk";
import { describe, expect, it } from "vitest";
import { rowWrites } from "../../../tests/helpers/rowWrites";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { openInMemoryDatabase } from "../storage/db";
import type { CardRefusal, CiWatch } from "../storage/taskRecords";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// INF-2220: a delivery write saved the task's change evidence, every
// permission column, the history its column keeps and the turn's
// declarations whatever it changed, and a write that changed nothing still
// moved the task's updated time and the board. Each family is now written
// only when its saved value moves, and an exact no-op writes nothing.

const HEAD = "c4d0a220c089e1d83092fead988848b4fed1e80a";

function setup() {
  let now = 50_000;
  const db = openInMemoryDatabase();
  const tasks = new TaskService({ db, strict: true, now: () => (now += 1_000) });
  seedTask(tasks, { id: "t1", title: "Fix the phone check", status: "running" });
  const watch: CiWatch = { head: HEAD, since: 40_000, tries: 2, nextAt: 60_000 };
  const refusal: CardRefusal = {
    at: 45_000,
    title: "Phone check fixed",
    reason: "checks",
    why: "The checks had not finished.",
  };
  const checkBack = { at: 45_000, until: 90_000, waitingFor: "journeys" };
  seedDelivery(tasks, "t1", { headSha: HEAD, ciWatch: watch, checkBack });
  tasks.delivery.recordPermissionRecords("t1", { cardRefusal: refusal });
  const changes: number[] = [];
  tasks.onChange((change) => changes.push(change.seq));
  return { db, tasks, watch, refusal, checkBack, changes, writes: rowWrites(db) };
}

describe("a task's delivery write (INF-2220)", () => {
  it("writes nothing for an evidence update that changes no saved fact", () => {
    const { tasks, watch, refusal, checkBack, changes, writes } = setup();
    const before = tasks.get("t1");
    const seq = tasks.boardSeq();

    tasks.delivery.recordChangeEvidence("t1", { headSha: HEAD, ciWatch: { ...watch } });
    tasks.delivery.recordPermissionRecords("t1", { cardRefusal: { ...refusal } });

    expect(writes.take()).toEqual([]);
    expect(changes).toEqual([]);
    expect(tasks.boardSeq()).toBe(seq);
    expect(tasks.get("t1")).toEqual(before);
    expect(tasks.get("t1")?.delivery).toMatchObject({
      ciWatch: watch,
      cardRefusal: refusal,
      checkBack,
    });
  });

  it("saves a moved watch as evidence alone, keeping permissions and declarations", () => {
    const { tasks, watch, refusal, checkBack, changes, writes } = setup();
    const before = tasks.get("t1")?.updatedAt ?? 0;

    tasks.delivery.recordChangeEvidence("t1", { ciWatch: { ...watch, tries: 3, nextAt: 70_000 } });

    expect(writes.take()).toEqual([
      "task_delivery_evidence UPDATE",
      "tasks UPDATE",
      "task_board UPDATE",
    ]);
    expect(changes).toHaveLength(1);
    const after = tasks.get("t1");
    expect(after?.updatedAt).toBeGreaterThan(before);
    expect(after?.delivery).toMatchObject({
      headSha: HEAD,
      ciWatch: { ...watch, tries: 3, nextAt: 70_000 },
      cardRefusal: refusal,
      checkBack,
    });
  });

  it("saves a changed permission in its own column, leaving evidence and the other columns", () => {
    const { tasks, watch, refusal, writes } = setup();
    tasks.delivery.recordPermissionRecords("t1", {
      override: { words: "Merge anyway", holds: [], until: "task", at: 52_000 },
    });
    writes.take();

    const refused: CardRefusal = { ...refusal, at: 58_000, why: "The checks failed." };
    tasks.delivery.recordPermissionRecords("t1", { cardRefusal: refused });

    expect(writes.take()).toEqual(["task_permissions UPDATE", "tasks UPDATE", "task_board UPDATE"]);
    expect(tasks.get("t1")?.delivery).toMatchObject({
      headSha: HEAD,
      ciWatch: watch,
      cardRefusal: refused,
      override: { words: "Merge anyway", holds: [], until: "task", at: 52_000 },
    });

    tasks.delivery.recordPermissionRecords("t1", { cardRefusal: undefined, override: undefined });
    // The cleared columns are written, then the row holding none goes.
    expect(writes.take()).toEqual([
      "task_permissions UPDATE",
      "task_permissions DELETE",
      "tasks UPDATE",
      "task_board UPDATE",
    ]);
    const cleared = tasks.get("t1")?.delivery;
    expect(cleared?.cardRefusal).toBeUndefined();
    expect(cleared?.override).toBeUndefined();
    expect(cleared?.ciWatch).toEqual(watch);
  });

  it("keeps an observation's timeline line when its facts are unchanged", () => {
    const { tasks, watch, changes, writes } = setup();

    tasks.delivery.recordChangeEvidence(
      "t1",
      { ciWatch: { ...watch } },
      { kind: "ci", text: "Checks still running" },
    );

    expect(writes.take()).toEqual([
      "tasks UPDATE",
      "task_events INSERT",
      "task_events UPDATE",
      "task_board UPDATE",
    ]);
    expect(changes).toHaveLength(1);
    expect(tasks.timeline("t1").at(-1)).toMatchObject({ kind: "ci", text: "Checks still running" });
  });
});

// INF-2993: Allow for the rest of this task is kept on the task and lets
// none of its calls run once it closes; choosing it again for the same
// place replaces the older one. INF-8232 part 3: the closed task's record
// keeps them, where a task doing its work again reads them.
describe("a task's Allow for the rest of this task (INF-2993)", () => {
  const allowance = {
    connection: "c-github",
    action: "write",
    signature: '["POST, PATCH, PUT or DELETE one path","changes"]',
    scope: "POST /repos/octo/queue-proof-4ca5",
    words: "POST requests to octo/queue-proof-4ca5",
    mark: "",
    at: 46_000,
    card: "integration-ask-pulls",
  };

  it("keeps one per place while the task is open, and none for its own calls once it closes", () => {
    const { tasks } = setup();
    tasks.delivery.allowIntegration("t1", allowance);
    tasks.delivery.allowIntegration("t1", { ...allowance, mark: "renewed", at: 47_000 });
    tasks.delivery.allowIntegration("t1", { ...allowance, scope: "POST /repos/octo/meter" });
    expect(tasks.delivery.integrationAllowances("t1").map((kept) => kept.mark)).toEqual([
      "renewed",
      "",
    ]);

    tasks.close("t1", { status: "done", reason: "settled", actor: "host" });

    expect(tasks.delivery.integrationAllowances("t1")).toEqual([]);
    expect(tasks.get("t1")?.delivery?.integrationAllowances?.map((kept) => kept.mark)).toEqual([
      "renewed",
      "",
    ]);
    expect(() => tasks.delivery.allowIntegration("t1", allowance)).toThrow("is closed");
  });
});

// INF-7712's approved plan, part 5: "The cap never drops an unanswered ask."
describe("a task's kept write asks past the cap (INF-7712 part 5)", () => {
  const ask = (id: string, at: number, sentAt?: number): WriteAsk => ({
    id,
    kind: "integration",
    integration: "github",
    connection: "c-github",
    place: "GitHub",
    action: "write",
    input: '{"method":"POST","path":"/repos/octo/queue-proof-4ca5/pulls"}',
    at,
    ...(sentAt !== undefined ? { sentAt } : {}),
  });
  const answered = (id: string, at: number, sentAt: number): WriteAsk => ({
    ...ask(id, at, sentAt),
    outcome: { kind: "ran" },
  });

  // INF-18817's approved plan: a call taken by a press and still running is
  // known only by this record, so it stays too.
  it("drops only answered asks, and keeps every waiting or running one however many wait", () => {
    const { tasks } = setup();
    const kept = [
      ask("running-0", 0, 1),
      answered("answered-1", 1, 2),
      answered("answered-2", 3, 4),
      ...[5, 6, 7, 8, 9, 10].map((at) => ask(`waiting-${at}`, at)),
    ];
    for (const one of kept) tasks.delivery.keepWriteAsk("t1", one);

    tasks.delivery.keepWriteAsk("t1", ask("new-11", 11));
    tasks.delivery.keepWriteAsk("t1", ask("new-12", 12));
    tasks.delivery.keepWriteAsk("t1", ask("new-13", 13));
    const ids = (tasks.get("t1")?.delivery?.writeAsks ?? []).map((one) => one.id);
    expect(ids).toEqual([
      "new-13",
      "new-12",
      "new-11",
      "waiting-10",
      "waiting-9",
      "waiting-8",
      "waiting-7",
      "waiting-6",
      "waiting-5",
      "running-0",
    ]);
  });
});

// INF-7712's approved plan, part 5: "When the captain asks to reword a
// waiting row, the new ask names the row it replaces and takes its place."
describe("a reword of a waiting write (INF-7712 part 5)", () => {
  const reply = (id: string, at: number, words: string): ForgeWriteAsk => ({
    id,
    kind: "github",
    host: "github.com",
    place: "GitHub",
    via: "project",
    method: "POST",
    path: "/repos/octo/meter/issues/147/comments",
    body: JSON.stringify({ body: words }),
    card: "write-ask-first",
    at,
  });

  it("keeps the old row's id, place, time and card with the next revision, and the old words are gone", () => {
    const { tasks } = setup();
    tasks.delivery.keepWriteAsk("t1", reply("first", 1, "Thanks for the report."));
    tasks.delivery.keepWriteAsk("t1", reply("old-147", 2, "We will add this."));
    tasks.delivery.keepWriteAsk("t1", reply("last", 3, "Fixed in the next alpha."));
    const { card: _none, ...fresh } = reply("new-147", 9, "We will not add this.");

    tasks.delivery.keepWriteAsk("t1", fresh, "old-147");

    const asks = tasks.get("t1")?.delivery?.writeAsks ?? [];
    expect(asks.map((one) => one.id)).toEqual(["last", "old-147", "first"]);
    expect(asks[1]).toMatchObject({
      at: 2,
      card: "write-ask-first",
      revision: 1,
      body: JSON.stringify({ body: "We will not add this." }),
    });
    tasks.delivery.keepWriteAsk(
      "t1",
      reply("newer-147", 10, "We will not add this yet."),
      "old-147",
    );
    expect(tasks.get("t1")?.delivery?.writeAsks?.[1]).toMatchObject({ id: "old-147", revision: 2 });
  });

  it("refuses to replace a write the captain already answered, and keeps nothing", () => {
    const { tasks } = setup();
    tasks.delivery.keepWriteAsk("t1", { ...reply("old-147", 2, "We will add this."), sentAt: 5 });

    expect(() =>
      tasks.delivery.keepWriteAsk("t1", reply("new-147", 9, "We will not add this."), "old-147"),
    ).toThrow("ask old-147, which is no write of this task still waiting");
    expect((tasks.get("t1")?.delivery?.writeAsks ?? []).map((one) => one.id)).toEqual(["old-147"]);
  });
});

// INF-7339 piece 6, review finding respect-explicit-no: a decision model
// never screens a connection and action the captain turned down on the
// task, so the turn-down outlives the ask leaving the capped list.
describe("a task's kept turn-downs of integration asks (INF-7339 piece 6)", () => {
  const ask = (id: string, at: number, extra: Partial<WriteAsk> = {}): WriteAsk =>
    ({
      id,
      kind: "integration",
      integration: "github",
      connection: "c-github",
      place: "GitHub",
      action: "write",
      input: '{"method":"PUT","path":"/repos/octo/other/contents/a"}',
      at,
      ...extra,
    }) as WriteAsk;

  it("keeps a turned-down crewmate ask past the cap, ignores other refusals, and drops it at close", () => {
    const { tasks } = setup();
    tasks.delivery.keepWriteAsk("t1", ask("not-now", 1, { sentAt: 1 }));
    tasks.delivery.keepWriteAsk("t1", ask("off", 2, { action: "read" }));
    tasks.delivery.keepWriteAsk("t1", ask("firstmate", 3, { action: "comment", by: "firstmate" }));
    tasks.delivery.recordWriteAskOutcome("t1", "not-now", {
      kind: "refused",
      why: "The captain chose Not now. Nothing ran.",
      declined: true,
    });
    tasks.delivery.recordWriteAskOutcome("t1", "off", {
      kind: "refused",
      why: "GitHub's action read is off",
    });
    tasks.delivery.recordWriteAskOutcome("t1", "firstmate", {
      kind: "refused",
      why: "The captain chose Not now. Nothing ran.",
      declined: true,
    });
    for (let at = 10; at < 10 + WRITE_ASK_CAP; at += 1) {
      tasks.delivery.keepWriteAsk("t1", ask(`later-${at}`, at, { sentAt: at }));
      tasks.delivery.recordWriteAskOutcome("t1", `later-${at}`, { kind: "ran" });
    }
    expect((tasks.get("t1")?.delivery?.writeAsks ?? []).map((one) => one.id)).not.toContain(
      "not-now",
    );
    const declines = () => tasks.get("t1")?.delivery?.integrationDeclines;
    expect(declines()?.map(({ connection, action }) => ({ connection, action }))).toEqual([
      { connection: "c-github", action: "write" },
    ]);

    tasks.close("t1", { status: "done", reason: "settled", actor: "host" });

    expect(declines()).toBeUndefined();
  });
});
